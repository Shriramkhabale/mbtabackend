const mongoose = require('mongoose');

const referralPayoutRequestSchema = new mongoose.Schema(
  {
    payoutId: { type: String, required: true, unique: true, index: true },
    retailerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userId: { type: String, required: true },
    retailerName: { type: String, default: '' },
    amount: { type: Number, required: true, min: 1 },
    payoutMethod: {
      type: String,
      enum: ['Wallet Credit', 'Bank Transfer', 'UPI Payout'],
      default: 'Wallet Credit'
    },
    destinationRef: { type: String, default: 'MB Mitra Wallet' },
    status: {
      type: String,
      enum: ['Pending', 'Under Review', 'Approved', 'Processing', 'Paid', 'Rejected', 'Failed'],
      default: 'Pending'
    },
    transactionReference: { type: String, default: '' },
    adminRemarks: { type: String, default: '' },
    processedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReferralPayoutRequest', referralPayoutRequestSchema);
