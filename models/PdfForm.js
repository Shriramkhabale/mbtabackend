const mongoose = require('mongoose');

const pdfFormSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        trim: true
    },
    pdfFile: {
        type: String,
        required: true,
        trim: true
    },
    originalFileName: {
        type: String,
        default: ''
    },
    fileSize: {
        type: Number,
        default: 0
    },
    icon: {
        type: String,
        default: '📄'
    },
    img: {
        type: String,
        default: ''
    },
    fee: {
        type: Number,
        default: 0
    },
    category: {
        type: String,
        default: 'form'
    },
    isActive: {
        type: Boolean,
        default: true
    },
    order: {
        type: Number,
        default: 0
    }
}, {
    timestamps: true
});

module.exports = mongoose.model('PdfForm', pdfFormSchema);
