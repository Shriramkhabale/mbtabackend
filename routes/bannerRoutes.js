const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const Banner = require('../models/Banner');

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

const uploadBannerToPublicR2 = async (file) => {
    const safeName = path.basename(file.originalname || 'banner').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/banners/${Date.now()}_${safeName}`;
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

const deleteBannerFromPublicR2 = async (url) => {
    if (!url || typeof url !== 'string') return;
    const baseUrl = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !url.startsWith(`${baseUrl}/`)) return;
    const key = url.slice(baseUrl.length + 1);
    try {
        await getPublicR2Client().send(new DeleteObjectCommand({
            Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
            Key: key,
        }));
    } catch (error) {
        console.error('Error removing banner R2 object:', error.message);
    }
};

router.get('/', async (req, res) => {
    try { const items = await Banner.find(); res.json(items); }
    catch (err) { res.status(500).json({ message: err.message }); }
});

router.post('/', upload.single('image'), async (req, res) => {
    let uploadedR2Url = '';
    try {
        const { alt, fallbackIcon, fallbackPerson } = req.body;
        let img = '';
        if (req.file) {
            uploadedR2Url = await uploadBannerToPublicR2(req.file);
            img = uploadedR2Url;
        } else {
            img = req.body.img;
        }

        const newItem = new Banner({ img, alt, fallbackIcon, fallbackPerson });
        await newItem.save();
        res.status(201).json(newItem);
    } catch (err) {
        if (uploadedR2Url) await deleteBannerFromPublicR2(uploadedR2Url);
        res.status(400).json({ message: err.message });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const existing = await Banner.findById(req.params.id);
        await Banner.findByIdAndDelete(req.params.id);
        if (existing?.img) {
            await deleteBannerFromPublicR2(existing.img);
        }
        res.json({ message: 'Deleted' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

module.exports = router;
