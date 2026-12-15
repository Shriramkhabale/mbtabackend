const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const ReferralCode = require('../models/ReferralCode');
const Referral = require('../models/Referral');
const CommissionRule = require('../models/CommissionRule');
const CommissionLedger = require('../models/CommissionLedger');
const ReferralPayoutRequest = require('../models/ReferralPayoutRequest');
const ReferralAuditLog = require('../models/ReferralAuditLog');
const { verifySessionToken } = require('../utils/sessionToken');

const resolveRetailer = async (req, res, next) => {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const session = match && verifySessionToken(match[1]);
    const userId = session?.userId || req.get('x-user-id') || req.body?.userId || req.query?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Please log in again to continue.' });
    }
    const retailer = await User.findOne({ userId, role: 'retailer', status: 'Approved' });
    if (!retailer) {
      return res.status(403).json({ success: false, message: 'An approved retailer account is required.' });
    }
    req.retailer = retailer;
    next();
  } catch (err) {
    next(err);
  }
};

const maskMobile = (mob) => {
  if (!mob || mob.length < 6) return mob || '—';
  return `${mob.slice(0, 2)}XXXXXX${mob.slice(-2)}`;
};

// ==================== RETAILER: CODE & OVERVIEW ====================

router.get('/my-code', resolveRetailer, async (req, res) => {
  try {
    let refCode = await ReferralCode.findOne({ ownerId: req.retailer._id });
    if (!refCode) {
      const generated = `MB${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      refCode = await ReferralCode.create({
        ownerId: req.retailer._id,
        userId: req.retailer.userId,
        code: generated,
        status: 'Active'
      });
    }
    res.json({ code: refCode.code, status: refCode.status });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/overview', resolveRetailer, async (req, res) => {
  try {
    const { from, to } = req.query;
    const dateFilter = {};
    if (from || to) {
      dateFilter.createdAt = {};
      if (from) dateFilter.createdAt.$gte = new Date(from);
      if (to) dateFilter.createdAt.$lte = new Date(`${to}T23:59:59.999Z`);
    }

    const [referrals, ledger] = await Promise.all([
      Referral.find({ referrerId: req.retailer._id, ...dateFilter }),
      CommissionLedger.find({ referrerId: req.retailer._id, ...dateFilter })
    ]);

    const totalReferrals = referrals.length;
    const b2bReferrals = referrals.filter((r) => r.referralType === 'B2B').length;
    const b2cReferrals = referrals.filter((r) => r.referralType === 'B2C').length;

    const sumByStatus = (st) =>
      ledger.filter((l) => l.status === st).reduce((acc, cur) => acc + (Number(cur.amount) || 0), 0);

    res.json({
      totalReferrals,
      b2bReferrals,
      b2cReferrals,
      pendingCommission: sumByStatus('Pending'),
      approvedCommission: sumByStatus('Approved'),
      paidCommission: sumByStatus('Paid')
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/my-referrals', resolveRetailer, async (req, res) => {
  try {
    const list = await Referral.find({ referrerId: req.retailer._id }).sort({ createdAt: -1 });
    const masked = list.map((r) => {
      const obj = r.toObject();
      obj.inviteeMobile = maskMobile(obj.inviteeMobile);
      return obj;
    });
    res.json(masked);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/ledger', resolveRetailer, async (req, res) => {
  try {
    const list = await CommissionLedger.find({ referrerId: req.retailer._id }).sort({ createdAt: -1 });
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/payouts', resolveRetailer, async (req, res) => {
  try {
    const [ledger, payouts] = await Promise.all([
      CommissionLedger.find({ referrerId: req.retailer._id }),
      ReferralPayoutRequest.find({ retailerId: req.retailer._id }).sort({ createdAt: -1 })
    ]);

    const sumLedger = (st) => ledger.filter((l) => l.status === st).reduce((a, b) => a + b.amount, 0);
    const pendingEarnings = sumLedger('Pending');
    const approvedEarnings = sumLedger('Approved');
    const paidEarnings = sumLedger('Paid');
    const requestedOrPaid = payouts
      .filter((p) => !['Rejected', 'Failed'].includes(p.status))
      .reduce((a, b) => a + b.amount, 0);

    const availableBalance = Math.max(0, approvedEarnings - requestedOrPaid);

    res.json({
      totalEarnings: pendingEarnings + approvedEarnings + paidEarnings,
      pendingEarnings,
      approvedEarnings,
      availableBalance,
      paidEarnings,
      minThreshold: 100,
      payouts
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/payouts', resolveRetailer, async (req, res) => {
  try {
    const { amount, payoutMethod, destinationRef } = req.body;
    const reqAmt = Number(amount);
    if (!reqAmt || reqAmt < 100) {
      return res.status(400).json({ message: 'Minimum payout threshold is ₹100.' });
    }

    const ledger = await CommissionLedger.find({ referrerId: req.retailer._id, status: 'Approved' });
    const approvedTotal = ledger.reduce((a, b) => a + b.amount, 0);
    const existingPayouts = await ReferralPayoutRequest.find({
      retailerId: req.retailer._id,
      status: { $nin: ['Rejected', 'Failed'] }
    });
    const usedTotal = existingPayouts.reduce((a, b) => a + b.amount, 0);
    const available = Math.max(0, approvedTotal - usedTotal);

    if (reqAmt > available) {
      return res.status(400).json({ message: `Insufficient approved referral balance. Available: ₹${available}` });
    }

    const payoutId = `PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const payout = await ReferralPayoutRequest.create({
      payoutId,
      retailerId: req.retailer._id,
      userId: req.retailer.userId,
      retailerName: req.retailer.shopName || req.retailer.name || req.retailer.userId,
      amount: reqAmt,
      payoutMethod: payoutMethod || 'Wallet Credit',
      destinationRef: destinationRef || 'MB Mitra Wallet',
      status: 'Pending'
    });

    res.status(201).json({ success: true, payout });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/program-details', async (_req, res) => {
  try {
    const rules = await CommissionRule.find({ isActive: true }).sort({ referralType: 1, createdAt: -1 });
    res.json({ rules });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ATTRIBUTION ====================

router.post('/attribute', async (req, res) => {
  try {
    const { code, referralType, inviteeName, inviteeMobile, inviteeUserId } = req.body;
    if (!code || !inviteeMobile) {
      return res.status(400).json({ message: 'Referral code and mobile are required.' });
    }

    const refCode = await ReferralCode.findOne({ code: code.trim().toUpperCase(), status: 'Active' });
    if (!refCode) {
      return res.status(404).json({ message: 'Invalid or inactive referral code.' });
    }

    const referrer = await User.findById(refCode.ownerId);
    if (!referrer) return res.status(404).json({ message: 'Referrer not found.' });

    // Self-referral check
    if (referrer.mobile === inviteeMobile || (inviteeUserId && referrer.userId === inviteeUserId)) {
      return res.status(400).json({ message: 'Self-referral is not permitted.' });
    }

    // Duplicate mobile check
    const existing = await Referral.findOne({ inviteeMobile });
    if (existing) {
      return res.status(400).json({ message: 'This mobile number has already been attributed.' });
    }

    const referralId = `REF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const referral = await Referral.create({
      referralId,
      referrerId: referrer._id,
      referrerUserId: referrer.userId,
      inviteeUserId: inviteeUserId || '',
      inviteeName: inviteeName || '',
      inviteeMobile,
      referralType: referralType === 'B2C' ? 'B2C' : 'B2B',
      codeUsed: refCode.code,
      status: 'Pending'
    });

    res.status(201).json({ success: true, referral });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ADMIN ENDPOINTS ====================

router.get('/admin/overview', async (_req, res) => {
  try {
    const [referrals, ledger, payouts] = await Promise.all([
      Referral.find(),
      CommissionLedger.find(),
      ReferralPayoutRequest.find()
    ]);

    const sumLedger = (st) => ledger.filter((l) => l.status === st).reduce((a, b) => a + b.amount, 0);

    res.json({
      totalReferrals: referrals.length,
      b2bReferrals: referrals.filter((r) => r.referralType === 'B2B').length,
      b2cReferrals: referrals.filter((r) => r.referralType === 'B2C').length,
      activeReferrals: referrals.filter((r) => r.status === 'Active' || r.status === 'Eligible').length,
      pendingReferrals: referrals.filter((r) => r.status === 'Pending').length,
      pendingLiability: sumLedger('Pending'),
      approvedCommission: sumLedger('Approved'),
      paidCommission: sumLedger('Paid'),
      reversedCommission: sumLedger('Reversed'),
      pendingPayouts: payouts.filter((p) => p.status === 'Pending' || p.status === 'Under Review').length
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/admin/referrals', async (_req, res) => {
  try {
    res.json(await Referral.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/admin/referrals/:id/flag', async (req, res) => {
  try {
    const { status, flagReason } = req.body;
    const updated = await Referral.findByIdAndUpdate(
      req.params.id,
      { status: status || 'Flagged', flagReason: flagReason || '' },
      { new: true }
    );
    await ReferralAuditLog.create({
      actorId: 'admin',
      action: `REFERRAL_${status || 'FLAGGED'}`,
      entityType: 'Referral',
      entityId: req.params.id,
      reason: flagReason || ''
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/admin/rules', async (_req, res) => {
  try {
    res.json(await CommissionRule.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/admin/rules', async (req, res) => {
  try {
    const rule = await CommissionRule.create(req.body);
    res.status(201).json(rule);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/admin/rules/:id', async (req, res) => {
  try {
    const updated = await CommissionRule.findByIdAndUpdate(req.params.id, req.body, { new: true });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/admin/rules/:id', async (req, res) => {
  try {
    await CommissionRule.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/admin/ledger', async (_req, res) => {
  try {
    res.json(await CommissionLedger.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/admin/ledger/:id/decision', async (req, res) => {
  try {
    const { status, reason } = req.body;
    if (['Reversed', 'Rejected', 'Hold'].includes(status) && !reason) {
      return res.status(400).json({ message: `A reason is mandatory for ${status}.` });
    }
    const entry = await CommissionLedger.findById(req.params.id);
    if (!entry) return res.status(404).json({ message: 'Ledger entry not found.' });

    entry.status = status;
    if (reason) entry.reversalReason = reason;
    if (status === 'Approved') entry.approvedAt = new Date();
    entry.adminId = 'admin';
    await entry.save();

    await ReferralAuditLog.create({
      actorId: 'admin',
      action: `COMMISSION_${status.toUpperCase()}`,
      entityType: 'CommissionLedger',
      entityId: entry.ledgerId,
      reason: reason || ''
    });

    res.json({ success: true, entry });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.get('/admin/payouts', async (_req, res) => {
  try {
    res.json(await ReferralPayoutRequest.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/admin/payouts/:id', async (req, res) => {
  try {
    const { status, transactionReference, adminRemarks } = req.body;
    const payout = await ReferralPayoutRequest.findById(req.params.id);
    if (!payout) return res.status(404).json({ message: 'Payout request not found.' });

    if (status === 'Paid' && payout.status !== 'Paid' && payout.payoutMethod === 'Wallet Credit') {
      const refNum = transactionReference || `REF-WAL-${Date.now().toString(36).toUpperCase()}`;
      const updatedUser = await User.findByIdAndUpdate(
        payout.retailerId,
        { $inc: { walletBalance: payout.amount } },
        { new: true }
      );
      if (updatedUser) {
        await WalletTransaction.create({
          userId: payout.userId,
          transactionType: 'Credit',
          amount: payout.amount,
          balanceBefore: updatedUser.walletBalance - payout.amount,
          balanceAfter: updatedUser.walletBalance,
          description: `Referral Earnings (${payout.payoutId})`,
          referenceNumber: refNum,
          status: 'Success'
        });
      }
      payout.transactionReference = refNum;
    } else if (transactionReference) {
      payout.transactionReference = transactionReference;
    }

    payout.status = status;
    if (adminRemarks !== undefined) payout.adminRemarks = adminRemarks;
    if (status === 'Paid') payout.processedAt = new Date();
    await payout.save();

    await ReferralAuditLog.create({
      actorId: 'admin',
      action: `PAYOUT_${status.toUpperCase()}`,
      entityType: 'ReferralPayoutRequest',
      entityId: payout.payoutId,
      reason: adminRemarks || ''
    });

    res.json({ success: true, payout });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;
