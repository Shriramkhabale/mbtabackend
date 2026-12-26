const mongoose = require('mongoose');

const jobSourceSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 200 },
    feedUrl: { type: String, required: true, trim: true, maxlength: 2048 },
    method: { type: String, enum: ['rss'], default: 'rss' },
    enabled: { type: Boolean, default: false, index: true },
    permissionConfirmed: { type: Boolean, default: false },
    articleDetailsPermissionConfirmed: { type: Boolean, default: false },
    permittedFields: { type: [String], default: ['title', 'summary', 'link', 'publicationDate'] },
    intervalMinutes: { type: Number, default: 60, min: 60, max: 10080 },
    nextRunAt: { type: Date, default: null, index: true },
    leaseUntil: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 1000 },
    failureCount: { type: Number, default: 0 },
    createdBy: { type: String, required: true, trim: true },
    updatedBy: { type: String, required: true, trim: true }
}, { timestamps: true });

jobSourceSchema.index({ feedUrl: 1 }, { unique: true });

module.exports = mongoose.models.JobSource || mongoose.model('JobSource', jobSourceSchema);
