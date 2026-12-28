const mongoose = require('mongoose');

const JOB_CATEGORIES = [
    'Central Government Jobs',
    'Karnataka Government Jobs',
    'State Government Jobs',
    'Banking Jobs',
    'Railway Jobs',
    'Police & Defence Jobs',
    'Teaching Jobs',
    'PSU Jobs',
    'Admit Cards',
    'Exam Results',
    'Answer Keys',
    'Uncategorized'
];

const jobSchema = new mongoose.Schema({
    title: { type: String, required: true, trim: true, maxlength: 300 },
    summary: { type: String, default: '', trim: true, maxlength: 5000 },
    department: { type: String, default: '', trim: true, maxlength: 200 },
    category: { type: String, enum: JOB_CATEGORIES, default: 'Uncategorized', index: true },
    state: { type: String, default: '', trim: true, maxlength: 100, index: true },
    vacancies: { type: String, default: '', trim: true, maxlength: 200 },
    qualification: { type: String, default: '', trim: true, maxlength: 2000 },
    ageLimit: { type: String, default: '', trim: true, maxlength: 500 },
    fee: { type: String, default: '', trim: true, maxlength: 500 },
    applicationStartDate: { type: String, default: '' },
    lastDate: { type: String, default: '', index: true },
    examDate: { type: String, default: '' },
    officialNotificationUrl: { type: String, default: '', trim: true, maxlength: 2048 },
    applicationUrl: { type: String, default: '', trim: true, maxlength: 2048 },
    sourceName: { type: String, required: true, trim: true, maxlength: 200 },
    sourceUrl: { type: String, default: '', trim: true, maxlength: 2048 },
    sourcePublishedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: Date.now },
    sourceDetailsStatus: {
        type: String,
        enum: ['not_checked', 'pending', 'fetched', 'partial', 'failed'],
        default: 'not_checked'
    },
    sourceDetailsVersion: { type: Number, default: 0 },
    sourceDetailsCheckedAt: { type: Date, default: null },
    sourceDetailsError: { type: String, default: '', maxlength: 500 },
    verificationStatus: {
        type: String,
        enum: ['pending', 'verified', 'source_published', 'rejected'],
        default: 'pending',
        index: true
    },
    dataCollectionMethod: { type: String, enum: ['manual', 'rss', 'api'], default: 'manual' },
    sourceId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobSource', default: null },
    status: {
        type: String,
        enum: ['draft', 'pending_verification', 'approved', 'published', 'expired', 'archived', 'rejected'],
        default: 'draft',
        index: true
    },
    dedupeHash: { type: String, default: undefined, unique: true, sparse: true },
    verificationRemarks: { type: String, default: '', maxlength: 2000 },
    createdBy: { type: String, required: true, trim: true },
    updatedBy: { type: String, required: true, trim: true },
    verifiedBy: { type: String, default: '' },
    verifiedAt: { type: Date, default: null },
    publishedBy: { type: String, default: '' },
    publishedAt: { type: Date, default: null },
    closedBy: { type: String, default: '' },
    closedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null }
}, { timestamps: true });

jobSchema.index({ status: 1, category: 1, lastDate: 1, createdAt: -1 });
jobSchema.index({ status: 1, state: 1, department: 1, createdAt: -1 });
jobSchema.index({ title: 'text', department: 'text', qualification: 'text', summary: 'text' });

const Job = mongoose.models.Job || mongoose.model('Job', jobSchema);
Job.CATEGORIES = JOB_CATEGORIES;
module.exports = Job;
