const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const ActionCard = require('../models/ActionCard');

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

const extractActionCardR2Key = (url) => {
    if (!url || typeof url !== 'string') return '';
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return '';
    }
    if (parsed.hostname !== 'assets.mbtravels.in') return '';
    const key = parsed.pathname.replace(/^\/+/, '');
    if (!key.startsWith('mbta/action-cards/')) return '';
    return key;
};

const uploadActionCardToPublicR2 = async (file) => {
    const safeName = path.basename(file.originalname || 'card').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/action-cards/${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`;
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

const deleteActionCardFromPublicR2 = async (url, { checkReferences = true } = {}) => {
    const key = extractActionCardR2Key(url);
    if (!key) return;
    try {
        if (checkReferences) {
            const stillReferenced = await ActionCard.exists({ img: url });
            if (stillReferenced) return;
        }
        await getPublicR2Client().send(new DeleteObjectCommand({
            Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
            Key: key,
        }));
    } catch (error) {
        console.error('Error removing action card R2 object:', error.message);
    }
};
// GET all action cards
router.get('/', async (req, res) => {
    try {
        const cards = await ActionCard.find().sort({ order: 1 });
        res.json(cards);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST reorder action cards
router.post('/reorder', async (req, res) => {
    try {
        const { orderedIds } = req.body;
        for (let i = 0; i < orderedIds.length; i++) {
            await ActionCard.findByIdAndUpdate(orderedIds[i], { order: i });
        }
        res.json({ message: 'Reordered successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST a new action card (with image upload)
router.post('/', upload.single('image'), async (req, res) => {
    console.log("POST /api/action-cards hit!");
    console.log("Body:", req.body);
    console.log("File:", req.file);

    const { title, icon, isAeps, url } = req.body;
    let img = '';
    let uploadedR2Url = '';

    try {
        // If a file was uploaded, use the new path, otherwise fallback to the body's img if provided
        if (req.file) {
            uploadedR2Url = await uploadActionCardToPublicR2(req.file);
            img = uploadedR2Url;
        } else {
            img = req.body.img; // For backwards compatibility if they don't upload a file
        }

        const newCard = new ActionCard({ title, icon, img, isAeps: isAeps === 'true', url });
        await newCard.save();
        res.status(201).json(newCard);
    } catch (error) {
        if (uploadedR2Url) await deleteActionCardFromPublicR2(uploadedR2Url, { checkReferences: false });
        console.error("Error saving action card:", error);
        res.status(400).json({ message: error.message });
    }
});

// PUT (update) an action card
router.put('/:id', upload.single('image'), async (req, res) => {
    const { title, icon, isAeps, url } = req.body;
    let uploadedR2Url = '';

    try {
        const card = await ActionCard.findById(req.params.id);
        if (!card) return res.status(404).json({ message: 'Not found' });
        const oldImg = card.img;

        if (title !== undefined) card.title = title;
        if (icon !== undefined) card.icon = icon;
        if (isAeps !== undefined) card.isAeps = isAeps === 'true';
        if (url !== undefined) card.url = url;

        if (req.file) {
            uploadedR2Url = await uploadActionCardToPublicR2(req.file);
            card.img = uploadedR2Url;
        } else if (req.body.img) {
            card.img = req.body.img;
        }

        await card.save();
        if (oldImg && oldImg !== card.img) {
            await deleteActionCardFromPublicR2(oldImg, { checkReferences: true });
        }
        res.json(card);
    } catch (error) {
        if (uploadedR2Url) await deleteActionCardFromPublicR2(uploadedR2Url, { checkReferences: false });
        res.status(400).json({ message: error.message });
    }
});

// DELETE an action card
router.delete('/:id', async (req, res) => {
    try {
        const existing = await ActionCard.findById(req.params.id);
        await ActionCard.findByIdAndDelete(req.params.id);
        if (existing?.img) {
            await deleteActionCardFromPublicR2(existing.img, { checkReferences: true });
        }
        res.json({ message: 'Action card deleted successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

module.exports = router;
