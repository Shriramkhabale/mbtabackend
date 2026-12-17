const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const GroupBookingRequest = require('../models/GroupBookingRequest');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { verifySessionToken } = require('../utils/sessionToken');

const uploadDir = path.join(__dirname, '..', 'uploads', 'group-bookings');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
const configPath = path.join(uploadDir, 'config.json');
const readConfig = () => {
  try {
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {}
  return { defaultServiceFee: 0 };
};

const allowedExtensions = ['.pdf', '.xls', '.xlsx', '.jpg', '.jpeg', '.png'];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!allowedExtensions.includes(ext)) {
      return cb(new Error('Only PDF, XLS, XLSX, JPG, JPEG, and PNG files are allowed.'));
    }
    cb(null, true);
  },
});

const authenticateRetailer = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    let user = null;

    if (token) {
      const decoded = verifySessionToken(token);
      if (decoded && decoded.userId) {
        user = await User.findOne({ userId: decoded.userId, role: 'retailer', status: 'Approved' });
      }
    }

    if (!user && req.headers['x-user-id']) {
      user = await User.findOne({ userId: req.headers['x-user-id'], role: 'retailer', status: 'Approved' });
    }

    if (!user) {
      return res.status(401).json({ success: false, message: 'Unauthorized retailer access.' });
    }

    req.retailer = user;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Authentication failed.' });
  }
};

const generateRequestId = () => {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `GBR${y}${m}${d}${rand}`;
};

// Retailer: Submit Group Booking Request (NO payment deduction)
router.post('/submit', authenticateRetailer, (req, res) => {
  upload.single('attachment')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'File upload failed.' });
    }

    try {
      const {
        bookingType,
        tripType,
        fromCity,
        toCity,
        travelDate,
        returnDate,
        passengers,
        contactPerson,
        mobileNumber,
        groupName,
        requirementDetails,
      } = req.body;

      if (!bookingType || !['Bus', 'Flight', 'Train'].includes(bookingType)) {
        return res.status(400).json({ success: false, message: 'Valid booking category (Bus, Flight, Train) is required.' });
      }
      if (!fromCity || !toCity || !travelDate || !passengers || !contactPerson || !mobileNumber) {
        return res.status(400).json({ success: false, message: 'Please fill all required journey and contact fields.' });
      }

      const passengerCount = Number(passengers);
      if (!Number.isFinite(passengerCount) || passengerCount < 1) {
        return res.status(400).json({ success: false, message: 'Number of passengers must be at least 1.' });
      }

      let requestId = generateRequestId();
      while (await GroupBookingRequest.exists({ requestId })) {
        requestId = generateRequestId();
      }

      const newRequest = await GroupBookingRequest.create({
        requestId,
        retailerId: req.retailer._id,
        userId: req.retailer.userId,
        retailerName: req.retailer.name || req.retailer.shopName || req.retailer.userId,
        retailerMobile: req.retailer.mobile || '',
        bookingType,
        tripType: tripType || 'One Way',
        fromCity: fromCity.trim(),
        toCity: toCity.trim(),
        travelDate: travelDate.trim(),
        returnDate: returnDate ? returnDate.trim() : '',
        passengers: passengerCount,
        contactPerson: contactPerson.trim(),
        mobileNumber: mobileNumber.trim(),
        groupName: groupName ? groupName.trim() : '',
        requirementDetails: requirementDetails ? requirementDetails.trim() : '',
        attachmentPath: req.file ? `/api/group-bookings/file/${req.file.filename}` : '',
        attachmentName: req.file ? req.file.originalname : '',
        requestStatus: 'Pending',
        updates: [
          {
            status: 'Pending',
            remark: 'Group booking request submitted by retailer.',
            updatedBy: req.retailer.userId,
          },
        ],
      });

      return res.status(201).json({
        success: true,
        message: `Group Booking Request submitted successfully. Request ID: ${newRequest.requestId}`,
        data: newRequest,
      });
    } catch (error) {
      console.error('Group booking submit error:', error);
      return res.status(500).json({ success: false, message: 'Failed to submit group booking request.' });
    }
  });
});

// Retailer: Get My Requests
router.get('/my-requests', authenticateRetailer, async (req, res) => {
  try {
    const requests = await GroupBookingRequest.find({ userId: req.retailer.userId })
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, data: requests });
  } catch (error) {
    console.error('Get my group booking requests error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load your requests.' });
  }
});

// Retailer: Accept or Reject Quotation
router.post('/:id/respond-quote', authenticateRetailer, async (req, res) => {
  try {
    const { action } = req.body; // 'accept' | 'reject'
    if (!['accept', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action.' });
    }

    const request = await GroupBookingRequest.findOne({ _id: req.params.id, userId: req.retailer.userId });
    if (!request) {
      return res.status(404).json({ success: false, message: 'Group booking request not found.' });
    }

    if (request.requestStatus !== 'Quoted') {
      return res.status(400).json({ success: false, message: 'Quotation is not in a quotable state.' });
    }

    if (action === 'accept') {
      request.quotationAccepted = true;
      request.requestStatus = 'Awaiting Payment';
      request.updates.push({
        status: 'Awaiting Payment',
        remark: 'Retailer accepted the quotation.',
        updatedBy: req.retailer.userId,
      });
    } else {
      request.quotationAccepted = false;
      request.requestStatus = 'Closed';
      request.updates.push({
        status: 'Closed',
        remark: 'Retailer rejected the quotation.',
        updatedBy: req.retailer.userId,
      });
    }

    await request.save();
    return res.json({
      success: true,
      message: action === 'accept' ? 'Quotation accepted. You can now proceed to payment.' : 'Quotation rejected and request closed.',
      data: request,
    });
  } catch (error) {
    console.error('Respond quote error:', error);
    return res.status(500).json({ success: false, message: 'Failed to process quotation response.' });
  }
});

// Retailer: Pay via MB Mitra Wallet after accepting quotation
router.post('/:id/pay', authenticateRetailer, async (req, res) => {
  try {
    const request = await GroupBookingRequest.findOne({ _id: req.params.id, userId: req.retailer.userId });
    if (!request) {
      return res.status(404).json({ success: false, message: 'Group booking request not found.' });
    }

    if (!request.quotationAccepted || request.requestStatus !== 'Awaiting Payment') {
      return res.status(400).json({ success: false, message: 'Please accept the admin quotation before making payment.' });
    }

    if (request.paymentStatus === 'Paid') {
      return res.status(400).json({ success: false, message: 'This booking request has already been paid.' });
    }

    const amount = Number(request.finalPayableAmount || 0);
    if (amount < 0) {
      return res.status(400).json({ success: false, message: 'Invalid payable amount.' });
    }

    const retailer = await User.findById(req.retailer._id);
    if (!retailer) {
      return res.status(404).json({ success: false, message: 'Retailer account not found.' });
    }

    const balanceBefore = Number(retailer.walletBalance || 0);
    if (balanceBefore < amount) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Available: ₹${balanceBefore.toFixed(2)}, Required: ₹${amount.toFixed(2)}.`,
      });
    }

    const balanceAfter = balanceBefore - amount;
    const referenceNumber = `GBPAY${Date.now()}`;

    retailer.walletBalance = balanceAfter;
    await retailer.save();

    await WalletTransaction.create({
      userId: retailer.userId,
      transactionType: 'Debit',
      amount,
      balanceBefore,
      balanceAfter,
      description: `Group Booking Payment (${request.bookingType}) - ${request.requestId}`,
      referenceNumber,
      status: 'Success',
    });

    request.paymentStatus = 'Paid';
    request.paymentReference = referenceNumber;
    request.requestStatus = 'Confirmed';
    request.updates.push({
      status: 'Confirmed',
      remark: `Payment of ₹${amount.toFixed(2)} completed via Wallet (Ref: ${referenceNumber}).`,
      updatedBy: retailer.userId,
    });
    await request.save();

    return res.json({
      success: true,
      message: 'Payment successful! Your group booking is now Confirmed.',
      data: request,
      walletBalance: balanceAfter,
    });
  } catch (error) {
    console.error('Group booking payment error:', error);
    return res.status(500).json({ success: false, message: 'Payment processing failed.' });
  }
});

// Admin: List all Group Booking Requests
router.get('/admin/all', async (req, res) => {
  try {
    const { bookingType, status, search } = req.query;
    const filter = {};
    if (bookingType && ['Bus', 'Flight', 'Train'].includes(bookingType)) {
      filter.bookingType = bookingType;
    }
    if (status && status !== 'All') {
      if (status === 'In Process') {
        filter.requestStatus = { $in: ['Pending', 'In Process', 'Quoted', 'Awaiting Payment'] };
      } else {
        filter.requestStatus = status;
      }
    }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { requestId: regex },
        { userId: regex },
        { retailerName: regex },
        { mobileNumber: regex },
        { contactPerson: regex },
        { fromCity: regex },
        { toCity: regex },
      ];
    }

    const requests = await GroupBookingRequest.find(filter).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: requests });
  } catch (error) {
    console.error('Admin list group bookings error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load group booking requests.' });
  }
});

// Admin: Send/Update Quotation (Booking Fare + Admin-configured Service Fee)
router.put('/admin/:id/quote', async (req, res) => {
  try {
    const { bookingFare, serviceFee, quotationValidity, adminRemarks } = req.body;
    const fareNum = Number(bookingFare);
    const feeNum = Number(serviceFee);

    if (!Number.isFinite(fareNum) || fareNum < 0) {
      return res.status(400).json({ success: false, message: 'Valid Booking Fare is required (>= 0).' });
    }
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      return res.status(400).json({ success: false, message: 'Valid Service Fee is required (>= 0).' });
    }

    const request = await GroupBookingRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Group booking request not found.' });
    }

    request.bookingFare = fareNum;
    request.serviceFee = feeNum;
    request.finalPayableAmount = fareNum + feeNum;
    request.quotationValidity = quotationValidity ? String(quotationValidity).trim() : '';
    request.adminRemarks = adminRemarks ? String(adminRemarks).trim() : '';
    request.quotationAccepted = false;
    request.requestStatus = 'Quoted';
    request.updates.push({
      status: 'Quoted',
      remark: `Quotation sent: Fare ₹${fareNum} + Service Fee ₹${feeNum} = ₹${fareNum + feeNum}.`,
      updatedBy: 'Admin',
    });

    await request.save();
    return res.json({ success: true, message: 'Quotation sent to retailer.', data: request });
  } catch (error) {
    console.error('Admin quote error:', error);
    return res.status(500).json({ success: false, message: 'Failed to send quotation.' });
  }
});

// Admin: Update Request Status & Remarks
router.put('/admin/:id/status', async (req, res) => {
  try {
    const { requestStatus, adminRemarks } = req.body;
    const allowed = ['Pending', 'In Process', 'Quoted', 'Awaiting Payment', 'Confirmed', 'Completed', 'Closed'];
    if (!allowed.includes(requestStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid status value.' });
    }

    const request = await GroupBookingRequest.findById(req.params.id);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Group booking request not found.' });
    }

    request.requestStatus = requestStatus;
    if (typeof adminRemarks === 'string') {
      request.adminRemarks = adminRemarks.trim();
    }
    request.updates.push({
      status: requestStatus,
      remark: adminRemarks ? adminRemarks.trim() : `Status updated to ${requestStatus}.`,
      updatedBy: 'Admin',
    });

    await request.save();
    return res.json({ success: true, message: `Status updated to ${requestStatus}.`, data: request });
  } catch (error) {
    console.error('Admin status update error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update status.' });
  }
});

// Admin: Upload Confirmed Ticket & PNR Details
router.post('/admin/:id/ticket', (req, res) => {
  upload.single('ticket')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Ticket upload failed.' });
    }

    try {
      const { pnrDetails, adminRemarks, markCompleted } = req.body;
      const request = await GroupBookingRequest.findById(req.params.id);
      if (!request) {
        return res.status(404).json({ success: false, message: 'Group booking request not found.' });
      }

      if (req.file) {
        request.ticketPath = `/api/group-bookings/file/${req.file.filename}`;
        request.ticketName = req.file.originalname;
      }
      if (typeof pnrDetails === 'string') {
        request.pnrDetails = pnrDetails.trim();
      }
      if (typeof adminRemarks === 'string' && adminRemarks.trim()) {
        request.adminRemarks = adminRemarks.trim();
      }

      if (markCompleted === 'true' || markCompleted === true) {
        request.requestStatus = 'Completed';
      }

      request.updates.push({
        status: request.requestStatus,
        remark: `Ticket/PNR updated${request.pnrDetails ? ` (PNR: ${request.pnrDetails})` : ''}.`,
        updatedBy: 'Admin',
      });

      await request.save();
      return res.json({ success: true, message: 'Ticket and PNR details saved.', data: request });
    } catch (error) {
      console.error('Admin ticket upload error:', error);
      return res.status(500).json({ success: false, message: 'Failed to save ticket details.' });
    }
  });
});

// Public/Retailer: Get Group Booking Config (defaultServiceFee)
router.get('/config', (_req, res) => {
  return res.json({ success: true, data: readConfig() });
});

// Admin: Update Group Booking Config (defaultServiceFee)
router.put('/admin/config', (req, res) => {
  const fee = Number(req.body?.defaultServiceFee);
  if (!Number.isFinite(fee) || fee < 0) {
    return res.status(400).json({ success: false, message: 'Valid service fee (>= 0) is required.' });
  }
  const next = { ...readConfig(), defaultServiceFee: fee };
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2), 'utf8');
  return res.json({ success: true, message: 'Default service fee updated.', data: next });
});

// Serve uploaded attachment / ticket files
router.get('/file/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  const filePath = path.join(uploadDir, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, message: 'File not found.' });
  }
  return res.sendFile(filePath);
});

module.exports = router;
