const mongoose = require('mongoose');

const referralAuditLogSchema = new mongoose.Schema(
  {
    actorId: { type: String, required: true },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    reason: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReferralAuditLog', referralAuditLogSchema);
