const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const SupportTicket = require('../models/SupportTicket');
const { getNextTicketId } = require('../models/Counter');
const User = require('../models/User');
const Staff = require('../models/Staff');
const { verifySessionToken } = require('../utils/sessionToken');

// Ensure upload folder exists
const ATTACHMENTS_DIR = path.join(__dirname, '..', 'uploads', 'support_tickets');
if (!fs.existsSync(ATTACHMENTS_DIR)) {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
}

// Multer Storage Configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, ATTACHMENTS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 40);
    const unique = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    cb(null, `${safeBase}_${unique}${ext}`);
  }
});

// File Type & Size Validator
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return cb(new Error(`Invalid file type (${ext}). Only JPG, JPEG, PNG, and PDF files are allowed.`));
  }
  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 5 // Up to 5 files per ticket
  }
});

/**
 * Helper to identify the authenticated caller
 */
function resolveCaller(req) {
  // Check authorization header
  const authHeader = req.headers['authorization'] || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (match) {
    const session = verifySessionToken(match[1]);
    if (session && session.userId) {
      let uid = String(session.userId).trim();
      let retId = uid.includes('-EMP') ? uid.split('-EMP')[0].trim() : uid;
      return {
        userId: uid,
        retailerId: retId,
        userName: session.username || session.fullName || uid,
        role: uid.includes('-EMP') ? 'employee' : 'retailer',
        isAuthenticated: true
      };
    }
  }

  // Fallback to headers
  const headerUser = req.headers['x-user-id'] || req.headers['x-retailer-id'] || req.headers['x-employee-uid'];
  const headerName = req.headers['x-user-name'] || req.headers['x-employee-name'] || req.headers['x-retailer-name'];
  if (headerUser && typeof headerUser === 'string' && headerUser.trim() && headerUser.toLowerCase() !== 'user') {
    let uid = headerUser.trim();
    let retId = uid.includes('-EMP') ? uid.split('-EMP')[0].trim() : uid;
    return {
      userId: uid,
      retailerId: retId,
      userName: headerName ? String(headerName).trim() : uid,
      role: uid.includes('-EMP') ? 'employee' : 'retailer',
      isAuthenticated: true
    };
  }

  // Default fallback for development/test environment
  return {
    userId: 'MBTAR000010101',
    retailerId: 'MBTAR000010101',
    userName: 'Retailer',
    role: 'retailer',
    isAuthenticated: false
  };
}

/**
 * POST /api/support-tickets
 * Create and submit a new Support Ticket
 */
router.post('/', (req, res) => {
  upload.array('attachments', 5)(req, res, async (uploadErr) => {
    if (uploadErr) {
      if (uploadErr.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'File size exceeds 5 MB limit. Please upload files smaller than 5 MB.'
        });
      }
      return res.status(400).json({
        success: false,
        message: uploadErr.message || 'Error uploading attachments.'
      });
    }

    try {
      const caller = resolveCaller(req);
      const {
        category,
        issueType,
        transactionId,
        subject,
        description,
        priority,
        confirmed
      } = req.body;

      // Validate required fields
      if (!category || !category.trim()) {
        return res.status(400).json({ success: false, message: 'Issue Category is required.' });
      }
      if (!issueType || !issueType.trim()) {
        return res.status(400).json({ success: false, message: 'Issue Type is required.' });
      }
      if (!subject || !subject.trim()) {
        return res.status(400).json({ success: false, message: 'Subject is required.' });
      }
      if (!description || !description.trim()) {
        return res.status(400).json({ success: false, message: 'Issue Description is required.' });
      }
      if (description.trim().length > 1000) {
        return res.status(400).json({
          success: false,
          message: `Description exceeds 1000 characters (current length: ${description.trim().length}).`
        });
      }

      // Priority validation
      const validPriorities = ['Normal', 'High', 'Urgent'];
      const selectedPriority = validPriorities.includes(priority) ? priority : 'Normal';

      // Confirmation checkbox validation
      const isConfirmed = confirmed === true || confirmed === 'true' || confirmed === '1';
      if (!isConfirmed) {
        return res.status(400).json({
          success: false,
          message: 'You must confirm that the details provided are correct.'
        });
      }

      // Generate unique atomic Ticket ID
      const ticketId = await getNextTicketId();

      // Process uploaded files
      const attachments = (req.files || []).map(file => ({
        originalName: file.originalname,
        fileName: file.filename,
        filePath: file.path,
        fileUrl: `/uploads/support_tickets/${file.filename}`,
        fileSize: file.size,
        mimeType: file.mimetype,
        uploadedAt: new Date()
      }));

      // Look up user details if available for rich context
      let userPhone = '';
      let displayUserName = caller.userName;
      try {
        const u = await User.findOne({ userId: caller.retailerId }).select('name shopName mobile email');
        if (u) {
          if (u.mobile) userPhone = u.mobile;
          if (u.name && displayUserName === caller.userId) displayUserName = u.name;
        }
      } catch (err) {
        // Continue with caller details
      }

      // Create new ticket
      const ticket = new SupportTicket({
        ticketId,
        userId: caller.userId,
        retailerId: caller.retailerId,
        userName: displayUserName,
        userPhone,
        userRole: caller.role,
        category: category.trim(),
        issueType: issueType.trim(),
        transactionId: transactionId ? transactionId.trim() : '',
        subject: subject.trim(),
        description: description.trim(),
        priority: selectedPriority,
        status: 'Open',
        attachments,
        confirmed: true,
        activityHistory: [{
          action: 'Ticket Created',
          performedBy: displayUserName,
          performedByRole: caller.role,
          remarks: 'Support ticket submitted by user.',
          timestamp: new Date()
        }],
        submittedAt: new Date()
      });

      await ticket.save();

      // Clean up any saved draft for this user
      try {
        await SupportTicket.deleteMany({
          userId: caller.userId,
          isDraft: true
        });
      } catch (e) {
        // Ignore draft cleanup errors
      }

      return res.status(201).json({
        success: true,
        message: 'Support ticket submitted successfully.',
        ticket: {
          ticketId: ticket.ticketId,
          status: ticket.status,
          category: ticket.category,
          issueType: ticket.issueType,
          subject: ticket.subject,
          priority: ticket.priority,
          submittedAt: ticket.submittedAt,
          attachmentsCount: ticket.attachments.length
        }
      });
    } catch (err) {
      console.error('Error creating support ticket:', err);
      return res.status(500).json({
        success: false,
        message: 'Failed to create support ticket. Please try again.'
      });
    }
  });
});

/**
 * GET /api/support-tickets/my-tickets
 * List tickets belonging to the authenticated user/retailer
 */
router.get('/my-tickets', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    const { search, status, priority, category, sort = 'desc' } = req.query;

    // Strict ownership scope
    const filter = {
      $or: [
        { userId: caller.userId },
        { retailerId: caller.retailerId }
      ],
      isDraft: { $ne: true }
    };

    if (status && status !== 'All') {
      filter.status = status;
    }
    if (priority && priority !== 'All') {
      filter.priority = priority;
    }
    if (category && category !== 'All') {
      filter.category = category;
    }
    if (search && search.trim()) {
      const q = search.trim();
      filter.$and = [
        {
          $or: [
            { ticketId: { $regex: q, $options: 'i' } },
            { subject: { $regex: q, $options: 'i' } },
            { transactionId: { $regex: q, $options: 'i' } }
          ]
        }
      ];
    }

    const sortOrder = sort === 'asc' ? 1 : -1;
    const tickets = await SupportTicket.find(filter)
      .sort({ createdAt: sortOrder })
      .lean();

    return res.json({
      success: true,
      count: tickets.length,
      tickets
    });
  } catch (err) {
    console.error('Error fetching my-tickets:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to load support tickets.'
    });
  }
});

/**
 * GET /api/support-tickets/my-tickets/:ticketId
 * Fetch full details for a single ticket with ownership verification
 */
router.get('/my-tickets/:ticketId', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    const { ticketId } = req.params;

    const ticket = await SupportTicket.findOne({ ticketId }).lean();
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Support ticket not found.' });
    }

    // Strict ownership verification:
    // User must match ticket userId or retailerId
    const isOwner = ticket.userId === caller.userId ||
      ticket.retailerId === caller.retailerId ||
      caller.userId.startsWith(ticket.retailerId) ||
      ticket.userId.startsWith(caller.retailerId);

    if (!isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You do not have permission to view this ticket.'
      });
    }

    return res.json({
      success: true,
      ticket
    });
  } catch (err) {
    console.error('Error fetching single ticket:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch ticket details.'
    });
  }
});

/**
 * POST /api/support-tickets/my-tickets/:ticketId/reply
 * Add user reply to an existing ticket
 */
router.post('/my-tickets/:ticketId/reply', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    const { ticketId } = req.params;
    const { message } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Reply message cannot be empty.' });
    }

    const ticket = await SupportTicket.findOne({ ticketId });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    // Ownership check
    const isOwner = ticket.userId === caller.userId || ticket.retailerId === caller.retailerId;
    if (!isOwner) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    ticket.activityHistory.push({
      action: 'User Response',
      performedBy: caller.userName,
      performedByRole: caller.role,
      remarks: message.trim(),
      timestamp: new Date()
    });

    // If ticket was waiting for user, transition back to Open / In Progress
    if (ticket.status === 'Waiting for User') {
      ticket.status = 'In Progress';
    }

    await ticket.save();

    return res.json({
      success: true,
      message: 'Reply added successfully.',
      ticket
    });
  } catch (err) {
    console.error('Error adding reply to ticket:', err);
    return res.status(500).json({ success: false, message: 'Failed to add reply.' });
  }
});

/**
 * Draft Endpoints
 */
router.post('/draft', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    const {
      category,
      issueType,
      transactionId,
      subject,
      description,
      priority
    } = req.body;

    let draft = await SupportTicket.findOne({
      userId: caller.userId,
      isDraft: true
    });

    if (!draft) {
      const draftId = `DRAFT-${Date.now()}`;
      draft = new SupportTicket({
        ticketId: draftId,
        userId: caller.userId,
        retailerId: caller.retailerId,
        userName: caller.userName,
        category: category || '',
        issueType: issueType || '',
        transactionId: transactionId || '',
        subject: subject || '',
        description: description || '',
        priority: priority || 'Normal',
        isDraft: true,
        status: 'Open'
      });
    } else {
      draft.category = category || draft.category;
      draft.issueType = issueType || draft.issueType;
      draft.transactionId = transactionId !== undefined ? transactionId : draft.transactionId;
      draft.subject = subject || draft.subject;
      draft.description = description || draft.description;
      draft.priority = priority || draft.priority;
    }

    await draft.save();

    return res.json({
      success: true,
      message: 'Draft saved successfully.',
      draft
    });
  } catch (err) {
    console.error('Error saving draft:', err);
    return res.status(500).json({ success: false, message: 'Failed to save draft.' });
  }
});

router.get('/draft', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    const draft = await SupportTicket.findOne({
      userId: caller.userId,
      isDraft: true
    }).lean();

    return res.json({
      success: true,
      draft: draft || null
    });
  } catch (err) {
    console.error('Error fetching draft:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch draft.' });
  }
});

router.delete('/draft', async (req, res) => {
  try {
    const caller = resolveCaller(req);
    await SupportTicket.deleteMany({
      userId: caller.userId,
      isDraft: true
    });
    return res.json({ success: true, message: 'Draft cleared.' });
  } catch (err) {
    console.error('Error deleting draft:', err);
    return res.status(500).json({ success: false, message: 'Failed to clear draft.' });
  }
});

/**
 * ADMIN & SUPPORT MANAGEMENT ENDPOINTS
 */

/**
 * GET /api/support-tickets/admin/all
 * List all support tickets with filtering, search, and pagination
 */
router.get('/admin/all', async (req, res) => {
  try {
    const { search, status, priority, category, page = 1, limit = 50 } = req.query;
    const filter = { isDraft: { $ne: true } };

    if (status && status !== 'All') {
      filter.status = status;
    }
    if (priority && priority !== 'All') {
      filter.priority = priority;
    }
    if (category && category !== 'All') {
      filter.category = category;
    }
    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { ticketId: { $regex: q, $options: 'i' } },
        { subject: { $regex: q, $options: 'i' } },
        { retailerId: { $regex: q, $options: 'i' } },
        { userName: { $regex: q, $options: 'i' } },
        { transactionId: { $regex: q, $options: 'i' } }
      ];
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 50;
    const skip = (pageNum - 1) * limitNum;

    const [total, tickets] = await Promise.all([
      SupportTicket.countDocuments(filter),
      SupportTicket.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean()
    ]);

    // Statistics counts
    const [openCount, inProgressCount, waitingCount, resolvedCount, closedCount] = await Promise.all([
      SupportTicket.countDocuments({ status: 'Open', isDraft: { $ne: true } }),
      SupportTicket.countDocuments({ status: 'In Progress', isDraft: { $ne: true } }),
      SupportTicket.countDocuments({ status: 'Waiting for User', isDraft: { $ne: true } }),
      SupportTicket.countDocuments({ status: 'Resolved', isDraft: { $ne: true } }),
      SupportTicket.countDocuments({ status: 'Closed', isDraft: { $ne: true } })
    ]);

    return res.json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      stats: {
        total,
        open: openCount,
        inProgress: inProgressCount,
        waitingForUser: waitingCount,
        resolved: resolvedCount,
        closed: closedCount
      },
      tickets
    });
  } catch (err) {
    console.error('Error fetching admin tickets:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch tickets.' });
  }
});

/**
 * GET /api/support-tickets/admin/:ticketId
 * Fetch full ticket details for admin
 */
router.get('/admin/:ticketId', async (req, res) => {
  try {
    const { ticketId } = req.params;
    const ticket = await SupportTicket.findOne({ ticketId }).lean();
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }
    return res.json({ success: true, ticket });
  } catch (err) {
    console.error('Error fetching admin ticket details:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch ticket.' });
  }
});

/**
 * PATCH /api/support-tickets/admin/:ticketId/status
 * Update ticket status, add support response, or add resolution details
 */
router.patch('/admin/:ticketId/status', async (req, res) => {
  try {
    const { ticketId } = req.params;
    const {
      status,
      supportResponse,
      resolutionNotes,
      adminName = 'Support Admin'
    } = req.body;

    const ticket = await SupportTicket.findOne({ ticketId });
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    const previousStatus = ticket.status;
    const validStatuses = ['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed'];

    if (status && validStatuses.includes(status)) {
      ticket.status = status;
      ticket.activityHistory.push({
        action: `Status Changed to ${status}`,
        performedBy: adminName,
        performedByRole: 'admin',
        remarks: `Status updated from ${previousStatus} to ${status}.`,
        timestamp: new Date()
      });
    }

    if (supportResponse && supportResponse.trim()) {
      ticket.supportResponses.push({
        responseBy: adminName,
        responseByRole: 'support',
        message: supportResponse.trim(),
        createdAt: new Date()
      });

      ticket.activityHistory.push({
        action: 'Support Response Added',
        performedBy: adminName,
        performedByRole: 'admin',
        remarks: supportResponse.trim(),
        timestamp: new Date()
      });
    }

    if (resolutionNotes && resolutionNotes.trim()) {
      ticket.resolutionDetails = {
        resolvedAt: new Date(),
        resolvedBy: adminName,
        notes: resolutionNotes.trim()
      };
      if (status === 'Resolved' || !status) {
        ticket.status = 'Resolved';
      }
      ticket.activityHistory.push({
        action: 'Ticket Resolved',
        performedBy: adminName,
        performedByRole: 'admin',
        remarks: resolutionNotes.trim(),
        timestamp: new Date()
      });
    }

    await ticket.save();

    return res.json({
      success: true,
      message: 'Support ticket updated successfully.',
      ticket
    });
  } catch (err) {
    console.error('Error updating admin ticket status:', err);
    return res.status(500).json({ success: false, message: 'Failed to update ticket.' });
  }
});

// Export constants & validators for testing and reuse
const SUPPORT_CATEGORIES = [
  'Wallet / Payment',
  'Recharge / BBPS',
  'AEPS / DMT',
  'Travel Booking',
  'PAN / Government Services',
  'KYC / Profile',
  'Login / Account',
  'Technical / Website',
  'Other (General Issue)'
];

const CATEGORY_ISSUE_TYPES = {
  'Wallet / Payment': [
    'Payment Debited but Wallet Not Credited',
    'Wallet Balance Deduction Issue',
    'UPI / QR Payment Failed',
    'Payout / Withdrawal Failed',
    'Commission Not Received',
    'Incorrect Deduction in Ledger',
    'Other Payment Issue'
  ],
  'Recharge / BBPS': [
    'Mobile Recharge Pending / Failed',
    'Amount Deducted but Recharge Failed',
    'Electricity Bill Payment Pending',
    'DTH Recharge Issue',
    'Water / Gas Bill Payment Failure',
    'Fastag Recharge Issue',
    'Other BBPS Issue'
  ],
  'AEPS / DMT': [
    'AEPS Cash Withdrawal Failed',
    'DMT Money Transfer Failed',
    'Account Debited but Cash Not Dispensed',
    'Biometric Authentication Failure',
    'AEPS Transaction Timed Out',
    'Bank Server Unavailable',
    'Other AEPS / DMT Issue'
  ],
  'Travel Booking': [
    'Bus Ticket Booking Failed',
    'Flight Booking Cancellation / Refund',
    'Train Ticket Confirmation Pending',
    'Payment Deducted but Ticket Not Issued',
    'Travel Ticket Cancellation Issue',
    'Other Travel Booking Issue'
  ],
  'PAN / Government Services': [
    'New PAN Application Pending Acknowledgement',
    'PAN Correction Application Delayed',
    'Document Verification Error',
    'NSDL / UTI Portal Response Failed',
    'Status API Verification Mismatch',
    'e-KYC Verification Rejected',
    'Other Government Services Issue'
  ],
  'KYC / Profile': [
    'Aadhaar / PAN KYC Approval Pending',
    'Profile Information Update Request',
    'Bank Account Verification Pending',
    'Business Address / Shop Details Update',
    'Certificate / ID Card Download Error',
    'Other KYC / Profile Issue'
  ],
  'Login / Account': [
    'Unable to Login / Password Reset',
    'OTP Not Received on Mobile / Email',
    'Retailer Account Inactive / Blocked',
    'Employee Sub-Account Access Issue',
    'Device Verification / Session Expired',
    'Other Login Issue'
  ],
  'Technical / Website': [
    'Page Not Loading / Blank White Screen',
    'Server Error 500 / API Timeout',
    'Slow Website Response',
    'Button Not Clicking / Form Submission Error',
    'PDF / Photo Reducer File Processing Issue',
    'Other Technical Issue'
  ],
  'Other (General Issue)': [
    'New Feature / Service Suggestion',
    'Pricing & Commercial Query',
    'Training / Support Query',
    'General Feedback',
    'Other General Issue'
  ]
};

function validateTicketInput({ category, issueType, subject, description, priority, confirmed }) {
  if (!category || !category.trim()) return 'Issue Category is required.';
  if (!issueType || !issueType.trim()) return 'Issue Type is required.';
  if (!subject || !subject.trim()) return 'Subject is required.';
  if (!description || !description.trim()) return 'Describe Your Issue is required.';
  if (description.trim().length > 1000) return 'Description cannot exceed 1000 characters.';
  const isConfirmed = confirmed === true || confirmed === 'true' || confirmed === '1';
  if (!isConfirmed) return 'You must confirm that the details provided are correct.';
  return null;
}

module.exports = router;
module.exports.SUPPORT_CATEGORIES = SUPPORT_CATEGORIES;
module.exports.CATEGORY_ISSUE_TYPES = CATEGORY_ISSUE_TYPES;
module.exports.validateTicketInput = validateTicketInput;
module.exports.ALLOWED_EXTENSIONS = ALLOWED_EXTENSIONS;
module.exports.MAX_FILE_SIZE = MAX_FILE_SIZE;
