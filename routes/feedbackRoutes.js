const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const User = require('../models/User');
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
    const retailer = await User.findOne({ userId, role: 'retailer', status: 'Approved' }).select('userId role name shopName mobile');
    if (!retailer) {
      return res.status(403).json({ success: false, message: 'An approved retailer account is required.' });
    }
    req.retailer = retailer;
    next();
  } catch (err) {
    next(err);
  }
};
const FeedbackSubmission = require('../models/FeedbackSubmission');
const FeedbackLink = require('../models/FeedbackLink');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'feedback');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, unique);
  }
});

const ALLOWED_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIMES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, JPEG, PNG, and PDF files are allowed (max 5 MB).'));
    }
  }
});

const handleUpload = (req, res, next) => {
  upload.single('attachment')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message || 'Invalid attachment.' });
    }
    next();
  });
};

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const generateSubmissionId = () =>
  `FB-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

// Simple in-memory spam protection for public submissions (max 5 per IP per 10 mins)
const publicRateMap = new Map();
const checkPublicRateLimit = (ip) => {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const entries = (publicRateMap.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (entries.length >= 5) return false;
  entries.push(now);
  publicRateMap.set(ip, entries);
  return true;
};

// 1. Retailer: Submit direct Idea or Feedback
router.post('/submit', resolveRetailer, handleUpload, async (req, res) => {
  try {
    const { category, subject, details } = req.body;
    if (!category || !subject || !details) {
      return res.status(400).json({ message: 'Type, subject, and details are required.' });
    }
    if (details.trim().length > 500) {
      return res.status(400).json({ message: 'Details must not exceed 500 characters.' });
    }

    const submission = await FeedbackSubmission.create({
      submissionId: generateSubmissionId(),
      retailerId: req.retailer._id,
      retailerName: req.retailer.name || req.retailer.shopName || '',
      retailerMobile: req.retailer.mobile || '',
      category,
      subject: subject.trim(),
      details: details.trim(),
      attachmentPath: req.file ? `/api/feedback/attachment/${req.file.filename}` : '',
      attachmentName: req.file ? req.file.originalname : '',
      source: 'direct'
    });

    res.status(201).json({ success: true, submission });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to submit feedback.' });
  }
});

// 2. Retailer: My Submissions (only own submissions, direct + shared_link)
router.get('/my-submissions', resolveRetailer, async (req, res) => {
  try {
    const list = await FeedbackSubmission.find({ retailerId: req.retailer._id }).sort({ createdAt: -1 });
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to load submissions.' });
  }
});

// 3. Retailer: Generate a new Feedback Link
router.post('/links', resolveRetailer, async (req, res) => {
  try {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(rawToken);
    const linkId = `LNK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    const expiresAt = req.body?.expiresInDays
      ? new Date(Date.now() + Number(req.body.expiresInDays) * 86400000)
      : null;

    const link = await FeedbackLink.create({
      linkId,
      tokenHash,
      retailerId: req.retailer._id,
      isActive: true,
      expiresAt
    });

    res.status(201).json({
      success: true,
      rawToken,
      link: {
        linkId: link.linkId,
        isActive: link.isActive,
        expiresAt: link.expiresAt,
        submissionCount: link.submissionCount,
        createdAt: link.createdAt
      }
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to generate feedback link.' });
  }
});

// 4. Retailer: List own Feedback Links
router.get('/links', resolveRetailer, async (req, res) => {
  try {
    const links = await FeedbackLink.find({ retailerId: req.retailer._id })
      .select('-tokenHash -retailerId')
      .sort({ createdAt: -1 });
    res.json(links);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to load feedback links.' });
  }
});

// 5. Retailer: Enable/Disable own Feedback Link
router.patch('/links/:linkId/toggle', resolveRetailer, async (req, res) => {
  try {
    const link = await FeedbackLink.findOne({ linkId: req.params.linkId, retailerId: req.retailer._id });
    if (!link) return res.status(404).json({ message: 'Feedback link not found.' });
    link.isActive = !link.isActive;
    await link.save();
    res.json({ success: true, isActive: link.isActive, linkId: link.linkId });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to update feedback link.' });
  }
});

// 6. Public: Validate Feedback Link (no login required, never exposes retailerId)
router.get('/public/:token', async (req, res) => {
  try {
    const link = await FeedbackLink.findOne({ tokenHash: hashToken(req.params.token) });
    if (!link || !link.isActive) {
      return res.status(404).json({ valid: false, message: 'This feedback link is invalid or has been disabled.' });
    }
    if (link.expiresAt && new Date(link.expiresAt) < new Date()) {
      return res.status(410).json({ valid: false, message: 'This feedback link has expired.' });
    }
    res.json({ valid: true, linkId: link.linkId });
  } catch (err) {
    res.status(500).json({ valid: false, message: 'Unable to verify feedback link.' });
  }
});

// 7. Public: Submit Feedback via Shared Link (no login required)
router.post('/public/:token/submit', handleUpload, async (req, res) => {
  try {
    const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';
    if (!checkPublicRateLimit(clientIp)) {
      return res.status(429).json({ message: 'Too many submissions. Please try again later.' });
    }

    const link = await FeedbackLink.findOne({ tokenHash: hashToken(req.params.token) });
    if (!link || !link.isActive) {
      return res.status(404).json({ message: 'This feedback link is invalid or has been disabled.' });
    }
    if (link.expiresAt && new Date(link.expiresAt) < new Date()) {
      return res.status(410).json({ message: 'This feedback link has expired.' });
    }

    const { category, subject, details, visitorName, visitorContact } = req.body;
    if (!category || !subject || !details) {
      return res.status(400).json({ message: 'Category, subject, and details are required.' });
    }
    if (details.trim().length > 500) {
      return res.status(400).json({ message: 'Details must not exceed 500 characters.' });
    }

    const submission = await FeedbackSubmission.create({
      submissionId: generateSubmissionId(),
      retailerId: link.retailerId,
      category,
      subject: subject.trim(),
      details: details.trim(),
      attachmentPath: req.file ? `/api/feedback/attachment/${req.file.filename}` : '',
      attachmentName: req.file ? req.file.originalname : '',
      source: 'shared_link',
      linkId: link.linkId,
      visitorName: (visitorName || '').trim(),
      visitorContact: (visitorContact || '').trim()
    });

    link.submissionCount = (link.submissionCount || 0) + 1;
    await link.save();

    res.status(201).json({ success: true, submissionId: submission.submissionId });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to submit feedback.' });
  }
});

// 8. Admin: List all submissions
router.get('/admin/all', async (_req, res) => {
  try {
    const list = await FeedbackSubmission.find().sort({ createdAt: -1 });
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to fetch feedback submissions.' });
  }
});

// 9. Admin: Update status and/or publish response
router.put('/admin/:id', async (req, res) => {
  try {
    const { status, adminResponse } = req.body;
    const update = {};
    if (status) update.status = status;
    if (adminResponse !== undefined) {
      update.adminResponse = adminResponse;
      update.respondedAt = new Date();
    }

    const updated = await FeedbackSubmission.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!updated) return res.status(404).json({ message: 'Submission not found.' });
    res.json({ success: true, submission: updated });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to update submission.' });
  }
});

// 10. Serve uploaded attachment safely
router.get('/attachment/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ message: 'Attachment not found.' });
  }
  res.sendFile(filePath);
});

module.exports = router;
