const mongoose = require('mongoose');

const referralCodeSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    userId: { type: String, required: true, unique: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ReferralCode', referralCodeSchema);
