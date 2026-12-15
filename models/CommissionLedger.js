const mongoose = require('mongoose');

const commissionLedgerSchema = new mongoose.Schema(
  {
    ledgerId: { type: String, required: true, unique: true, index: true },
    referrerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    referrerUserId: { type: String, required: true },
    referralId: { type: mongoose.Schema.Types.ObjectId, ref: 'Referral', required: true },
    ruleId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommissionRule', default: null },
    ruleName: { type: String, default: '' },
    referralType: { type: String, enum: ['B2B', 'B2C'], required: true },
    qualifyingEvent: { type: String, default: '' },
    amount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Paid', 'Reversed', 'Hold', 'Rejected'],
      default: 'Pending'
    },
    idempotencyKey: { type: String, required: true, unique: true, index: true },
    reversalReason: { type: String, default: '' },
    adminId: { type: String, default: '' },
    approvedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('CommissionLedger', commissionLedgerSchema);
