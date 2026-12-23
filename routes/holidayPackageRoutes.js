const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const HolidayPackage = require('../models/HolidayPackage');
const HolidayEnquiry = require('../models/HolidayEnquiry');
const User = require('../models/User');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { verifySessionToken } = require('../utils/sessionToken');

const uploadDir = path.join(__dirname, '..', 'uploads', 'holiday-packages');

const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.jfif', '.gif', '.bmp', '.tiff', '.heic'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isImageMime = file.mimetype && file.mimetype.startsWith('image/') && !file.mimetype.includes('svg');
    if (!allowedExtensions.includes(ext) && !isImageMime) {
      return cb(new Error('Only safe image files (JPG, PNG, WEBP, AVIF, JFIF, GIF, etc.) are allowed.'));
    }
    cb(null, true);
  },
});

let publicR2Client = null;
const getPublicR2Client = () => {
  if (!publicR2Client) {
    publicR2Client = new S3Client({
      region: 'auto',
      endpoint: process.env.R2_PUBLIC_ENDPOINT.trim(),
      credentials: {
        accessKeyId: process.env.R2_PUBLIC_ACCESS_KEY_ID.trim(),
        secretAccessKey: process.env.R2_PUBLIC_SECRET_ACCESS_KEY.trim(),
      },
    });
  }
  return publicR2Client;
};

const extractHolidayR2Key = (url) => {
  if (!url || typeof url !== 'string') return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  if (parsed.hostname !== 'assets.mbtravels.in') return '';
  const key = parsed.pathname.replace(/^\/+/, '');
  if (!key.startsWith('mbta/holiday-packages/')) return '';
  return key;
};

const uploadHolidayImageToPublicR2 = async (file) => {
  const safeName = path.basename(file.originalname || 'package').replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `mbta/holiday-packages/${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`;
  const bucket = process.env.R2_PUBLIC_BUCKET_NAME.trim();
  const baseUrl = process.env.R2_PUBLIC_BASE_URL.trim().replace(/\/+$/, '');
  await getPublicR2Client().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: file.buffer,
    ContentType: file.mimetype || 'application/octet-stream',
  }));
  return `${baseUrl}/${key}`;
};

const deleteHolidayR2Urls = async (urls, { checkReferences = true } = {}) => {
  const uniqueUrls = Array.from(new Set((urls || []).filter((u) => typeof u === 'string' && u.trim())));
  for (const url of uniqueUrls) {
    const key = extractHolidayR2Key(url);
    if (!key) continue;
    try {
      if (checkReferences) {
        const stillReferenced = await HolidayPackage.exists({
          $or: [{ coverImage: url }, { galleryImages: url }],
        });
        if (stillReferenced) continue;
      }
      await getPublicR2Client().send(new DeleteObjectCommand({
        Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
        Key: key,
      }));
    } catch (error) {
      console.error('Error removing holiday package R2 object:', error.message);
    }
  }
};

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
  } catch {
    return res.status(401).json({ success: false, message: 'Authentication failed.' });
  }
};

const generateRequestId = () => {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `HLP${y}${m}${d}${rand}`;
};

const parseJsonArray = (val) => {
  if (Array.isArray(val)) return val;
  if (!val || typeof val !== 'string') return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return val
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
};

// Retailer: List active packages
router.get('/packages', async (req, res) => {
  try {
    const { category, search } = req.query;
    const filter = { isActive: true };
    if (category && category !== 'All') {
      filter.category = category;
    }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [{ title: regex }, { destination: regex }, { description: regex }];
    }
    const packages = await HolidayPackage.find(filter).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: packages });
  } catch (err) {
    console.error('List holiday packages error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load holiday packages.' });
  }
});

// Retailer: Get single active package
router.get('/packages/:id', async (req, res) => {
  try {
    const pkg = await HolidayPackage.findOne({ _id: req.params.id, isActive: true }).lean();
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found.' });
    }
    return res.json({ success: true, data: pkg });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load package details.' });
  }
});

// Retailer: Submit Show Interest enquiry (NO payment, NO booking)
router.post('/enquiries', authenticateRetailer, async (req, res) => {
  try {
    const { packageId, fullName, mobileNumber, members, preferredMonth, requirements } = req.body;
    if (!packageId || !fullName || !mobileNumber || !members || !preferredMonth) {
      return res.status(400).json({ success: false, message: 'Please fill all required enquiry fields.' });
    }

    const pkg = await HolidayPackage.findOne({ _id: packageId, isActive: true }).lean();
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Selected package is not available.' });
    }

    const memberCount = Number(members);
    if (!Number.isFinite(memberCount) || memberCount < 1) {
      return res.status(400).json({ success: false, message: 'Number of members must be at least 1.' });
    }

    let requestId = generateRequestId();
    while (await HolidayEnquiry.exists({ requestId })) {
      requestId = generateRequestId();
    }

    const enquiry = await HolidayEnquiry.create({
      requestId,
      packageId: pkg._id,
      packageName: pkg.title,
      retailerId: req.retailer._id,
      userId: req.retailer.userId,
      retailerName: req.retailer.name || req.retailer.shopName || req.retailer.userId,
      retailerMobile: req.retailer.mobile || '',
      fullName: String(fullName).trim(),
      mobileNumber: String(mobileNumber).trim(),
      members: memberCount,
      preferredMonth: String(preferredMonth).trim(),
      requirements: requirements ? String(requirements).trim() : '',
      status: 'New',
      latestRemarks: 'Enquiry submitted by retailer.',
      updates: [
        {
          previousStatus: '',
          newStatus: 'New',
          remarks: 'Enquiry submitted by retailer.',
          updatedBy: req.retailer.userId,
        },
      ],
    });

    return res.status(201).json({
      success: true,
      message: `Enquiry submitted successfully! Request ID: ${enquiry.requestId}`,
      data: enquiry,
    });
  } catch (err) {
    console.error('Submit holiday enquiry error:', err);
    return res.status(500).json({ success: false, message: 'Failed to submit enquiry.' });
  }
});

// Retailer: My Holiday Enquiries (own enquiries only)
router.get('/my-enquiries', authenticateRetailer, async (req, res) => {
  try {
    const enquiries = await HolidayEnquiry.find({ userId: req.retailer.userId })
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, data: enquiries });
  } catch (err) {
    console.error('Get my holiday enquiries error:', err);
    return res.status(500).json({ success: false, message: 'Failed to load your enquiries.' });
  }
});

// Admin: List all packages
router.get('/admin/packages', async (_req, res) => {
  try {
    const packages = await HolidayPackage.find().sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: packages });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load packages.' });
  }
});

const uploadFields = upload.fields([
  { name: 'coverImage', maxCount: 1 },
  { name: 'galleryImages', maxCount: 12 },
]);

// Admin: Create package
router.post('/admin/packages', (req, res) => {
  uploadFields(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Image upload failed.' });
    }
    const newlyUploadedUrls = [];
    try {
      const {
        title,
        category,
        destination,
        duration,
        description,
        itinerary,
        inclusions,
        exclusions,
        terms,
        price,
        priceOnRequest,
        availability,
        isActive,
      } = req.body;

      if (!title || !category || !destination || !duration) {
        return res.status(400).json({ success: false, message: 'Title, category, destination, and duration are required.' });
      }

      const coverFile = req.files?.coverImage?.[0];
      const galleryFiles = req.files?.galleryImages || [];

      let coverImageUrl = '';
      if (coverFile) {
        coverImageUrl = await uploadHolidayImageToPublicR2(coverFile);
        newlyUploadedUrls.push(coverImageUrl);
      }

      const galleryUrls = [];
      for (const gf of galleryFiles) {
        const gUrl = await uploadHolidayImageToPublicR2(gf);
        newlyUploadedUrls.push(gUrl);
        galleryUrls.push(gUrl);
      }

      const pkg = await HolidayPackage.create({
        title: String(title).trim(),
        category,
        destination: String(destination).trim(),
        duration: String(duration).trim(),
        description: description ? String(description).trim() : '',
        itinerary: parseJsonArray(itinerary),
        inclusions: parseJsonArray(inclusions),
        exclusions: parseJsonArray(exclusions),
        terms: terms ? String(terms).trim() : '',
        price: Number(price || 0),
        priceOnRequest: priceOnRequest === 'true' || priceOnRequest === true,
        availability: availability ? String(availability).trim() : 'Available',
        coverImage: coverImageUrl,
        galleryImages: galleryUrls,
        isActive: isActive !== 'false' && isActive !== false,
      });

      return res.status(201).json({ success: true, message: 'Holiday package created.', data: pkg });
    } catch (error) {
      await deleteHolidayR2Urls(newlyUploadedUrls, { checkReferences: false });
      console.error('Create holiday package error:', error);
      return res.status(500).json({ success: false, message: 'Failed to create package.' });
    }
  });
});

// Admin: Update package
router.put('/admin/packages/:id', (req, res) => {
  uploadFields(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Image upload failed.' });
    }
    const newlyUploadedUrls = [];
    try {
      const pkg = await HolidayPackage.findById(req.params.id);
      if (!pkg) {
        return res.status(404).json({ success: false, message: 'Package not found.' });
      }

      const previousUrls = [pkg.coverImage, ...(pkg.galleryImages || [])].filter(Boolean);

      const {
        title,
        category,
        destination,
        duration,
        description,
        itinerary,
        inclusions,
        exclusions,
        terms,
        price,
        priceOnRequest,
        availability,
        isActive,
        existingCoverImage,
        existingGalleryImages,
      } = req.body;

      if (title) pkg.title = String(title).trim();
      if (category) pkg.category = category;
      if (destination) pkg.destination = String(destination).trim();
      if (duration) pkg.duration = String(duration).trim();
      if (typeof description === 'string') pkg.description = description.trim();
      if (itinerary !== undefined) pkg.itinerary = parseJsonArray(itinerary);
      if (inclusions !== undefined) pkg.inclusions = parseJsonArray(inclusions);
      if (exclusions !== undefined) pkg.exclusions = parseJsonArray(exclusions);
      if (typeof terms === 'string') pkg.terms = terms.trim();
      if (price !== undefined) pkg.price = Number(price || 0);
      if (priceOnRequest !== undefined) pkg.priceOnRequest = priceOnRequest === 'true' || priceOnRequest === true;
      if (typeof availability === 'string') pkg.availability = availability.trim();
      if (isActive !== undefined) pkg.isActive = isActive === 'true' || isActive === true;

      const coverFile = req.files?.coverImage?.[0];
      if (coverFile) {
        const newCoverUrl = await uploadHolidayImageToPublicR2(coverFile);
        newlyUploadedUrls.push(newCoverUrl);
        pkg.coverImage = newCoverUrl;
      } else if (existingCoverImage !== undefined) {
        pkg.coverImage = existingCoverImage;
      }

      const keptGallery = existingGalleryImages !== undefined ? parseJsonArray(existingGalleryImages) : pkg.galleryImages;
      const newGalleryFiles = req.files?.galleryImages || [];
      const newGalleryUrls = [];
      for (const gf of newGalleryFiles) {
        const gUrl = await uploadHolidayImageToPublicR2(gf);
        newlyUploadedUrls.push(gUrl);
        newGalleryUrls.push(gUrl);
      }
      pkg.galleryImages = [
        ...keptGallery,
        ...newGalleryUrls,
      ];

      await pkg.save();

      const currentUrlSet = new Set([pkg.coverImage, ...(pkg.galleryImages || [])].filter(Boolean));
      const removedUrls = previousUrls.filter((u) => !currentUrlSet.has(u));
      if (removedUrls.length > 0) {
        await deleteHolidayR2Urls(removedUrls, { checkReferences: true });
      }

      return res.json({ success: true, message: 'Holiday package updated.', data: pkg });
    } catch (error) {
      await deleteHolidayR2Urls(newlyUploadedUrls, { checkReferences: false });
      console.error('Update holiday package error:', error);
      return res.status(500).json({ success: false, message: 'Failed to update package.' });
    }
  });
});

// Admin: Toggle active status
router.patch('/admin/packages/:id/toggle', async (req, res) => {
  try {
    const pkg = await HolidayPackage.findById(req.params.id);
    if (!pkg) return res.status(404).json({ success: false, message: 'Package not found.' });
    pkg.isActive = !pkg.isActive;
    await pkg.save();
    return res.json({ success: true, data: pkg });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to toggle package status.' });
  }
});

// Admin: Delete package
router.delete('/admin/packages/:id', async (req, res) => {
  try {
    const pkg = await HolidayPackage.findByIdAndDelete(req.params.id);
    if (!pkg) return res.status(404).json({ success: false, message: 'Package not found.' });
    await deleteHolidayR2Urls([pkg.coverImage, ...(pkg.galleryImages || [])], { checkReferences: true });
    return res.json({ success: true, message: 'Package removed.' });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to remove package.' });
  }
});

// Admin: List all enquiries
router.get('/admin/enquiries', async (req, res) => {
  try {
    const { status, search } = req.query;
    const filter = {};
    if (status && status !== 'All') filter.status = status;
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { requestId: regex },
        { retailerName: regex },
        { userId: regex },
        { fullName: regex },
        { mobileNumber: regex },
        { packageName: regex },
      ];
    }
    const enquiries = await HolidayEnquiry.find(filter).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: enquiries });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load enquiries.' });
  }
});

// Admin: Update enquiry status & remarks
router.put('/admin/enquiries/:id/status', async (req, res) => {
  try {
    const { status, remarks } = req.body;
    const allowed = ['New', 'In Review', 'Contacted', 'Approved', 'Rejected', 'Confirmed'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid enquiry status.' });
    }

    const enquiry = await HolidayEnquiry.findById(req.params.id);
    if (!enquiry) return res.status(404).json({ success: false, message: 'Enquiry not found.' });

    const previousStatus = enquiry.status;
    enquiry.status = status;
    enquiry.latestRemarks = remarks ? String(remarks).trim() : enquiry.latestRemarks;
    enquiry.updates.push({
      previousStatus,
      newStatus: status,
      remarks: remarks ? String(remarks).trim() : `Status changed to ${status}`,
      updatedBy: 'Admin',
    });

    await enquiry.save();
    return res.json({ success: true, message: `Enquiry updated to ${status}.`, data: enquiry });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to update enquiry.' });
  }
});

// Serve uploaded package images
router.get('/file/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  const filePath = path.join(uploadDir, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, message: 'Image not found.' });
  }
  return res.sendFile(filePath);
});

module.exports = router;
