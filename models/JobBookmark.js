const mongoose = require('mongoose');

const jobBookmarkSchema = new mongoose.Schema({
    userId: { type: String, required: true, trim: true, index: true },
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true }
}, { timestamps: true });

jobBookmarkSchema.index({ userId: 1, jobId: 1 }, { unique: true });

module.exports = mongoose.models.JobBookmark || mongoose.model('JobBookmark', jobBookmarkSchema);
