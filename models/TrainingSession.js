const mongoose = require('mongoose');

const trainingSessionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    topic: { type: String, default: '', trim: true },
    category: { type: String, default: 'General', trim: true },
    description: { type: String, default: '' },
    trainingType: {
      type: String,
      enum: ['YouTube Video Training', 'Online Training'],
      default: 'Online Training'
    },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, default: '' },
    duration: { type: String, default: '' },
    trainingFee: { type: Number, required: true, min: 0 },
    meetingLink: { type: String, default: '' },
    contactDetails: { type: String, default: '' },
    status: {
      type: String,
      enum: ['Active', 'Inactive', 'Completed', 'Cancelled'],
      default: 'Active'
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TrainingSession', trainingSessionSchema);
