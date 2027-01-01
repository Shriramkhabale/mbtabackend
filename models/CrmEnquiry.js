const mongoose = require('mongoose');

const crmEnquirySchema = new mongoose.Schema({
  enquiryId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  retailerId: {
    type: String,
    required: true,
    index: true,
    trim: true
  },
  enquiryDate: {
    type: Date,
    default: Date.now,
    index: true
  },
  customerName: {
    type: String,
    required: true,
    trim: true
  },
  mobileNumber: {
    type: String,
    default: '',
    trim: true
  },
  serviceName: {
    type: String,
    required: true,
    trim: true
  },
  category: {
    type: String,
    default: 'General',
    trim: true
  },
  location: {
    type: String,
    default: '',
    trim: true
  },
  notes: {
    type: String,
    default: '',
    trim: true
  },
  expectedReturnDate: {
    type: String, // YYYY-MM-DD (optional)
    default: '',
    trim: true
  },
  quotedFee: {
    type: Number,
    default: 0,
    min: 0
  },
  status: {
    type: String,
    enum: [
      'New',
      'Follow-Up',
      'Interested',
      'Awaiting Documents',
      'Quote Shared',
      'Call Back Later',
      'Converted to Task',
      'Converted to Billing',
      'Not Interested',
      'Closed / Lost'
    ],
    default: 'New',
    index: true
  },
  // Conversion links (references existing Task / Billing schemas without duplicating them)
  convertedTaskId: {
    type: String,
    default: '',
    trim: true
  },
  convertedBillingEntryId: {
    type: String,
    default: '',
    trim: true
  },
  convertedAt: {
    type: Date,
    default: null
  },
  createdByRole: {
    type: String,
    enum: ['retailer', 'employee', 'admin'],
    default: 'retailer'
  },
  createdByName: {
    type: String,
    default: 'Retailer',
    trim: true
  },
  createdByUid: {
    type: String,
    default: '',
    trim: true
  }
}, {
  timestamps: true
});

crmEnquirySchema.index({ retailerId: 1, status: 1 });
crmEnquirySchema.index({ retailerId: 1, enquiryDate: -1 });

const CrmEnquiry = mongoose.models.CrmEnquiry || mongoose.model('CrmEnquiry', crmEnquirySchema);

module.exports = CrmEnquiry;
