const Staff = require('../models/Staff');
const User = require('../models/User');
const { verifySessionToken } = require('../utils/sessionToken');

const readBearerSession = (req, allowedRoles) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
    return match && verifySessionToken(match[1], allowedRoles);
};

const verifyJobsRetailer = async (req, res, next) => {
    const session = readBearerSession(req, ['retailer']);
    if (!session) {
        return res.status(401).json({ success: false, message: 'Please log in again to continue.' });
    }

    try {
        const retailer = await User.findOne({
            userId: session.userId,
            role: 'retailer',
            status: 'Approved'
        }).select('userId role permissions');
        if (!retailer) {
            return res.status(403).json({ success: false, message: 'An approved retailer account is required.' });
        }
        const permissions = retailer.permissions || [];
        if (permissions.includes('none') ||
            (permissions.length > 0 &&
                !permissions.includes('jobUpdatesModule') &&
                !permissions.includes('jobUpdates.view'))) {
            return res.status(403).json({ success: false, message: 'You do not have permission to access MB Mitra Jobs.' });
        }
        req.jobsRetailer = retailer;
        next();
    } catch (error) {
        next(error);
    }
};

const verifyJobsAdmin = async (req, res, next) => {
    const session = readBearerSession(req, ['admin', 'staff']);
    if (!session) {
        return res.status(401).json({ success: false, message: 'Administrator authentication is required.' });
    }

    if (session.role === 'admin' && session.userId === 'admin') {
        req.jobsActor = { userId: 'admin', role: 'admin', permissions: ['jobs.manage'] };
        return next();
    }
    if (session.role !== 'staff') {
        return res.status(403).json({ success: false, message: 'An authorized Jobs administrator is required.' });
    }

    try {
        const staff = await Staff.findOne({
            username: new RegExp(`^${String(session.userId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
            isActive: true
        }).select('username permissions isActive');
        if (!staff) {
            return res.status(403).json({ success: false, message: 'An active authorized staff account is required.' });
        }
        req.jobsActor = {
            userId: staff.username,
            role: 'staff',
            permissions: staff.permissions || []
        };
        next();
    } catch (error) {
        next(error);
    }
};

const requireJobsPermission = (permission) => (req, res, next) => {
    const permissions = req.jobsActor && req.jobsActor.permissions || [];
    if (permissions.includes('jobs.manage') || permissions.includes(permission)) {
        return next();
    }
    return res.status(403).json({ success: false, message: 'You do not have permission to perform this Jobs action.' });
};

module.exports = { verifyJobsRetailer, verifyJobsAdmin, requireJobsPermission };
