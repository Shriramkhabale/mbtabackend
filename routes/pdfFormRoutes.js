const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const PdfForm = require('../models/PdfForm');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');

const pdfFormsDir = path.join(__dirname, '../uploads/pdf-forms');
if (!fs.existsSync(pdfFormsDir)) fs.mkdirSync(pdfFormsDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, pdfFormsDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase() || (file.fieldname === 'pdfFile' ? '.pdf' : '.png');
        const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
        cb(null, `${file.fieldname}-${safeBase}-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 25 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.fieldname === 'pdfFile') {
            const ext = path.extname(file.originalname).toLowerCase();
            if (ext !== '.pdf' && file.mimetype !== 'application/pdf') {
                return cb(new Error('Only valid PDF files (.pdf) are allowed.'));
            }
        } else if (file.fieldname === 'image') {
            if (file.mimetype && !file.mimetype.startsWith('image/')) {
                return cb(new Error('Only valid image files are allowed for the logo/icon.'));
            }
        }
        cb(null, true);
    }
}).fields([
    { name: 'pdfFile', maxCount: 1 },
    { name: 'image', maxCount: 1 }
]);

const safeUnlink = (storedPath) => {
    if (!storedPath || !storedPath.startsWith('/uploads/pdf-forms/')) return;
    const fullPath = path.join(__dirname, '..', storedPath);
    try {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch (err) {
        console.error('Error removing PDF form file:', err.message);
    }
};

router.get('/file/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename || '');
    const fullPath = path.join(pdfFormsDir, safeName);
    if (!safeName || !fs.existsSync(fullPath)) {
        return res.status(404).json({ message: 'File not found.' });
    }
    return res.sendFile(fullPath);
});

router.get('/', async (req, res) => {
    try {
        const forms = await PdfForm.find({}).sort({ order: 1, createdAt: -1 });
        res.json(forms);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.post('/', (req, res) => {
    upload(req, res, async (err) => {
        if (err) {
            return res.status(400).json({ message: err.message || 'Invalid upload.' });
        }
        const pdf = req.files?.pdfFile?.[0];
        const image = req.files?.image?.[0];
        try {
            const { title, icon, category, isActive, order, fee } = req.body;
            if (!title || !String(title).trim()) {
                if (pdf) safeUnlink(`/uploads/pdf-forms/${pdf.filename}`);
                if (image) safeUnlink(`/uploads/pdf-forms/${image.filename}`);
                return res.status(400).json({ message: 'Title is required.' });
            }
            if (!pdf) {
                if (image) safeUnlink(`/uploads/pdf-forms/${image.filename}`);
                return res.status(400).json({ message: 'Please upload a valid PDF file.' });
            }
            const created = await PdfForm.create({
                title: String(title).trim(),
                pdfFile: `/uploads/pdf-forms/${pdf.filename}`,
                originalFileName: pdf.originalname,
                fileSize: pdf.size,
                img: image ? `/uploads/pdf-forms/${image.filename}` : '',
                fee: Number(fee) || 0,
                icon: icon || '📄',
                category: category || 'form',
                isActive: isActive !== undefined ? String(isActive) === 'true' || isActive === true : true,
                order: Number(order) || 0
            });
            res.status(201).json(created);
        } catch (error) {
            if (pdf) safeUnlink(`/uploads/pdf-forms/${pdf.filename}`);
            if (image) safeUnlink(`/uploads/pdf-forms/${image.filename}`);
            res.status(500).json({ message: error.message });
        }
    });
});

router.put('/reorder', async (req, res) => {
    try {
        const { orderedIds } = req.body;
        if (!Array.isArray(orderedIds)) {
            return res.status(400).json({ message: 'orderedIds must be an array.' });
        }
        await Promise.all(
            orderedIds.map((id, index) => PdfForm.findByIdAndUpdate(id, { order: index }))
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.put('/:id', (req, res) => {
    upload(req, res, async (err) => {
        if (err) {
            return res.status(400).json({ message: err.message || 'Invalid upload.' });
        }
        const pdf = req.files?.pdfFile?.[0];
        const image = req.files?.image?.[0];
        try {
            const existing = await PdfForm.findById(req.params.id);
            if (!existing) {
                if (pdf) safeUnlink(`/uploads/pdf-forms/${pdf.filename}`);
                if (image) safeUnlink(`/uploads/pdf-forms/${image.filename}`);
                return res.status(404).json({ message: 'PDF Form not found.' });
            }
            const { title, icon, category, isActive, order, fee } = req.body;
            if (title !== undefined && String(title).trim()) existing.title = String(title).trim();
            if (icon !== undefined) existing.icon = icon;
            if (category !== undefined) existing.category = category;
            if (fee !== undefined) existing.fee = Number(fee) || 0;
            if (isActive !== undefined) existing.isActive = String(isActive) === 'true' || isActive === true;
            if (order !== undefined) existing.order = Number(order) || 0;

            if (pdf) {
                const oldPath = existing.pdfFile;
                existing.pdfFile = `/uploads/pdf-forms/${pdf.filename}`;
                existing.originalFileName = pdf.originalname;
                existing.fileSize = pdf.size;
                safeUnlink(oldPath);
            }
            if (image) {
                const oldImg = existing.img;
                existing.img = `/uploads/pdf-forms/${image.filename}`;
                safeUnlink(oldImg);
            }

            const updated = await existing.save();
            res.json(updated);
        } catch (error) {
            if (pdf) safeUnlink(`/uploads/pdf-forms/${pdf.filename}`);
            if (image) safeUnlink(`/uploads/pdf-forms/${image.filename}`);
            res.status(500).json({ message: error.message });
        }
    });
});

router.delete('/:id', async (req, res) => {
    try {
        const existing = await PdfForm.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'PDF Form not found.' });
        safeUnlink(existing.pdfFile);
        safeUnlink(existing.img);
        await PdfForm.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

router.post('/visit/:id', async (req, res) => {
    try {
        const { userId } = req.body || {};
        const form = await PdfForm.findById(req.params.id);
        if (!form) {
            return res.status(404).json({ success: false, message: 'PDF Form not found' });
        }

        const feeAmount = Number(form.fee) || 0;
        if (feeAmount <= 0) {
            return res.json({
                success: true,
                pdfFile: form.pdfFile,
                fee: 0,
                message: 'Free PDF Form accessed'
            });
        }

        if (!userId) {
            return res.status(400).json({ success: false, message: 'User identifier is required to access paid PDF forms' });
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

        const randomRef = 'PDFFORM' + Date.now() + Math.floor(100 + Math.random() * 900);
        const newTx = new WalletTransaction({
            userId: user.userId,
            transactionType: 'Debit',
            amount: feeAmount,
            balanceBefore,
            balanceAfter: user.walletBalance,
            description: `PDF FORM Visiting Fee - ${form.title}`,
            referenceNumber: randomRef,
            status: 'Success'
        });
        await newTx.save();

        return res.json({
            success: true,
            pdfFile: form.pdfFile,
            fee: feeAmount,
            walletBalance: user.walletBalance,
            message: `₹${feeAmount} deducted from wallet successfully.`
        });
    } catch (error) {
        console.error('Error processing PDF form visit:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
