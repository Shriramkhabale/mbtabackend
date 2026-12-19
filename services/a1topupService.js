/**
 * A1Topup Service Layer
 * Handles all A1Topup API interactions, transaction management, and wallet integration
 */

const axios = require('axios');
const mongoose = require('mongoose');
const { randomBytes } = require('crypto');
const A1TopupTransaction = require('../models/A1TopupTransaction');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { getOperatorByCode, getRechargeAmountRange } = require('../config/a1topupOperators');

// Get A1Topup configuration from environment
const getA1TopupConfig = (modeOverride) => {
    const mode = String(modeOverride || process.env.A1TOPUP_MODE || 'sandbox').trim().toLowerCase();
    if (!['sandbox', 'live'].includes(mode)) {
        throw new Error('A1TOPUP_MODE must be either sandbox or live');
    }

    const token = String(process.env.A1TOPUP_API_TOKEN || '').trim();
    if (!token) {
        throw new Error('A1TOPUP_API_TOKEN not configured in environment');
    }

    const baseUrl = mode === 'live'
        ? 'https://business.a1topup.com/recharge'
        : 'https://business.a1topup.com/sandbox';

    return {
        mode,
        token,
        baseUrl,
        providerOrigin: 'https://business.a1topup.com',
        isLive: mode === 'live',
        isSandbox: mode === 'sandbox'
    };
};

/**
 * Generate unique MB Mitra order ID
 * A unique ID is required because A1Topup accepts each orderid only once.
 */
const generateMbOrderId = () => {
    return `MBT${Date.now()}${randomBytes(8).toString('hex').toUpperCase()}`;
};

/**
 * Submit recharge request to A1Topup
 */
const submitRecharge = async (userId, orderData) => {
    const config = getA1TopupConfig();
    const operator = getOperatorByCode(orderData.operatorCode);

    if (!operator) {
        throw new Error(`Invalid operator code: ${orderData.operatorCode}`);
    }

    const range = getRechargeAmountRange(orderData.operatorCode);
    if (orderData.amount < range.min || orderData.amount > range.max) {
        throw new Error(`Amount must be between ${range.min} and ${range.max} for ${operator.name}`);
    }

    const mbOrderId = generateMbOrderId();
    const session = await mongoose.startSession();
    let transaction;

    try {
        await session.withTransaction(async () => {
            const userBefore = await User.findOneAndUpdate(
                { userId, walletBalance: { $gte: orderData.amount } },
                { $inc: { walletBalance: -orderData.amount } },
                { new: false, session }
            );

            if (!userBefore) {
                const userExists = await User.exists({ userId }).session(session);
                throw new Error(userExists ? 'Insufficient wallet balance' : 'User not found');
            }

            const walletBalanceBefore = Number(userBefore.walletBalance || 0);
            const walletBalanceAfter = walletBalanceBefore - orderData.amount;
            const [createdTransaction] = await A1TopupTransaction.create([{
                userId,
                retailerId: userBefore.retailerId || null,
                mbOrderId,
                providerMode: config.mode,
                mobileNumber: orderData.mobileNumber,
                amount: orderData.amount,
                operatorCode: orderData.operatorCode,
                operatorName: operator.name,
                circleCode: orderData.circleCode,
                serviceType: operator.category,
                status: 'Initiated',
                walletDebited: true,
                walletBalanceBefore,
                walletBalanceAfter
            }], { session });

            await WalletTransaction.create([{
                userId,
                transactionType: 'Debit',
                amount: orderData.amount,
                balanceBefore: walletBalanceBefore,
                balanceAfter: walletBalanceAfter,
                description: `A1Topup Recharge - ${operator.name} - ${orderData.mobileNumber}`,
                referenceNumber: mbOrderId,
                status: 'Success',
                paymentGateway: 'A1Topup'
            }], { session });

            transaction = createdTransaction;
        });
    } finally {
        await session.endSession();
    }

    let providerResponse;
    try {
        providerResponse = await callA1TopupRecharge(config, {
            token: config.token,
            operatorcode: orderData.operatorCode,
            number: orderData.mobileNumber,
            amount: orderData.amount,
            orderid: mbOrderId,
            circlecode: orderData.circleCode,
            format: 'json',
            commission: 1,
            value1: orderData.value1 || null
        });
    } catch {
        const pendingResponse = {
            status: 'Pending',
            message: 'Provider response was uncertain; verify this order before retrying.'
        };
        await A1TopupTransaction.updateOne(
            { mbOrderId, status: 'Initiated' },
            {
                $set: {
                    status: 'Pending',
                    failureReason: 'Provider response uncertain; status verification required.',
                    a1topupInitialResponse: pendingResponse,
                    lastStatusCheck: new Date()
                }
            }
        );
        const currentTransaction = await A1TopupTransaction.findOne({ mbOrderId });
        return {
            success: true,
            transaction: currentTransaction || transaction,
            message: pendingResponse.message,
            status: currentTransaction?.status || 'Pending'
        };
    }

    await A1TopupTransaction.updateOne(
        { mbOrderId },
        { $set: { a1topupInitialResponse: providerResponse } }
    );

    const normalizedStatus = normalizeProviderStatus(providerResponse.status);
    const finalStatus = ['success', 'failure', 'pending'].includes(normalizedStatus)
        ? normalizedStatus
        : 'pending';
    const updatedTransaction = await applyProviderStatus(
        mbOrderId,
        finalStatus,
        providerResponse,
        { responseSource: 'initial' }
    );

    return {
        success: updatedTransaction.status !== 'Failed',
        transaction: updatedTransaction,
        message: providerResponse.message ||
            (finalStatus === 'pending' && !normalizedStatus
                ? 'Unrecognized provider response; status will be verified before any refund.'
                : 'Request submitted'),
        status: updatedTransaction.status
    };
};

/**
 * Call A1Topup Recharge API
 */
const callA1TopupRecharge = async (config, params) => {
    const body = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== null && value !== undefined && value !== '') {
            body.append(key, String(value));
        }
    });

    const response = await axios.post(`${config.baseUrl}/api`, body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 10000
    });

    return parseProviderResponse(response.data);
};

const parseProviderResponse = (data) => {
    if (data && typeof data === 'object') return data;
    if (typeof data === 'string') {
        try {
            return JSON.parse(data);
        } catch {
            return { rawResponse: data.trim() };
        }
    }
    return {};
};

/**
 * Translate raw A1Topup opid/message to a human-readable failure reason.
 * This prevents cryptic messages like "Request submitted" from reaching the user.
 */
const translateProviderError = (opid) => {
    const raw = String(opid || '').trim().toLowerCase();
    if (!raw) return null;
    if (/authentication fail/i.test(raw)) return 'API token authentication failed. Please contact the administrator.';
    if (/invalid ip/i.test(raw))          return 'Server IP is not whitelisted on A1Topup. Please contact the administrator.';
    if (/unauthorised access/i.test(raw)) return 'Unauthorised access. Your account may not have API access enabled.';
    if (/paramenter is missing|parameter is missing/i.test(raw)) return 'A required parameter was missing. Please try again.';
    if (/error code.*1001|unknown.*operator/i.test(raw)) return 'Unknown or unsupported operator code.';
    if (/minimum amount/i.test(raw))      return 'Amount is below the minimum allowed (₹10).';
    if (/low balance/i.test(raw))         return 'Provider wallet balance is low. Please contact the administrator.';
    if (/operator down|service unavail/i.test(raw)) return 'Operator is currently unavailable. Please try again later.';
    if (/request submitted/i.test(raw))   return 'The recharge could not be submitted. Please verify the number and operator, then try again.';
    return null; // return null means keep original opid as-is
};

const normalizeProviderStatus = (status) => String(status || '').trim().toLowerCase();

const callA1TopupStatus = async (config, mbOrderId) => {
    const response = await axios.get(`${config.baseUrl}/status`, {
        params: {
            token: config.token,
            orderid: mbOrderId,
            format: 'json'
        },
        timeout: 10000
    });

    return parseProviderResponse(response.data);
};

/**
 * Check transaction status from A1Topup
 */
const checkTransactionStatus = async (mbOrderId) => {
    const transaction = await A1TopupTransaction.findOne({ mbOrderId });
    if (!transaction) {
        throw new Error('Transaction not found');
    }

    const config = getA1TopupConfig(transaction.providerMode || undefined);
    const statusResponse = await callA1TopupStatus(config, mbOrderId);
    const providerStatus = normalizeProviderStatus(statusResponse.status);
    if (!['success', 'failure', 'pending'].includes(providerStatus)) {
        throw new Error('A1Topup returned an unrecognized status; transaction remains unchanged');
    }

    return applyProviderStatus(mbOrderId, providerStatus, statusResponse);
};

/**
 * Handle A1Topup callback (GET /api/a1topup/callback)
 * txid = our orderid, status = Success/Failure, opid = operator reference
 */
const handleCallback = async (callbackParams) => {
    const { txid, status, opid, sandbox } = callbackParams || {};
    const mbOrderId = String(txid || '').trim();
    const callbackStatus = normalizeProviderStatus(status);

    if (!mbOrderId || !['success', 'failure'].includes(callbackStatus)) {
        throw new Error('Invalid callback parameters');
    }

    const transaction = await A1TopupTransaction.findOne({ mbOrderId });
    if (!transaction) {
        return { processed: false, reason: 'Transaction not found' };
    }

    const callbackData = {
        txid: mbOrderId,
        status: String(status),
        opid: opid ? String(opid) : '',
        sandbox: sandbox === undefined ? undefined : String(sandbox)
    };
    await A1TopupTransaction.updateOne(
        { mbOrderId },
        { $set: { callbackData, callbackReceivedAt: new Date() } }
    );

    const transactionMode = transaction.providerMode || 'sandbox';
    const callbackMode = String(sandbox) === '1' ? 'sandbox' : 'live';
    if (callbackMode !== transactionMode) {
        return { processed: false, reason: 'Callback mode does not match the transaction mode' };
    }

    let verificationResponse;
    try {
        const config = getA1TopupConfig(transactionMode);
        verificationResponse = await callA1TopupStatus(config, mbOrderId);
    } catch (error) {
        return { processed: false, reason: 'Provider status verification is unavailable; no financial update was made' };
    }

    await A1TopupTransaction.updateOne(
        { mbOrderId },
        { $set: { a1topupStatusResponse: verificationResponse, lastStatusCheck: new Date() } }
    );

    const verifiedStatus = normalizeProviderStatus(verificationResponse.status);
    if (!['success', 'failure'].includes(verifiedStatus) || verifiedStatus !== callbackStatus) {
        return { processed: false, reason: 'Callback status is not confirmed by A1Topup; no financial update was made' };
    }
    if (verificationResponse.orderid && String(verificationResponse.orderid) !== mbOrderId) {
        return { processed: false, reason: 'A1Topup status response order ID did not match' };
    }

    const updated = await applyProviderStatus(mbOrderId, verifiedStatus, verificationResponse);
    return {
        processed: true,
        status: updated.status,
        reason: 'Verified callback processed'
    };
};

/**
 * Refund customer wallet (called on transaction failure)
 */
const refundCustomerWallet = async (transaction, session) => {
    if (transaction.refundProcessed) return;

    const userBefore = await User.findOneAndUpdate(
        { userId: transaction.userId },
        { $inc: { walletBalance: transaction.amount } },
        { new: false, session }
    );
    if (!userBefore) {
        throw new Error('User not found for refund');
    }

    const balanceBefore = Number(userBefore.walletBalance || 0);
    const balanceAfter = balanceBefore + transaction.amount;
    const referenceNumber = `REFUND-${transaction.mbOrderId}`;
    await WalletTransaction.create([{
        userId: transaction.userId,
        transactionType: 'Credit',
        amount: transaction.amount,
        balanceBefore,
        balanceAfter,
        description: `A1Topup Refund - ${transaction.mbOrderId}`,
        referenceNumber,
        status: 'Success',
        paymentGateway: 'A1Topup'
    }], { session });

    transaction.refundProcessed = true;
    transaction.refundTransactionId = referenceNumber;
    transaction.walletBalanceAfter = balanceAfter;
};

const applyProviderStatus = async (mbOrderId, providerStatus, providerResponse, options = {}) => {
    const session = await mongoose.startSession();
    let updatedTransaction;

    try {
        await session.withTransaction(async () => {
            const transaction = await A1TopupTransaction.findOne({ mbOrderId }).session(session);
            if (!transaction) {
                throw new Error('Transaction not found');
            }

            if (options.responseSource === 'initial') {
                transaction.a1topupInitialResponse = providerResponse;
            } else {
                transaction.a1topupStatusResponse = providerResponse;
            }
            transaction.lastStatusCheck = new Date();

            const targetStatus = normalizeProviderStatus(providerStatus);
            if (targetStatus === 'pending') {
                if (!['Success', 'Failed'].includes(transaction.status)) {
                    transaction.status = 'Pending';
                    transaction.a1topupTxId = providerResponse.txid || transaction.a1topupTxId;
                }
            } else if (targetStatus === 'success') {
                if (transaction.status === 'Failed' || transaction.refundProcessed) {
                    transaction.reconciliationRequired = true;
                    transaction.reconciliationReason = 'Provider reports success after customer refund; manual review required.';
                } else {
                    transaction.status = 'Success';
                    transaction.a1topupTxId = providerResponse.txid || transaction.a1topupTxId;
                    transaction.a1topupOpId = providerResponse.opid || transaction.a1topupOpId;
                }
            } else if (targetStatus === 'failure') {
                if (transaction.status === 'Success' && !options.allowDisputeRefund) {
                    transaction.reconciliationRequired = true;
                    transaction.reconciliationReason = 'Provider reports failure after transaction was marked successful; manual review required.';
                } else {
                    transaction.status = 'Failed';
                    const rawReason = providerResponse.opid || providerResponse.message || 'A1Topup reported failure';
                    transaction.failureReason = translateProviderError(rawReason) || rawReason;
                    await refundCustomerWallet(transaction, session);
                }
            } else {
                throw new Error('Unsupported A1Topup status');
            }

            await transaction.save({ session });
            updatedTransaction = transaction;
        });
    } finally {
        await session.endSession();
    }

    return updatedTransaction;
};

/**
 * Get A1Topup provider wallet balance
 */
const getProviderBalance = async () => {
    const config = getA1TopupConfig();
    const response = await axios.get(`${config.baseUrl}/balance`, {
        params: { token: config.token },
        timeout: 10000
    });

    const rawBalance = typeof response.data === 'string'
        ? response.data.trim()
        : response.data?.balance ?? response.data?.data?.balance ?? response.data;
    const balance = Number(rawBalance);
    if (!Number.isFinite(balance)) {
        throw new Error('A1Topup returned an invalid balance response');
    }

    return {
        balance,
        currency: 'INR',
        isSandbox: config.isSandbox
    };
};

/**
 * Raise complaint against transaction
 */
const raiseComplaint = async (mbOrderId, message) => {
    const transaction = await A1TopupTransaction.findOne({ mbOrderId });
    if (!transaction) throw new Error('Transaction not found');
    const config = getA1TopupConfig(transaction.providerMode || undefined);
    if (config.isSandbox) {
        throw new Error('A1Topup does not document complaints for sandbox mode');
    }
    if (!transaction.a1topupTxId) throw new Error('A1Topup transaction ID not available');

    const response = await axios.get(`${config.baseUrl}/complain`, {
        params: {
            token: config.token,
            txid: transaction.a1topupTxId,
            mobile: transaction.mobileNumber,
            amount: transaction.amount,
            message
        },
        timeout: 10000
    });

    transaction.complaintRaised = true;
    transaction.complaintMessage = message;
    transaction.complaintResponse = response.data;
    await transaction.save();

    return response.data;
};

/**
 * Raise dispute against transaction
 */
const raiseDispute = async (mbOrderId, remark) => {
    const transaction = await A1TopupTransaction.findOne({ mbOrderId });
    if (!transaction) throw new Error('Transaction not found');
    const config = getA1TopupConfig(transaction.providerMode || undefined);
    if (config.isSandbox) {
        throw new Error('A1Topup does not document disputes for sandbox mode');
    }
    if (Date.now() - transaction.createdAt.getTime() > 10 * 24 * 60 * 60 * 1000) {
        throw new Error('A1Topup disputes must be raised within 10 days of recharge');
    }
    if (transaction.disputeStatus === 'open' && transaction.disputeResponse) {
        return transaction.disputeResponse;
    }

    const body = new URLSearchParams({
        token: config.token,
        orderid: mbOrderId,
        remark
    });
    const response = await axios.post(
        `${config.providerOrigin}/api_dispute/raise`,
        body.toString(),
        {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 10000
        }
    );

    const disputeResponse = parseProviderResponse(response.data);
    transaction.disputeResponse = disputeResponse;
    if (normalizeProviderStatus(disputeResponse.status) !== 'success') {
        transaction.disputeStatus = 'rejected';
        await transaction.save();
        throw new Error(disputeResponse.message || 'A1Topup did not accept the dispute');
    }

    transaction.disputeRaised = true;
    transaction.disputeRemark = remark;
    transaction.disputeStatus = normalizeProviderStatus(disputeResponse.dispute_status) === 'open'
        ? 'open'
        : transaction.disputeStatus;
    await transaction.save();

    return disputeResponse;
};

/**
 * Check dispute status
 */
const checkDisputeStatus = async (mbOrderId) => {
    const transaction = await A1TopupTransaction.findOne({ mbOrderId });
    if (!transaction) throw new Error('Transaction not found');
    const config = getA1TopupConfig(transaction.providerMode || undefined);
    if (config.isSandbox) {
        throw new Error('A1Topup does not document dispute status checks for sandbox mode');
    }

    const response = await axios.get(`${config.providerOrigin}/api_dispute/status`, {
        params: {
            token: config.token,
            orderid: mbOrderId
        },
        timeout: 10000
    });
    const disputeResponse = parseProviderResponse(response.data);
    const disputeStatus = normalizeProviderStatus(disputeResponse.dispute_status);

    if (['open', 'refunded', 'not_accepted', 'rejected'].includes(disputeStatus)) {
        transaction.disputeStatus = disputeStatus;
    }
    transaction.disputeResponse = disputeResponse;
    await transaction.save();

    if (disputeStatus === 'refunded') {
        return applyProviderStatus(mbOrderId, 'failure', {
            ...disputeResponse,
            status: 'Failure',
            opid: disputeResponse.provider_reply || 'Dispute refunded'
        }, { allowDisputeRefund: true });
    }

    return disputeResponse;
};

/**
 * Get transaction history for user
 */
const getTransactionHistory = async (userId, filters = {}) => {
    try {
        const query = { userId };
        
        if (filters.status) query.status = filters.status;
        if (filters.serviceType) query.serviceType = filters.serviceType;
        if (filters.startDate || filters.endDate) {
            query.createdAt = {};
            if (filters.startDate) query.createdAt.$gte = new Date(filters.startDate);
            if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate);
        }

        const transactions = await A1TopupTransaction.find(query)
            .sort({ createdAt: -1 })
            .limit(100);

        return transactions;

    } catch (error) {
        console.error('[A1Topup Service] getTransactionHistory Error:', error);
        throw error;
    }
};

module.exports = {
    getA1TopupConfig,
    submitRecharge,
    checkTransactionStatus,
    handleCallback,
    getProviderBalance,
    raiseComplaint,
    raiseDispute,
    checkDisputeStatus,
    getTransactionHistory,
    translateProviderError
};
