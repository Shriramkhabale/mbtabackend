const mongoose = require('mongoose');

const holidayEnquirySchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true, trim: true },
    packageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HolidayPackage',
      required: true,
    },
    packageName: { type: String, required: true, trim: true },
    retailerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    userId: { type: String, required: true, trim: true },
    retailerName: { type: String, default: '', trim: true },
    retailerMobile: { type: String, default: '', trim: true },
    fullName: { type: String, required: true, trim: true },
    mobileNumber: { type: String, required: true, trim: true },
    members: { type: Number, required: true, min: 1 },
    preferredMonth: { type: String, required: true, trim: true },
    requirements: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['New', 'In Review', 'Contacted', 'Approved', 'Rejected', 'Confirmed'],
      default: 'New',
    },
    latestRemarks: { type: String, default: '', trim: true },
    updates: [
      {
        previousStatus: { type: String, default: '' },
        newStatus: { type: String, required: true },
        remarks: { type: String, default: '' },
        updatedBy: { type: String, default: 'System' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('HolidayEnquiry', holidayEnquirySchema);
