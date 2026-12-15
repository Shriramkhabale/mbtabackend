const mongoose = require('mongoose');

const commissionRuleSchema = new mongoose.Schema(
  {
    ruleName: { type: String, required: true, trim: true },
    referralType: { type: String, enum: ['B2B', 'B2C'], required: true },
    commissionType: { type: String, enum: ['Fixed', 'Percentage'], default: 'Fixed' },
    commissionValue: { type: Number, required: true, min: 0 },
    eligibilityEvent: { type: String, default: 'First Qualifying Transaction' },
    eligibleServices: { type: String, default: 'All Eligible Services' },
    minTransactionValue: { type: Number, default: 0, min: 0 },
    maxCap: { type: Number, default: 0, min: 0 },
    validityDays: { type: Number, default: 30 },
    attributionPolicy: { type: String, enum: ['First-Click', 'Last-Click'], default: 'First-Click' },
    settlementDays: { type: Number, default: 7 },
    effectiveStart: { type: Date, default: Date.now },
    effectiveEnd: { type: Date, default: null },
    reversalConditions: { type: String, default: 'Refund, chargeback, or duplicate/fraudulent account' },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('CommissionRule', commissionRuleSchema);
