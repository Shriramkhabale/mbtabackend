/**
 * A1Topup Controller
 * Handles HTTP requests and response formatting
 */

const {
    submitRecharge,
    checkTransactionStatus,
    handleCallback,
    getProviderBalance,
    raiseComplaint,
    raiseDispute,
    checkDisputeStatus,
    getTransactionHistory,
    translateProviderError
} = require('../services/a1topupService');

const User = require('../models/User');
const A1TopupTransaction = require('../models/A1TopupTransaction');
const { getOperatorByCode, OPERATORS } = require('../config/a1topupOperators');
const { CIRCLES } = require('../config/a1topupCircles');
const { fetchMobilePlans, fetchOperatorCircle } = require('../services/a1planService');

/**
 * POST /api/a1topup/recharge
 * Submit recharge request
 */
exports.submitRecharge = async (req, res) => {
    try {
        const userId = req.user.userId;
        const { number, amount, operatorcode, circlecode, value1 } = req.body || {};
        const normalizedOperatorCode = String(operatorcode || '').trim().toUpperCase();
        const normalizedNumber = String(number || '').trim();
        const numericAmount = Number(amount);

        // Validate required fields
        if (!normalizedNumber || amount === undefined || amount === null ||
            !normalizedOperatorCode || circlecode === undefined || circlecode === null || circlecode === '') {
            return res.status(400).json({
                success: false,
                message: 'Missing required fields: number, amount, operatorcode, circlecode'
            });
        }

        const operator = getOperatorByCode(normalizedOperatorCode);
        if (!operator) {
            return res.status(400).json({
                success: false,
                message: `Invalid operator code: ${normalizedOperatorCode}`
            });
        }

        const numberPattern = operator.category === 'prepaid'
            ? /^\d{10}$/
            : /^[A-Za-z0-9/-]{1,40}$/;
        if (!numberPattern.test(normalizedNumber)) {
            return res.status(400).json({
                success: false,
                message: operator.category === 'prepaid'
                    ? 'Mobile number must contain exactly 10 digits.'
                    : 'Subscriber or consumer number contains invalid characters or length.'
            });
        }

        if (!Number.isFinite(numericAmount) || numericAmount < 10 || !Number.isInteger(numericAmount)) {
            return res.status(400).json({
                success: false,
                message: 'Amount must be minimum 10 and an integer'
            });
        }

        // Check user exists and has permission
        const user = await User.findOne({ userId });
        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        const permissionByCategory = {
            prepaid: 'recharge.mobilePrepaid',
            dth: 'recharge.dth',
            postpaid: 'recharge.postpaid',
            electricity: 'recharge.electricity',
            gas: 'recharge.gas',
            fastag: 'recharge.fastag',
            giftcard: 'recharge.giftcard'
        };
        const permissions = user.permissions || [];
        if (!permissions.includes('rechargeModule') &&
            !permissions.includes(permissionByCategory[operator.category])) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission for this recharge type'
            });
        }

        // Submit recharge
        const result = await submitRecharge(userId, {
            mobileNumber: normalizedNumber,
            amount: numericAmount,
            operatorCode: normalizedOperatorCode,
            circleCode: String(circlecode).trim(),
            value1: value1 || null
        });

        // Translate cryptic provider messages to human-readable ones
        const failureReason = result.transaction?.failureReason || '';
        const rawOpid = result.transaction?.a1topupInitialResponse?.opid || failureReason || '';
        const translatedMsg = translateProviderError(rawOpid);
        const userMessage = !result.success
            ? (translatedMsg || result.message || 'Recharge failed')
            : (result.message || 'Request submitted');

        return res.status(result.success ? 200 : 400).json({
            success: result.success,
            message: userMessage,
            status: result.status,
            walletBalance: result.transaction.walletBalanceAfter,
            orderid: result.transaction.mbOrderId,
            transaction: {
                orderid: result.transaction.mbOrderId,
                status: result.transaction.status,
                amount: result.transaction.amount,
                operator: result.transaction.operatorName,
                number: result.transaction.mobileNumber,
                createdAt: result.transaction.createdAt
            }
        });

    } catch (error) {
        console.error('[A1Topup Controller] submitRecharge failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to submit recharge request'
        });
    }
};

/**
 * POST /api/a1topup/status (GET /status/:orderid retained for compatibility)
 * Check transaction status
 */
exports.checkStatus = async (req, res) => {
    try {
        const orderid = req.params.orderid || req.body?.orderid;
        const userId = req.user?.userId;

        if (!orderid) {
            return res.status(400).json({
                success: false,
                message: 'Order ID is required'
            });
        }

        const transaction = await A1TopupTransaction.findOne({ 
            mbOrderId: orderid,
            userId 
        });

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: 'Transaction not found'
            });
        }

        // Optionally check status from provider
        const updated = await checkTransactionStatus(orderid);
        const user = await User.findOne({ userId }).select('walletBalance');

        return res.json({
            success: true,
            walletBalance: Number(user?.walletBalance || 0),
            transaction: {
                orderid: updated.mbOrderId,
                status: updated.status,
                amount: updated.amount,
                operator: updated.operatorName,
                number: updated.mobileNumber,
                a1topupTxId: updated.a1topupTxId,
                a1topupOpId: updated.a1topupOpId,
                createdAt: updated.createdAt,
                updatedAt: updated.updatedAt
            }
        });

    } catch (error) {
        console.error('[A1Topup Controller] checkStatus failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to check status'
        });
    }
};

/**
 * GET/POST /api/a1topup/callback
 * Handle A1Topup provider callbacks
 * Public endpoint - no auth required
 */
exports.handleCallback = async (req, res) => {
    try {
        // A1Topup sends callbacks as GET parameters
        const params = { ...req.query, ...req.body };
        
        const result = await handleCallback(params);

        // Always return 200 to acknowledge receipt
        return res.status(200).json({
            status: 'received',
            processed: result.processed,
            reason: result.reason
        });

    } catch (error) {
        console.error('[A1Topup Controller] handleCallback failed');
        // Always return 200 for callback
        return res.status(200).json({
            status: 'received',
            processed: false,
            reason: 'Callback processing failed'
        });
    }
};

/**
 * GET /api/a1topup/balance
 * Get provider wallet balance (admin only)
 */
exports.getBalance = async (req, res) => {
    try {
        if (req.user?.role !== 'admin') {
            return res.status(403).json({
                success: false,
                message: 'Only administrators can access balance information'
            });
        }

        const balance = await getProviderBalance();

        return res.json({
            success: true,
            balance
        });

    } catch (error) {
        console.error('[A1Topup Controller] getBalance failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to retrieve balance'
        });
    }
};

/**
 * POST /api/a1topup/complaint
 * Raise complaint against transaction
 */
exports.raiseComplaint = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const { orderid, message } = req.body;

        if (!orderid || !message) {
            return res.status(400).json({
                success: false,
                message: 'Order ID and message are required'
            });
        }

        // Verify transaction belongs to user
        const transaction = await A1TopupTransaction.findOne({
            mbOrderId: orderid,
            userId
        });

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: 'Transaction not found or does not belong to you'
            });
        }

        const response = await raiseComplaint(orderid, message);

        return res.json({
            success: true,
            message: 'Complaint registered',
            response
        });

    } catch (error) {
        console.error('[A1Topup Controller] raiseComplaint failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to raise complaint'
        });
    }
};

/**
 * POST /api/a1topup/dispute/raise
 * Raise dispute against transaction
 */
exports.raiseDispute = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const { orderid, remark } = req.body;

        if (!orderid || !remark) {
            return res.status(400).json({
                success: false,
                message: 'Order ID and remark are required'
            });
        }

        // Verify transaction belongs to user
        const transaction = await A1TopupTransaction.findOne({
            mbOrderId: orderid,
            userId
        });

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: 'Transaction not found or does not belong to you'
            });
        }

        const response = await raiseDispute(orderid, remark);

        return res.json({
            success: true,
            message: 'Dispute raised',
            response
        });

    } catch (error) {
        console.error('[A1Topup Controller] raiseDispute failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to raise dispute'
        });
    }
};

/**
 * GET /api/a1topup/dispute/status/:orderid
 * Check dispute status
 */
exports.checkDisputeStatus = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const orderid = req.params.orderid || req.body?.orderid;

        if (!orderid) {
            return res.status(400).json({
                success: false,
                message: 'Order ID is required'
            });
        }

        // Verify transaction belongs to user
        const transaction = await A1TopupTransaction.findOne({
            mbOrderId: orderid,
            userId
        });

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: 'Transaction not found or does not belong to you'
            });
        }

        const response = await checkDisputeStatus(orderid);

        return res.json({
            success: true,
            response
        });

    } catch (error) {
        console.error('[A1Topup Controller] checkDisputeStatus failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to check dispute status'
        });
    }
};

/**
 * GET /api/a1topup/history
 * Get transaction history for authenticated user
 */
exports.getHistory = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const { status, serviceType, startDate, endDate } = req.query;

        const transactions = await getTransactionHistory(userId, {
            status,
            serviceType,
            startDate,
            endDate
        });

        return res.json({
            success: true,
            count: transactions.length,
            transactions: transactions.map(t => ({
                orderid: t.mbOrderId,
                status: t.status,
                amount: t.amount,
                operator: t.operatorName,
                number: t.mobileNumber,
                serviceType: t.serviceType,
                createdAt: t.createdAt
            }))
        });

    } catch (error) {
        console.error('[A1Topup Controller] getHistory failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to retrieve history'
        });
    }
};

/**
 * GET /api/a1topup/operators
 * List all available operators (public endpoint)
 */
exports.listOperators = async (req, res) => {
    try {
        const { category } = req.query;

        // Import operators config
        const { OPERATORS } = require('../config/a1topupOperators');

        let operatorList = OPERATORS;
        if (category) {
            const normalizedCategory = String(category).trim().toLowerCase();
            operatorList = Object.fromEntries(
                Object.entries(OPERATORS).map(([group, entries]) => [
                    group,
                    Object.fromEntries(
                        Object.entries(entries).filter(([, operator]) =>
                            operator.category === normalizedCategory
                        )
                    )
                ]).filter(([, entries]) => Object.keys(entries).length > 0)
            );
        }

        return res.json({
            success: true,
            operators: operatorList
        });

    } catch (error) {
        console.error('[A1Topup Controller] listOperators failed');
        return res.status(500).json({
            success: false,
            message: error.message || 'Failed to list operators'
        });
    }
};

/**
 * POST /api/a1topup/plans
 * Fetch prepaid mobile plans from the separate A1 Plan API.
 */
exports.fetchMobilePlans = async (req, res) => {
    try {
        const operatorcode = String(req.body?.operatorcode || '').trim().toUpperCase();
        const circlecode = String(req.body?.circlecode || '').trim();
        const operator = getOperatorByCode(operatorcode);

        if (!operatorcode || !circlecode || !operator || operator.category !== 'prepaid') {
            return res.status(400).json({
                success: false,
                message: 'A supported prepaid operator and recharge circle are required'
            });
        }

        const categoryPermission = 'recharge.mobilePrepaid';
        const permissions = req.user?.permissions || [];
        if (!permissions.includes('rechargeModule') &&
            !permissions.includes(categoryPermission)) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to view prepaid recharge plans'
            });
        }

        const result = await fetchMobilePlans(operatorcode, circlecode);
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error('[A1Topup Controller] fetchMobilePlans failed');
        return res.status(502).json({
            success: false,
            message: error.message || 'Unable to retrieve prepaid plans'
        });
    }
};

/**
 * GET /api/a1topup/detect-operator?number=9876543210
 * Auto-detect operator and circle for a mobile number using A1Plan API.
 * No auth required — number lookup is not sensitive.
 */
exports.detectOperatorCircle = async (req, res) => {
    try {
        const number = String(req.query.number || '').trim();
        if (!/^\d{10}$/.test(number)) {
            return res.status(400).json({
                success: false,
                message: 'A 10-digit mobile number is required'
            });
        }

        const permissions = req.user?.permissions || [];
        if (!permissions.includes('rechargeModule') &&
            !permissions.includes('recharge.mobilePrepaid')) {
            return res.status(403).json({
                success: false,
                message: 'You do not have permission to detect prepaid mobile operators'
            });
        }

        const result = await fetchOperatorCircle(number);

        return res.json({
            success: true,
            number,
            operatorCode: result.operatorCode,
            operatorName: result.operatorName,
            circleName:   result.circleName,
            circleCode:   result.circleCode
        });

    } catch (error) {
        console.error('[A1Topup Controller] detectOperatorCircle failed:', error.message);
        return res.status(502).json({
            success: false,
            message: error.message || 'Could not detect operator automatically'
        });
    }
};

exports.listCircles = (_req, res) => res.json({
    success: true,
    circles: CIRCLES
});
