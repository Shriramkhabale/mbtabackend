const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { deleteCloudinaryAsset } = require('../cloudinaryConfig');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const QuickLink = require('../models/QuickLink');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');

// Device videos remain local; display images are uploaded directly to Cloudinary.
const videosDir = path.join(__dirname, '../uploads/videos');
if (!fs.existsSync(videosDir)) fs.mkdirSync(videosDir, { recursive: true });

const videoStorage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, videosDir),
    filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname);
        const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e6);
        cb(null, `${file.fieldname}-${safeBase}-${uniqueSuffix}${ext}`);
    }
});

const imageStorage = multer.memoryStorage();
const mixedStorage = {
    _handleFile(req, file, callback) {
        const storage = file.fieldname === 'videoFile' ? videoStorage : imageStorage;
        storage._handleFile(req, file, callback);
    },
    _removeFile(req, file, callback) {
        const storage = file.fieldname === 'videoFile' ? videoStorage : imageStorage;
        storage._removeFile(req, file, callback);
    }
};

const quickLinkUpload = multer({
    storage: mixedStorage,
    limits: {
        fileSize: 300 * 1024 * 1024 // 300 MB limit
    }
}).fields([
    { name: 'image', maxCount: 1 },
    { name: 'videoFile', maxCount: 1 }
]);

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

const uploadQuickLinkImageToPublicR2 = async (file) => {
    if (!file || !file.buffer) return '';
    const safeName = path.basename(file.originalname || 'image').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/quick-links/${Date.now()}_${safeName}`;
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

const deleteQuickLinkImageAsset = async (url) => {
    if (!url || typeof url !== 'string') return;
    const baseUrl = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (baseUrl && url.startsWith(`${baseUrl}/`)) {
        const key = url.slice(baseUrl.length + 1);
        try {
            await getPublicR2Client().send(new DeleteObjectCommand({
                Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
                Key: key,
            }));
        } catch (error) {
            console.error('Error removing quick-link R2 image:', error.message);
        }
        return;
    }
    try {
        await deleteCloudinaryAsset(url);
    } catch (error) {
        console.error('Error removing quick-link Cloudinary image:', error.message);
    }
};

// GET all quick links (optionally filtered by menuKey)
router.get('/', async (req, res) => {
    try {
        const { menuKey } = req.query;
        let filter = {};
        if (menuKey) {
            if (menuKey === 'quickLinks') {
                filter = { $or: [{ menuKey: 'quickLinks' }, { menuKey: { $exists: false } }, { menuKey: '' }, { menuKey: null }] };
            } else {
                filter = { menuKey };
            }
        }
        const links = await QuickLink.find(filter).sort({ order: 1, createdAt: -1 });
        res.json(links);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// GET successful paid quick-link visits from the existing wallet ledger
router.get('/logs', async (req, res) => {
    try {
        const transactions = await WalletTransaction.find({
            description: /Visiting Fee/i
        }).sort({ createdAt: -1 });
        res.json(transactions);
    } catch (error) {
        console.error('Error fetching quick-link service logs:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch quick-link service logs' });
    }
});

// POST a new quick link (with optional image and/or device video upload)
router.post('/', quickLinkUpload, async (req, res) => {
    try {
        const { title, url, icon, category, isActive, order, fee, menuKey, videoSource } = req.body;
        let img = '';
        let uploadedR2Url = '';

        if (req.files && req.files.image && req.files.image[0]) {
            uploadedR2Url = await uploadQuickLinkImageToPublicR2(req.files.image[0]);
            img = uploadedR2Url;
        } else if (req.body.img) {
            img = req.body.img;
        }

        let videoFilePath = '';
        if (req.files && req.files.videoFile && req.files.videoFile[0]) {
            videoFilePath = '/uploads/videos/' + req.files.videoFile[0].filename;
        } else if (req.body.videoFile) {
            videoFilePath = req.body.videoFile;
        }

        let finalUrl = (url || '').trim();
        if (!finalUrl && videoFilePath) {
            finalUrl = videoFilePath;
        }

        const newLink = new QuickLink({
            title: (title || '').trim(),
            url: finalUrl,
            videoFile: videoFilePath,
            videoSource: videoSource || (videoFilePath ? 'device' : 'url'),
            img,
            icon: icon || '🔗',
            category: category || (menuKey === 'vedioLink' ? 'video' : 'link'),
            isActive: isActive === undefined ? true : (isActive === 'true' || isActive === true),
            order: Number(order) || 0,
            fee: Number(fee) >= 0 ? Number(fee) : 0,
            menuKey: (menuKey || 'quickLinks').trim()
        });

        await newLink.save();
        res.status(201).json(newLink);
    } catch (error) {
        if (uploadedR2Url) await deleteQuickLinkImageAsset(uploadedR2Url);
        console.error('Error saving quick link:', error);
        res.status(400).json({ message: error.message });
    }
});

// PUT (update) an existing quick link
router.put('/:id', quickLinkUpload, async (req, res) => {
    let uploadedR2Url = '';
    try {
        const { title, url, icon, category, isActive, order, fee, menuKey, videoSource } = req.body;
        const link = await QuickLink.findById(req.params.id);
        if (!link) {
            return res.status(404).json({ message: 'Quick link not found' });
        }
        const oldImage = link.img;

        if (title !== undefined) link.title = String(title).trim();
        if (icon !== undefined) link.icon = icon;
        if (category !== undefined) link.category = category;
        if (isActive !== undefined) link.isActive = (isActive === 'true' || isActive === true);
        if (order !== undefined) link.order = Number(order) || 0;
        if (fee !== undefined) link.fee = Number(fee) >= 0 ? Number(fee) : 0;
        if (menuKey !== undefined) link.menuKey = String(menuKey).trim();
        if (videoSource !== undefined) link.videoSource = videoSource;

        if (req.files && req.files.image && req.files.image[0]) {
            uploadedR2Url = await uploadQuickLinkImageToPublicR2(req.files.image[0]);
            link.img = uploadedR2Url;
        } else if (req.body.img !== undefined) {
            link.img = req.body.img;
        }

        if (req.files && req.files.videoFile && req.files.videoFile[0]) {
            // Remove previous local video file if existed
            if (link.videoFile && link.videoFile.startsWith('/uploads/videos/')) {
                const oldVid = path.join(__dirname, '..', link.videoFile);
                if (fs.existsSync(oldVid)) {
                    try { fs.unlinkSync(oldVid); } catch (e) {}
                }
            }
            link.videoFile = '/uploads/videos/' + req.files.videoFile[0].filename;
            if (!url || url === 'device-video' || url === link.url) {
                link.url = link.videoFile;
            }
        } else if (req.body.videoFile !== undefined) {
            link.videoFile = req.body.videoFile;
        }

        if (url !== undefined && url !== 'device-video') {
            link.url = String(url).trim();
        } else if (!link.url && link.videoFile) {
            link.url = link.videoFile;
        }

        await link.save();
        if (req.files?.image?.[0] && oldImage !== link.img) {
            await deleteQuickLinkImageAsset(oldImage);
        }
        res.json(link);
    } catch (error) {
        if (uploadedR2Url) await deleteQuickLinkImageAsset(uploadedR2Url);
        console.error('Error updating quick link:', error);
        res.status(400).json({ message: error.message });
    }
});

// POST visit quick link & deduct fee from user wallet
router.post('/visit/:id', async (req, res) => {
    try {
        const { userId } = req.body;
        const link = await QuickLink.findById(req.params.id);
        if (!link) {
            return res.status(404).json({ success: false, message: 'Quick link not found' });
        }

        const feeAmount = Number(link.fee) || 0;
        // If free, no fee deduction is required
        if (feeAmount <= 0) {
            return res.json({ 
                success: true, 
                url: link.url, 
                videoFile: link.videoFile, 
                videoSource: link.videoSource, 
                fee: 0, 
                message: 'Free link accessed' 
            });
        }

        if (!userId) {
            return res.status(400).json({ success: false, message: 'User identifier is required to access paid links' });
        }

        const queryTerm = String(userId).trim();
        const escapedQuery = queryTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const cleanMobile = queryTerm.replace(/^\+91/, '').replace(/^0/, '');
        const orConditions = [
            { userId: { $regex: new RegExp(`^${escapedQuery}$`, 'i') } },
            { retailerId: { $regex: new RegExp(`^${escapedQuery}$`, 'i') } },
            { mobile: queryTerm }
        ];
        if (cleanMobile && cleanMobile !== queryTerm) {
            orConditions.push({ mobile: cleanMobile });
        }

        const user = await User.findOne({ $or: orConditions });
        if (!user) {
            return res.status(404).json({ success: false, message: 'User account not found' });
        }

        if ((user.walletBalance || 0) < feeAmount) {
            return res.status(400).json({
                success: false,
                message: `Insufficient wallet balance. Fee ₹${feeAmount} required. Current balance: ₹${(user.walletBalance || 0).toFixed(2)}`,
                walletBalance: user.walletBalance
            });
        }

        const balanceBefore = user.walletBalance || 0;
        user.walletBalance = parseFloat((balanceBefore - feeAmount).toFixed(2));
        await user.save();

        const randomRef = 'QLINK' + Date.now() + Math.floor(100 + Math.random() * 900);
        const menuLabelMap = {
            servicesLink: 'SERVICES LINK',
            jobLinks: 'JOB LINKS',
            admitCard: 'ADMIT CARD',
            formLinks: 'FORM LINKS',
            vedioLink: 'VEDIO LINK',
            trainingLinks: 'TRAINING LINKS',
            productLinks: 'PRODUCT LINKS',
            govtLinks: 'GOVT LINKS',
            print: 'PRINT',
            schorshipLinks: 'SCHORSHIP LINKS',
            quickLinks: 'Quick Link'
        };
        const menuDisplayName = menuLabelMap[link.menuKey] || 'Quick Link';

        const newTx = new WalletTransaction({
            userId: user.userId,
            transactionType: 'Debit',
            amount: feeAmount,
            balanceBefore,
            balanceAfter: user.walletBalance,
            description: `${menuDisplayName} Visiting Fee - ${link.title}`,
            referenceNumber: randomRef,
            status: 'Success'
        });
        await newTx.save();

        return res.json({
            success: true,
            url: link.url,
            videoFile: link.videoFile,
            videoSource: link.videoSource,
            fee: feeAmount,
            walletBalance: user.walletBalance,
            message: `₹${feeAmount} deducted from wallet successfully.`
        });
    } catch (error) {
        console.error('Error processing quick link visit:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// DELETE a quick link
router.delete('/:id', async (req, res) => {
    try {
        const link = await QuickLink.findById(req.params.id);
        if (link && link.videoFile && link.videoFile.startsWith('/uploads/videos/')) {
            const localVideo = path.join(__dirname, '..', link.videoFile);
            if (fs.existsSync(localVideo)) {
                try { fs.unlinkSync(localVideo); } catch (e) {}
            }
        }
        await QuickLink.findByIdAndDelete(req.params.id);
        if (link?.img) {
            await deleteQuickLinkImageAsset(link.img);
        }
        res.json({ message: 'Quick link deleted successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST reorder quick links
router.post('/reorder', async (req, res) => {
    try {
        const { orderedIds } = req.body;
        if (Array.isArray(orderedIds)) {
            for (let i = 0; i < orderedIds.length; i++) {
                await QuickLink.findByIdAndUpdate(orderedIds[i], { order: i });
            }
        }
        res.json({ message: 'Reordered successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

const RetailerMyLink = require('../models/RetailerMyLink');

// Retailer personal My Links (sync & read-only admin view)
router.get('/my-links/:userId', async (req, res) => {
  try {
    const userId = String(req.params.userId || '').trim();
    if (!userId) return res.json({ success: true, data: [] });
    const links = await RetailerMyLink.find({ userId }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: links });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/my-links', async (req, res) => {
  try {
    const { userId, title, category, url, icon, imgData } = req.body || {};
    if (!userId || !title || !url) {
      return res.status(400).json({ success: false, message: 'userId, title and url are required.' });
    }
    const created = await RetailerMyLink.create({
      userId: String(userId).trim(),
      title: String(title).trim(),
      category: category || 'link',
      url: String(url).trim(),
      icon: icon || '🔗',
      imgData: imgData || '',
    });
    return res.status(201).json({ success: true, data: created });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/my-links/:id', async (req, res) => {
  try {
    const { title, category, url, icon, imgData } = req.body || {};
    const updated = await RetailerMyLink.findByIdAndUpdate(
      req.params.id,
      { $set: { title, category, url, icon, imgData } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ success: false, message: 'Link not found.' });
    return res.json({ success: true, data: updated });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/my-links/:id', async (req, res) => {
  try {
    await RetailerMyLink.findByIdAndDelete(req.params.id);
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Admin read-only: view all retailer-wise My Links
router.get('/admin/retailer-my-links', async (_req, res) => {
  try {
    const links = await RetailerMyLink.find().sort({ userId: 1, createdAt: -1 }).lean();
    return res.json({ success: true, data: links });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
