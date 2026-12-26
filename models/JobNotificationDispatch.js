const mongoose = require('mongoose');

const jobNotificationDispatchSchema = new mongoose.Schema({
    dispatchKey: { type: String, required: true, unique: true },
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    recipientUserId: { type: String, required: true, trim: true },
    eventType: { type: String, required: true },
    status: { type: String, enum: ['pending', 'sending', 'sent', 'failed'], default: 'pending' },
    lastError: { type: String, default: '', maxlength: 500 },
    sentAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.models.JobNotificationDispatch ||
    mongoose.model('JobNotificationDispatch', jobNotificationDispatchSchema);
