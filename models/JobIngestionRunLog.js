const mongoose = require('mongoose');

const jobIngestionRunLogSchema = new mongoose.Schema({
    sourceId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobSource', required: true, index: true },
    sourceName: { type: String, required: true },
    status: { type: String, enum: ['running', 'success', 'failed'], default: 'running', index: true },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },
    itemsSeen: { type: Number, default: 0 },
    itemsQueued: { type: Number, default: 0 },
    duplicates: { type: Number, default: 0 },
    detailsFetched: { type: Number, default: 0 },
    detailsFailed: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    errorMessage: { type: String, default: '', maxlength: 1000 }
}, { timestamps: true });

module.exports = mongoose.models.JobIngestionRunLog ||
    mongoose.model('JobIngestionRunLog', jobIngestionRunLogSchema);
