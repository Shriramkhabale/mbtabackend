const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const SlideBanner = require('../models/SlideBanner');
const BannerCategory = require('../models/BannerCategory');
const BannerDownload = require('../models/BannerDownload');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { verifySessionToken } = require('../utils/sessionToken');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'banners');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/jpg', 'image/png'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG and PNG banner images are allowed.'));
    }
  }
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

const uploadSlideBannerToPublicR2 = async (file) => {
  const safeName = path.basename(file.originalname || 'banner').replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `mbta/slide-banners/${Date.now()}_${safeName}`;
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

const deleteSlideBannerFromPublicR2 = async (url) => {
  if (!url || typeof url !== 'string') return;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.hostname !== 'assets.mbtravels.in') return;
  const key = parsed.pathname.replace(/^\/+/, '');
  if (!key.startsWith('mbta/slide-banners/')) return;
  try {
    await getPublicR2Client().send(new DeleteObjectCommand({
      Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
      Key: key,
    }));
  } catch (error) {
    console.error('Error removing slide banner R2 object:', error.message);
  }
};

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

const DEFAULT_CATEGORIES = ['Festival', 'Travel', 'Umrah / Hajj', 'Services', 'Offers'];
const ensureCategoriesSeeded = async () => {
  const count = await BannerCategory.countDocuments();
  if (count === 0) {
    await BannerCategory.insertMany(DEFAULT_CATEGORIES.map((name) => ({ name, status: 'Active' })));
  }
};

// ==================== RETAILER ENDPOINTS ====================

router.get('/categories', async (_req, res) => {
  try {
    await ensureCategoriesSeeded();
    const cats = await BannerCategory.find({ status: 'Active' }).sort({ name: 1 });
    res.json(cats);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/profile', resolveRetailer, async (req, res) => {
  const u = req.retailer;
  const shopName = u.shopName || u.name || '';
  const shopLogo = u.shopLogo || u.logo || u.profilePhoto || '';
  const shopAddress = u.shopAddress || u.address || u.city || '';
  const mobile = u.mobile || '';
  const missingFields = [];
  if (!shopName) missingFields.push('Shop Name');
  if (!shopAddress) missingFields.push('Shop Address');
  if (!mobile) missingFields.push('Mobile Number');
  res.json({ shopName, shopLogo, shopAddress, mobile, missingFields });
});

router.get('/gallery', resolveRetailer, async (req, res) => {
  try {
    const banners = await SlideBanner.find({
      isActive: true,
      $or: [{ visibility: 'all' }, { visibility: 'selected', allowedRetailers: req.retailer.userId }]
    }).sort({ createdAt: -1 });
    res.json(banners);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/download', resolveRetailer, async (req, res) => {
  try {
    const { bannerId, format, outputSize } = req.body;
    const banner = await SlideBanner.findById(bannerId);
    if (!banner || !banner.isActive) {
      return res.status(404).json({ message: 'Banner not found or inactive.' });
    }

    const price = Number(banner.price) || 0;
    let paymentReference = '';
    let paymentStatus = 'Free';

    if (price > 0) {
      paymentReference = `BNR-PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const updatedUser = await User.findOneAndUpdate(
        { _id: req.retailer._id, walletBalance: { $gte: price } },
        { $inc: { walletBalance: -price } },
        { new: true }
      );
      if (!updatedUser) {
        return res.status(400).json({ message: `Insufficient wallet balance. Required: ₹${price}` });
      }
      await WalletTransaction.create({
        userId: req.retailer.userId,
        transactionType: 'Debit',
        amount: price,
        balanceBefore: updatedUser.walletBalance + price,
        balanceAfter: updatedUser.walletBalance,
        description: `Banner Download: ${banner.title}`,
        referenceNumber: paymentReference,
        status: 'Success'
      });
      paymentStatus = 'Paid';
    }

    const record = await BannerDownload.create({
      bannerId: banner._id,
      bannerTitle: banner.title,
      category: banner.category,
      retailerId: req.retailer._id,
      userId: req.retailer.userId,
      retailerName: req.retailer.shopName || req.retailer.name || req.retailer.userId,
      format: format || 'JPG',
      outputSize: outputSize || '1080 × 1080',
      amountPaid: price,
      paymentStatus,
      paymentReference
    });

    res.status(201).json({ success: true, download: record });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Download verification failed.' });
  }
});

router.get('/my-downloads', resolveRetailer, async (req, res) => {
  try {
    const list = await BannerDownload.find({ retailerId: req.retailer._id })
      .populate('bannerId', 'masterFile')
      .sort({ createdAt: -1 });
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ==================== ADMIN ENDPOINTS ====================

router.get('/admin/categories', async (_req, res) => {
  try {
    await ensureCategoriesSeeded();
    res.json(await BannerCategory.find().sort({ name: 1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/admin/categories', async (req, res) => {
  try {
    const cat = await BannerCategory.create({ name: req.body.name, status: 'Active' });
    res.status(201).json(cat);
  } catch (err) {
    await cleanupCloudinaryUpload(req.file);
    res.status(400).json({ message: err.message });
  }
});

router.delete('/admin/categories/:id', async (req, res) => {
  try {
    await BannerCategory.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/admin/banners', async (_req, res) => {
  try {
    res.json(await SlideBanner.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/admin/banners', upload.single('masterBanner'), async (req, res) => {
  let uploadedR2Url = '';
  try {
    if (!req.file) return res.status(400).json({ message: 'Master banner image (JPG/PNG) is required.' });
    const body = req.body;
    uploadedR2Url = await uploadSlideBannerToPublicR2(req.file);
    const banner = await SlideBanner.create({
      title: body.title,
      category: body.category,
      masterFile: uploadedR2Url,
      personalisation: body.personalisation ? JSON.parse(body.personalisation) : undefined,
      outputSizes: body.outputSizes ? JSON.parse(body.outputSizes) : [{ label: '1080 × 1080', width: 1080, height: 1080 }],
      price: Number(body.price) || 0,
      isActive: body.isActive !== 'false',
      visibility: body.visibility || 'all'
    });
    res.status(201).json(banner);
  } catch (err) {
    if (uploadedR2Url) await deleteSlideBannerFromPublicR2(uploadedR2Url);
    res.status(400).json({ message: err.message });
  }
});

router.put('/admin/banners/:id', upload.single('masterBanner'), async (req, res) => {
  let uploadedR2Url = '';
  try {
    const existing = await SlideBanner.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Banner not found.' });
    }
    const body = req.body;
    const update = {
      title: body.title,
      category: body.category,
      price: Number(body.price) || 0,
      isActive: body.isActive !== 'false' && body.isActive !== false,
      visibility: body.visibility || 'all'
    };
    if (body.personalisation) update.personalisation = typeof body.personalisation === 'string' ? JSON.parse(body.personalisation) : body.personalisation;
    if (body.outputSizes) update.outputSizes = typeof body.outputSizes === 'string' ? JSON.parse(body.outputSizes) : body.outputSizes;
    if (req.file) {
      uploadedR2Url = await uploadSlideBannerToPublicR2(req.file);
      update.masterFile = uploadedR2Url;
    }

    const updated = await SlideBanner.findByIdAndUpdate(req.params.id, update, { new: true });
    if (req.file && existing.masterFile && existing.masterFile !== updated.masterFile) {
      const stillReferenced = await SlideBanner.exists({ masterFile: existing.masterFile });
      if (!stillReferenced) {
        await deleteSlideBannerFromPublicR2(existing.masterFile);
      }
    }
    res.json(updated);
  } catch (err) {
    if (uploadedR2Url) await deleteSlideBannerFromPublicR2(uploadedR2Url);
    res.status(400).json({ message: err.message });
  }
});

router.delete('/admin/banners/:id', async (req, res) => {
  try {
    const existing = await SlideBanner.findById(req.params.id);
    await SlideBanner.findByIdAndDelete(req.params.id);
    if (existing?.masterFile) {
      const stillReferenced = await SlideBanner.exists({ masterFile: existing.masterFile });
      if (!stillReferenced) {
        await deleteSlideBannerFromPublicR2(existing.masterFile);
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/admin/reports', async (_req, res) => {
  try {
    res.json(await BannerDownload.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/file/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).json({ message: 'Banner file not found.' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(filePath);
});

module.exports = router;
