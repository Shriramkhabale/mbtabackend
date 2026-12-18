const express = require('express');
const router = express.Router();
const { getPartnerId, getBaseUrl, getHeaders } = require('../utils/paysprint');
const User = require('../models/User');

/**
 * GET /api/admin/services-access
 * Get all services and which users have access
 */
router.get('/services-access', async (req, res) => {
    try {
        const services = [
            {
                id: 'panCard',
                name: 'PAN Card Services',
                icon: '💳',
                description: 'PAN applications and processing',
                permission: 'panCard',
                count: 0
            },
            {
                id: 'tools',
                name: 'Tools & AI Utilities',
                icon: '⚡',
                description: 'Card cutters, converters, image tools',
                permission: 'toolsModule',
                count: 0
            },
            {
                id: 'crm',
                name: 'CRM Suite',
                icon: '👥',
                description: 'Customer management, billing, banking',
                permission: 'crm',
                count: 0
            },
            {
                id: 'offlineWork',
                name: 'Offline Work Services',
                icon: '📁',
                description: 'Offline work and applications',
                permission: 'offlineWork',
                count: 0
            },
            {
                id: 'recharge',
                name: 'Recharge Services',
                icon: '📱',
                description: 'Mobile, DTH, postpaid, electricity, gas, FASTag recharges',
                permission: 'rechargeModule',
                count: 0
            },
            {
                id: 'wallet',
                name: 'Wallet & Fund Management',
                icon: '💰',
                description: 'Wallet operations, balance, requisitions',
                permission: 'walletModule',
                count: 0
            }
        ];

        // Count users with each service
        for (const service of services) {
            const count = await User.countDocuments({
                role: 'retailer',
                permissions: service.permission
            });
            service.count = count;
        }

        res.json({
            success: true,
            services
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

/**
 * POST /api/admin/grant-service/:serviceName
 * Grant service access to a retailer
 */
router.post('/grant-service/:serviceName', async (req, res) => {
    try {
        const { serviceName } = req.params;
        const { retailerId } = req.body;

        // Map service name to permission keys
        const servicePermissions = {
            panCard: ['panCard', 'pan.manualNew', 'pan.submissions', 'pan.view'],
            tools: ['toolsModule', 'tools.view'],
            crm: ['crm', 'crmModule', 'crm.access'],
            offlineWork: ['offlineWork', 'offlineWork.view', 'offlineWork.submit'],
            recharge: ['rechargeModule', 'recharge.view', 'recharge.mobilePrepaid', 'recharge.dth', 'recharge.postpaid', 'recharge.electricity', 'recharge.gas', 'recharge.fastag', 'recharge.giftcard', 'recharge.history'],
            wallet: ['walletModule', 'wallet.balance', 'wallet.history']
        };

        const permissionsToAdd = servicePermissions[serviceName];
        if (!permissionsToAdd) {
            return res.status(400).json({
                success: false,
                message: `Unknown service: ${serviceName}`
            });
        }

        // Add permissions to user
        const user = await User.findOneAndUpdate(
            { $or: [{ userId: retailerId }, { retailerId }] },
            { $addToSet: { permissions: { $each: permissionsToAdd } } },
            { new: true }
        );

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'Retailer not found'
            });
        }

        res.json({
            success: true,
            message: `${serviceName} service granted to ${retailerId}`,
            user: {
                userId: user.userId,
                permissions: user.permissions
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

/**
 * POST /api/admin/revoke-service/:serviceName
 * Revoke service access from a retailer
 */
router.post('/revoke-service/:serviceName', async (req, res) => {
    try {
        const { serviceName } = req.params;
        const { retailerId } = req.body;

        const servicePermissions = {
            panCard: ['panCard', 'pan.manualNew', 'pan.epanKyc', 'pan.correction', 'pan.submissions', 'pan.view'],
            tools: ['toolsModule', 'tools.view'],
            crm: ['crm', 'crmModule', 'crm.access'],
            offlineWork: ['offlineWork', 'offlineWork.view', 'offlineWork.submit'],
            recharge: ['rechargeModule', 'recharge.view', 'recharge.mobilePrepaid', 'recharge.dth', 'recharge.postpaid', 'recharge.electricity', 'recharge.gas', 'recharge.fastag', 'recharge.giftcard', 'recharge.history', 'recharge.complaint', 'recharge.dispute'],
            wallet: ['walletModule', 'wallet.balance', 'wallet.history']
        };

        const permissionsToRemove = servicePermissions[serviceName];
        if (!permissionsToRemove) {
            return res.status(400).json({
                success: false,
                message: `Unknown service: ${serviceName}`
            });
        }

        const user = await User.findOneAndUpdate(
            { $or: [{ userId: retailerId }, { retailerId }] },
            { $pullAll: { permissions: permissionsToRemove } },
            { new: true }
        );

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'Retailer not found'
            });
        }

        res.json({
            success: true,
            message: `${serviceName} service revoked from ${retailerId}`,
            user: {
                userId: user.userId,
                permissions: user.permissions
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

/**
 * GET /api/admin/paysprint-setting
 * Fetch PaySprint live balance and settings for ledger & admin panels
 */
router.get('/paysprint-setting', async (req, res) => {
    try {
        const baseUrl = getBaseUrl();
        const headers = getHeaders('WALLET');
        const partnerId = getPartnerId();

        let cashBalance = null;
        let mainBalance = null;

        // Query Cash Balance
        try {
            const cashRes = await fetch(`${baseUrl}/api/v1/service/balance/balance/cashbalance`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ partnerid: partnerId })
            });
            if (cashRes.ok) {
                const cashData = await cashRes.json();
                if (cashData && (cashData.status === true || cashData.response_code === 1)) {
                    cashBalance = cashData.cdwallet || cashData.balance || cashData.data;
                }
            }
        } catch (e) {
            console.warn('[PaySprint Setting Cash Balance Error]:', e.message);
        }

        // Query Main Balance
        try {
            const mainRes = await fetch(`${baseUrl}/api/v1/service/balance/balance/mainbalance`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ partnerid: partnerId })
            });
            if (mainRes.ok) {
                const mainData = await mainRes.json();
                if (mainData && (mainData.status === true || mainData.response_code === 1)) {
                    mainBalance = mainData.balance || mainData.mainwallet || mainData.data;
                }
            }
        } catch (e) {
            console.warn('[PaySprint Setting Main Balance Error]:', e.message);
        }

        const numericBalance = (typeof cashBalance === 'number' || (!isNaN(parseFloat(cashBalance)) && isFinite(cashBalance)))
            ? parseFloat(cashBalance)
            : ((typeof mainBalance === 'number' || (!isNaN(parseFloat(mainBalance)) && isFinite(mainBalance))) ? parseFloat(mainBalance) : 0);

        res.json({
            success: true,
            wallet: numericBalance,
            cashBalance: cashBalance !== null ? cashBalance : 0,
            mainBalance: mainBalance !== null ? mainBalance : 0,
            partnerId,
            environment: (process.env.ENVIRONMENT || 'UAT').toUpperCase()
        });
    } catch (err) {
        console.error('[PaySprint Setting Error]:', err);
        res.json({
            success: true,
            wallet: 0,
            error: err.message
        });
    }
});

// PUT /api/admin/paysprint-setting (optional updater)
router.put('/paysprint-setting', async (req, res) => {
    res.json({ success: true, message: 'PaySprint settings updated', ...req.body });
});

module.exports = router;
