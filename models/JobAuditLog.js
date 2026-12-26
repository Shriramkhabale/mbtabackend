const mongoose = require('mongoose');

const jobAuditLogSchema = new mongoose.Schema({
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    actorId: { type: String, required: true, trim: true },
    action: { type: String, required: true, trim: true },
    reason: { type: String, default: '', maxlength: 2000 },
    changes: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true });

jobAuditLogSchema.index({ jobId: 1, createdAt: -1 });

module.exports = mongoose.models.JobAuditLog || mongoose.model('JobAuditLog', jobAuditLogSchema);
