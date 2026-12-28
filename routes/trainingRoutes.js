const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const TrainingVideo = require('../models/TrainingVideo');
const TrainingSession = require('../models/TrainingSession');
const TrainingBooking = require('../models/TrainingBooking');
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

const requireAuthenticatedRetailer = async (req, res, next) => {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const session = match && verifySessionToken(match[1]);
    if (!session) {
      return res.status(401).json({ success: false, message: 'Please log in again to continue.' });
    }

    const retailer = await User.findOne({
      userId: session.userId,
      role: 'retailer',
      status: 'Approved'
    });
    if (!retailer) {
      return res.status(403).json({ success: false, message: 'An approved retailer account is required.' });
    }

    req.retailer = retailer;
    next();
  } catch (err) {
    next(err);
  }
};

// ==================== RETAILER: VIDEOS & SESSIONS ====================

router.get('/videos', resolveRetailer, async (_req, res) => {
  try {
    const videos = await TrainingVideo.find({ status: 'Active' }).sort({ createdAt: -1 });
    res.json(videos);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/videos/:id/unlock', requireAuthenticatedRetailer, async (req, res) => {
  try {
    const video = await TrainingVideo.findById(req.params.id);
    if (!video || video.status !== 'Active') return res.status(404).json({ message: 'Video not found.' });

    const fee = Number(video.price || 0);
    if (video.isFree || fee <= 0) {
      return res.json({ success: true, video });
    }

    const updatedUser = await User.findOneAndUpdate(
      { _id: req.retailer._id, walletBalance: { $gte: fee } },
      { $inc: { walletBalance: -fee } },
      { new: true }
    );
    if (!updatedUser) {
      return res.status(400).json({ message: `Insufficient wallet balance. Required: ₹${fee}` });
    }

    const paymentReference = `TRN-VIDEO-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    try {
      await WalletTransaction.create({
        userId: req.retailer.userId,
        transactionType: 'Debit',
        amount: fee,
        balanceBefore: updatedUser.walletBalance + fee,
        balanceAfter: updatedUser.walletBalance,
        description: `Paid Training Video: ${video.title}`,
        referenceNumber: paymentReference,
        status: 'Success',
      });
    } catch (transactionError) {
      await User.findByIdAndUpdate(req.retailer._id, { $inc: { walletBalance: fee } });
      throw transactionError;
    }

    res.json({ success: true, video, walletBalance: updatedUser.walletBalance });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/sessions', resolveRetailer, async (_req, res) => {
  try {
    const sessions = await TrainingSession.find({ status: 'Active' })
      .select('-meetingLink')
      .sort({ date: 1, startTime: 1 });
    res.json(sessions);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== RETAILER: FULL-PAYMENT BOOKING ====================

router.post('/book', resolveRetailer, async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ message: 'Training session ID is required.' });

    const session = await TrainingSession.findById(sessionId);
    if (!session || session.status !== 'Active') {
      return res.status(404).json({ message: 'Training session is not available for booking.' });
    }

    const existing = await TrainingBooking.findOne({
      retailerId: req.retailer._id,
      trainingSessionId: session._id,
      bookingStatus: { $ne: 'Cancelled' }
    });
    if (existing) {
      return res.status(400).json({ message: `You have already booked this training (${existing.bookingId}).` });
    }

    const fee = Number(session.trainingFee) || 0;
    const paymentReference = `TRN-PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    if (fee > 0) {
      const updatedUser = await User.findOneAndUpdate(
        { _id: req.retailer._id, walletBalance: { $gte: fee } },
        { $inc: { walletBalance: -fee } },
        { new: true }
      );
      if (!updatedUser) {
        return res.status(400).json({ message: `Insufficient wallet balance. Required: ₹${fee}` });
      }

      await WalletTransaction.create({
        userId: req.retailer.userId,
        transactionType: 'Debit',
        amount: fee,
        balanceBefore: updatedUser.walletBalance + fee,
        balanceAfter: updatedUser.walletBalance,
        description: `Training Booking: ${session.title}`,
        referenceNumber: paymentReference,
        status: 'Success'
      });
    }

    const bookingId = `TRN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const booking = await TrainingBooking.create({
      bookingId,
      retailerId: req.retailer._id,
      userId: req.retailer.userId,
      retailerName: req.retailer.name || req.retailer.shopName || req.retailer.userId,
      retailerMobile: req.retailer.mobile || '',
      trainingSessionId: session._id,
      trainingTitle: session.title,
      trainingDate: session.date,
      trainingTime: session.startTime,
      amountPaid: fee,
      paymentReference,
      paymentStatus: 'Paid',
      bookingStatus: 'Pending',
      retainedAmount: fee
    });

    res.status(201).json({ success: true, booking });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to complete booking.' });
  }
});

router.get('/my-bookings', resolveRetailer, async (req, res) => {
  try {
    const bookings = await TrainingBooking.find({ retailerId: req.retailer._id })
      .populate('trainingSessionId', 'meetingLink contactDetails trainingType')
      .sort({ createdAt: -1 });

    const safeList = bookings.map((b) => {
      const obj = b.toObject();
      const canSeeMeeting = obj.bookingStatus === 'Confirmed' || obj.bookingStatus === 'Completed';
      obj.meetingLink = canSeeMeeting ? obj.trainingSessionId?.meetingLink || '' : '';
      obj.contactDetails = canSeeMeeting ? obj.trainingSessionId?.contactDetails || '' : '';
      return obj;
    });
    res.json(safeList);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ADMIN: VIDEO MANAGEMENT ====================

router.get('/admin/videos', async (_req, res) => {
  try {
    res.json(await TrainingVideo.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/admin/videos', async (req, res) => {
  try {
    const video = await TrainingVideo.create(req.body);
    res.status(201).json(video);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/admin/videos/:id', async (req, res) => {
  try {
    const updated = await TrainingVideo.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!updated) return res.status(404).json({ message: 'Video not found.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/admin/videos/:id', async (req, res) => {
  try {
    await TrainingVideo.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ADMIN: TRAINING SESSIONS ====================

router.get('/admin/sessions', async (_req, res) => {
  try {
    res.json(await TrainingSession.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/admin/sessions', async (req, res) => {
  try {
    const session = await TrainingSession.create(req.body);
    res.status(201).json(session);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/admin/sessions/:id', async (req, res) => {
  try {
    const updated = await TrainingSession.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!updated) return res.status(404).json({ message: 'Session not found.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/admin/sessions/:id', async (req, res) => {
  try {
    await TrainingSession.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ADMIN: BOOKINGS & REFUND DECISIONS ====================

router.get('/admin/bookings', async (_req, res) => {
  try {
    res.json(await TrainingBooking.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/admin/bookings/:id/status', async (req, res) => {
  try {
    const { bookingStatus, certificateUrl } = req.body;
    const update = {};
    if (bookingStatus) update.bookingStatus = bookingStatus;
    if (certificateUrl !== undefined) update.certificateUrl = certificateUrl;
    const updated = await TrainingBooking.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!updated) return res.status(404).json({ message: 'Booking not found.' });
    res.json({ success: true, booking: updated });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/admin/bookings/:id/refund', async (req, res) => {
  try {
    const { decision, refundAmount, adminRemarks } = req.body;
    if (!['REJECT', 'FULLY APPROVED', 'PARTIALLY APPROVED'].includes(decision)) {
      return res.status(400).json({ message: 'Invalid refund decision.' });
    }

    const booking = await TrainingBooking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found.' });
    if (booking.refundDecision !== 'None') {
      return res.status(400).json({ message: 'A refund decision has already been recorded for this booking.' });
    }

    const paid = Number(booking.amountPaid) || 0;
    let approvedAmt = 0;
    let refundStatus = 'Refund Rejected';

    if (decision === 'REJECT') {
      approvedAmt = 0;
      refundStatus = 'Refund Rejected';
    } else if (decision === 'FULLY APPROVED') {
      approvedAmt = paid;
      refundStatus = 'Fully Refunded';
    } else if (decision === 'PARTIALLY APPROVED') {
      const parsed = Number(refundAmount);
      if (!parsed || parsed <= 0 || parsed >= paid) {
        return res.status(400).json({ message: `Partial refund must be greater than ₹0 and less than ₹${paid}.` });
      }
      approvedAmt = parsed;
      refundStatus = 'Partially Refunded';
    }

    let refundRef = '';
    if (approvedAmt > 0) {
      refundRef = booking.paymentReference;
      const updatedUser = await User.findByIdAndUpdate(
        booking.retailerId,
        { $inc: { walletBalance: approvedAmt } },
        { new: true }
      );
      if (updatedUser) {
        await WalletTransaction.create({
          userId: booking.userId,
          transactionType: 'Credit',
          amount: approvedAmt,
          balanceBefore: updatedUser.walletBalance - approvedAmt,
          balanceAfter: updatedUser.walletBalance,
          description: `Training Refund (${decision}): ${booking.trainingTitle}`,
          referenceNumber: refundRef,
          status: 'Success'
        });
      }
    }

    booking.refundDecision = decision;
    booking.approvedRefundAmount = approvedAmt;
    booking.retainedAmount = Math.max(0, paid - approvedAmt);
    booking.refundStatus = refundStatus;
    booking.refundReference = refundRef;
    booking.adminRemarks = (adminRemarks || '').trim();
    booking.decisionDate = new Date();
    await booking.save();

    res.json({ success: true, booking });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to process refund decision.' });
  }
});

module.exports = router;
