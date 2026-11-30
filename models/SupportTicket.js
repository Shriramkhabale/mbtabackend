const mongoose = require('mongoose');

const supportTicketSchema = new mongoose.Schema({
  ticketId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  userId: {
    type: String,
    required: true,
    index: true
  },
  retailerId: {
    type: String,
    required: true,
    index: true
  },
  userName: {
    type: String,
    default: 'Retailer'
  },
  userPhone: {
    type: String,
    default: ''
  },
  userRole: {
    type: String,
    default: 'retailer'
  },
  category: {
    type: String,
    required: true,
    index: true
  },
  issueType: {
    type: String,
    required: true
  },
  transactionId: {
    type: String,
    default: ''
  },
  subject: {
    type: String,
    required: true,
    maxlength: 250,
    trim: true
  },
  description: {
    type: String,
    required: true,
    maxlength: 1000,
    trim: true
  },
  priority: {
    type: String,
    enum: ['Normal', 'High', 'Urgent'],
    default: 'Normal',
    index: true
  },
  status: {
    type: String,
    enum: ['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed'],
    default: 'Open',
    index: true
  },
  attachments: [{
    originalName: { type: String, required: true },
    fileName: { type: String, required: true },
    filePath: { type: String, required: true },
    fileUrl: { type: String, required: true },
    fileSize: { type: Number, required: true },
    mimeType: { type: String, default: '' },
    uploadedAt: { type: Date, default: Date.now }
  }],
  confirmed: {
    type: Boolean,
    default: true
  },
  activityHistory: [{
    action: { type: String, required: true },
    performedBy: { type: String, required: true },
    performedByRole: { type: String, default: 'user' },
    remarks: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now }
  }],
  supportResponses: [{
    responseBy: { type: String, required: true },
    responseByRole: { type: String, default: 'support' },
    message: { type: String, required: true },
    createdAt: { type: Date, default: Date.now }
  }],
  resolutionDetails: {
    resolvedAt: { type: Date },
    resolvedBy: { type: String, default: '' },
    notes: { type: String, default: '' }
  },
  isDraft: {
    type: Boolean,
    default: false,
    index: true
  },
  submittedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

module.exports = mongoose.models.SupportTicket || mongoose.model('SupportTicket', supportTicketSchema);
