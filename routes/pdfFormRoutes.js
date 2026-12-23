const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const PdfForm = require('../models/PdfForm');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { deleteCloudinaryAsset } = require('../cloudinaryConfig');
const { createR2MemoryUpload, uploadFileToR2, getObjectFromR2, deleteObjectFromR2 } = require('../utils/r2Storage');

const pdfFormsDir = path.join(__dirname, '../uploads/pdf-forms');

const upload = createR2MemoryUpload({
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

const uploadPdfFormFileToR2 = async (file) => {
    if (!file || !file.buffer) return '';
    const safeName = path.basename(file.originalname || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/pdf-forms/${Date.now()}_${safeName}`;
    await uploadFileToR2({
        key,
        body: file.buffer,
        contentType: file.mimetype || 'application/octet-stream'
    });
    return `r2://${key}`;
};

const cleanupR2Keys = async (...keys) => {
    for (const ref of keys.filter(Boolean)) {
        if (typeof ref === 'string' && ref.startsWith('r2://')) {
            try {
                await deleteObjectFromR2(ref.slice(5));
            } catch (error) {
                console.error('Error removing uploaded R2 PDF form asset:', error.message);
            }
        }
    }
};

const removeStoredAsset = async (storedPath) => {
    if (!storedPath) return;
    if (storedPath.startsWith('r2://')) {
        try {
            await deleteObjectFromR2(storedPath.slice(5));
        } catch (error) {
            console.error('Error removing stored R2 PDF form asset:', error.message);
        }
        return;
    }
    if (storedPath.startsWith('/uploads/pdf-forms/')) {
        safeUnlink(storedPath);
        return;
    }
    try {
        await deleteCloudinaryAsset(storedPath);
    } catch (error) {
        console.error('Error removing stored PDF form asset:', error.message);
    }
};

router.get('/:id/asset/:type', async (req, res) => {
    try {
        const form = await PdfForm.findById(req.params.id).lean();
        if (!form) return res.status(404).json({ message: 'PDF Form not found.' });
        const rawPath = req.params.type === 'img' ? form.img : form.pdfFile;
        if (!rawPath) return res.status(404).json({ message: 'Asset not found.' });
        if (rawPath.startsWith('r2://')) {
            const r2Obj = await getObjectFromR2(rawPath.slice(5));
            const chunks = [];
            for await (const chunk of r2Obj.body) chunks.push(chunk);
            res.set('Content-Type', r2Obj.contentType || (req.params.type === 'img' ? 'image/jpeg' : 'application/pdf'));
            res.set('Content-Disposition', 'inline');
            return res.send(Buffer.concat(chunks));
        }
        return res.redirect(rawPath);
    } catch (error) {
        res.status(500).json({ message: error.message || 'Unable to load asset.' });
    }
});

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
        let uploadedPdfRef = '';
        let uploadedImageRef = '';
        try {
            const { title, icon, category, isActive, order, fee } = req.body;
            if (!title || !String(title).trim()) {
                return res.status(400).json({ message: 'Title is required.' });
            }
            if (!pdf) {
                return res.status(400).json({ message: 'Please upload a valid PDF file.' });
            }
            uploadedPdfRef = await uploadPdfFormFileToR2(pdf);
            uploadedImageRef = image ? await uploadPdfFormFileToR2(image) : '';
            const created = await PdfForm.create({
                title: String(title).trim(),
                pdfFile: uploadedPdfRef,
                originalFileName: pdf.originalname,
                fileSize: pdf.size,
                img: uploadedImageRef,
                fee: Number(fee) || 0,
                icon: icon || '📄',
                category: category || 'form',
                isActive: isActive !== undefined ? String(isActive) === 'true' || isActive === true : true,
                order: Number(order) || 0
            });
            res.status(201).json(created);
        } catch (error) {
            await cleanupR2Keys(uploadedPdfRef, uploadedImageRef);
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
        let uploadedPdfRef = '';
        let uploadedImageRef = '';
        try {
            const existing = await PdfForm.findById(req.params.id);
            if (!existing) {
                return res.status(404).json({ message: 'PDF Form not found.' });
            }
            const { title, icon, category, isActive, order, fee } = req.body;
            if (title !== undefined && String(title).trim()) existing.title = String(title).trim();
            if (icon !== undefined) existing.icon = icon;
            if (category !== undefined) existing.category = category;
            if (fee !== undefined) existing.fee = Number(fee) || 0;
            if (isActive !== undefined) existing.isActive = String(isActive) === 'true' || isActive === true;
            if (order !== undefined) existing.order = Number(order) || 0;

            const oldPdfPath = pdf ? existing.pdfFile : '';
            const oldImagePath = image ? existing.img : '';
            if (pdf) {
                uploadedPdfRef = await uploadPdfFormFileToR2(pdf);
                existing.pdfFile = uploadedPdfRef;
                existing.originalFileName = pdf.originalname;
                existing.fileSize = pdf.size;
            }
            if (image) {
                uploadedImageRef = await uploadPdfFormFileToR2(image);
                existing.img = uploadedImageRef;
            }

            const updated = await existing.save();
            await removeStoredAsset(oldPdfPath);
            await removeStoredAsset(oldImagePath);
            res.json(updated);
        } catch (error) {
            await cleanupR2Keys(uploadedPdfRef, uploadedImageRef);
            res.status(500).json({ message: error.message });
        }
    });
});

router.delete('/:id', async (req, res) => {
    try {
        const existing = await PdfForm.findById(req.params.id);
        if (!existing) return res.status(404).json({ message: 'PDF Form not found.' });
        await removeStoredAsset(existing.pdfFile);
        await removeStoredAsset(existing.img);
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
