const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const UPIConfig = require('../models/UPIConfig');

const upload = multer({ storage: multer.memoryStorage() });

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

const extractUpiR2Key = (url) => {
    if (!url || typeof url !== 'string') return '';
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return '';
    }
    if (parsed.hostname !== 'assets.mbtravels.in') return '';
    const key = parsed.pathname.replace(/^\/+/, '');
    if (!key.startsWith('mbta/upi/')) return '';
    return key;
};

const uploadUpiQrToPublicR2 = async (file) => {
    const safeName = path.basename(file.originalname || 'upi_qr').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/upi/${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`;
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

const deleteUpiQrFromPublicR2 = async (url, { checkReferences = true } = {}) => {
    const key = extractUpiR2Key(url);
    if (!key) return;
    try {
        if (checkReferences) {
            const stillReferenced = await UPIConfig.exists({ qrCodeImg: url });
            if (stillReferenced) return;
        }
        await getPublicR2Client().send(new DeleteObjectCommand({
            Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
            Key: key,
        }));
    } catch (error) {
        console.error('Error removing UPI QR R2 object:', error.message);
    }
};

// Get current UPI config
router.get('/', async (req, res) => {
    try {
        let config = await UPIConfig.findOne();
        if (!config) {
            config = await UPIConfig.create({ upiId: '', qrCodeImg: '' });
        }
        res.json(config);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// Update UPI config
router.put('/', upload.single('qrCodeImg'), async (req, res) => {
    let uploadedR2Url = '';
    try {
        let config = await UPIConfig.findOne();
        if (!config) {
            config = new UPIConfig();
        }
        const oldQrUrl = config.qrCodeImg;

        if (req.body.upiId !== undefined) {
            config.upiId = req.body.upiId;
        }

        if (req.file) {
            uploadedR2Url = await uploadUpiQrToPublicR2(req.file);
            config.qrCodeImg = uploadedR2Url;
        }

        await config.save();
        if (oldQrUrl && oldQrUrl !== config.qrCodeImg) {
            await deleteUpiQrFromPublicR2(oldQrUrl, { checkReferences: true });
        }
        res.json(config);
    } catch (error) {
        if (uploadedR2Url) await deleteUpiQrFromPublicR2(uploadedR2Url, { checkReferences: false });
        res.status(400).json({ message: error.message });
    }
});

module.exports = router;
