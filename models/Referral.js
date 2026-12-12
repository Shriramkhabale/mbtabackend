const mongoose = require('mongoose');

const referralSchema = new mongoose.Schema(
  {
    referralId: { type: String, required: true, unique: true, index: true },
    referrerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    referrerUserId: { type: String, required: true },
    inviteeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    inviteeUserId: { type: String, default: '' },
    inviteeName: { type: String, default: '' },
    inviteeMobile: { type: String, default: '' },
    referralType: { type: String, enum: ['B2B', 'B2C'], required: true },
    codeUsed: { type: String, required: true },
    attributionSource: { type: String, default: 'referral_link' },
    attributedAt: { type: Date, default: Date.now },
    registrationStatus: { type: String, enum: ['Pending', 'Registered'], default: 'Registered' },
    kycStatus: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
    qualifyingMilestone: { type: String, default: 'Registered' },
    status: {
      type: String,
      enum: ['Pending', 'Active', 'Eligible', 'Approved', 'Paid', 'Reversed', 'Flagged'],
      default: 'Pending'
    },
    flagReason: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Referral', referralSchema);
