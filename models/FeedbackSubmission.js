const mongoose = require('mongoose');

const feedbackSubmissionSchema = new mongoose.Schema(
  {
    submissionId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    retailerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    retailerName: {
      type: String,
      default: ''
    },
    retailerMobile: {
      type: String,
      default: ''
    },
    category: {
      type: String,
      enum: ['New Idea / Suggestion', 'Feedback / Experience', 'Complaint / Issue'],
      required: true
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    details: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    attachmentPath: {
      type: String,
      default: ''
    },
    attachmentName: {
      type: String,
      default: ''
    },
    source: {
      type: String,
      enum: ['direct', 'shared_link'],
      default: 'direct'
    },
    linkId: {
      type: String,
      default: ''
    },
    visitorName: {
      type: String,
      default: ''
    },
    visitorContact: {
      type: String,
      default: ''
    },
    status: {
      type: String,
      enum: ['Submitted', 'Under Review', 'In Progress', 'Resolved', 'Closed'],
      default: 'Submitted'
    },
    adminResponse: {
      type: String,
      default: ''
    },
    respondedAt: {
      type: Date,
      default: null
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('FeedbackSubmission', feedbackSubmissionSchema);
