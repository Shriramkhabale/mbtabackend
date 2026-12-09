const mongoose = require('mongoose');

const trainingBookingSchema = new mongoose.Schema(
  {
    bookingId: { type: String, required: true, unique: true, index: true },
    retailerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userId: { type: String, required: true },
    retailerName: { type: String, default: '' },
    retailerMobile: { type: String, default: '' },
    trainingSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TrainingSession', required: true, index: true },
    trainingTitle: { type: String, required: true },
    trainingDate: { type: String, default: '' },
    trainingTime: { type: String, default: '' },
    amountPaid: { type: Number, required: true, min: 0 },
    paymentReference: { type: String, required: true },
    paymentStatus: { type: String, enum: ['Paid'], default: 'Paid' },
    bookingStatus: {
      type: String,
      enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled'],
      default: 'Pending'
    },
    refundDecision: {
      type: String,
      enum: ['None', 'REJECT', 'FULLY APPROVED', 'PARTIALLY APPROVED'],
      default: 'None'
    },
    approvedRefundAmount: { type: Number, default: 0 },
    retainedAmount: { type: Number, default: 0 },
    refundStatus: {
      type: String,
      enum: ['None', 'Refund Pending', 'Partially Refunded', 'Fully Refunded', 'Refund Rejected'],
      default: 'None'
    },
    refundReference: { type: String, default: '' },
    adminRemarks: { type: String, default: '' },
    decisionDate: { type: Date, default: null },
    certificateUrl: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TrainingBooking', trainingBookingSchema);
