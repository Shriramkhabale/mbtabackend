const mongoose = require('mongoose');

const jobSettingsSchema = new mongoose.Schema({
    key: { type: String, default: 'default', unique: true },
    notifications: {
        newJobs: { type: Boolean, default: true },
        admitCards: { type: Boolean, default: true },
        results: { type: Boolean, default: true },
        answerKeys: { type: Boolean, default: true },
        lastDateReminders: { type: Boolean, default: true },
        reminderDaysBefore: { type: Number, default: 1, min: 0, max: 30 }
    },
    updatedBy: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.models.JobSettings || mongoose.model('JobSettings', jobSettingsSchema);
