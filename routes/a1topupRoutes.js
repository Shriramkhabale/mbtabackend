/**
 * A1Topup Routes
 * Complete recharge API integration
 */

const express = require('express');
const router = express.Router();
const a1topupController = require('../controllers/a1topupController');
const User = require('../models/User');
const { verifySessionToken } = require('../utils/sessionToken');

const verifyRetailerAuth = async (req, res, next) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
    const session = match && verifySessionToken(match[1], ['retailer']);

    if (!session) {
        return res.status(401).json({ success: false, message: 'Please log in again to continue.' });
    }

    try {
        const retailer = await User.findOne({
            userId: session.userId,
            role: 'retailer',
            status: 'Approved'
        }).select('userId retailerId role permissions');

        if (!retailer) {
            return res.status(403).json({ success: false, message: 'An approved retailer account is required.' });
        }

        req.user = retailer;
        next();
    } catch (error) {
        next(error);
    }
};

const verifyAdminAuth = (req, res, next) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
    const session = match && verifySessionToken(match[1], ['admin']);

    if (!session) {
        return res.status(401).json({ success: false, message: 'Administrator authentication is required.' });
    }

    req.user = { userId: session.userId, role: session.role };
    next();
};

// ===== PUBLIC ENDPOINTS =====

/**
 * GET /api/a1topup/callback
 * A1Topup provider callback endpoint (public, no auth)
 * Query params: txid, status, opid, sandbox
 */
router.get('/callback', a1topupController.handleCallback);

/**
 * POST /api/a1topup/callback
 * Alternative POST endpoint for callbacks
 */
router.post('/callback', a1topupController.handleCallback);

/**
 * GET /api/a1topup/operators
 * List available operators (public)
 * Query: ?category=prepaid|dth|postpaid|electricity|gas|fastag|giftcard
 */
router.get('/operators', a1topupController.listOperators);
router.get('/circles', a1topupController.listCircles);

/**
 * GET /api/a1topup/detect-operator?number=9876543210
 * Auto-detect operator and circle from a mobile number (A1Plan API)
 * Requires an approved retailer session because this lookup uses the A1 Plan API.
 */
router.get('/detect-operator', verifyRetailerAuth, a1topupController.detectOperatorCircle);

// ===== AUTHENTICATED ENDPOINTS =====

/**
 * POST /api/a1topup/recharge
 * Submit recharge request
 * Body: { number, amount, operatorcode, circlecode, [value1] }
 */
router.post('/recharge', verifyRetailerAuth, a1topupController.submitRecharge);
router.post('/plans', verifyRetailerAuth, a1topupController.fetchMobilePlans);

/**
 * POST /api/a1topup/status
 * Check specific transaction status
 */
router.post('/status', verifyRetailerAuth, a1topupController.checkStatus);
router.get('/status/:orderid', verifyRetailerAuth, a1topupController.checkStatus);

/**
 * GET /api/a1topup/history
 * Get user's transaction history
 * Query: ?status=Success|Failure|Pending
 *        &serviceType=prepaid|dth|postpaid|electricity|gas|fastag|giftcard
 *        &startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 */
router.get('/history', verifyRetailerAuth, a1topupController.getHistory);

/**
 * POST /api/a1topup/complaint
 * Raise complaint against transaction
 * Body: { orderid, message }
 */
router.post('/complaint', verifyRetailerAuth, a1topupController.raiseComplaint);

/**
 * POST /api/a1topup/dispute/raise
 * Raise dispute against transaction
 * Body: { orderid, remark }
 */
router.post('/dispute/raise', verifyRetailerAuth, a1topupController.raiseDispute);

/**
 * GET /api/a1topup/dispute/status/:orderid
 * Check dispute status
 */
router.post('/dispute/status', verifyRetailerAuth, a1topupController.checkDisputeStatus);
router.get('/dispute/status/:orderid', verifyRetailerAuth, a1topupController.checkDisputeStatus);

// ===== ADMIN ENDPOINTS =====

/**
 * GET /api/a1topup/balance
 * Get A1Topup provider wallet balance (admin only)
 */
router.get('/balance', verifyAdminAuth, a1topupController.getBalance);

module.exports = router;
