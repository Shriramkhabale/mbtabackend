const mongoose = require('mongoose');

const bannerDownloadSchema = new mongoose.Schema(
  {
    bannerId: { type: mongoose.Schema.Types.ObjectId, ref: 'SlideBanner', required: true, index: true },
    bannerTitle: { type: String, required: true },
    category: { type: String, default: '' },
    retailerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userId: { type: String, required: true },
    retailerName: { type: String, default: '' },
    format: { type: String, enum: ['JPG', 'PDF'], required: true },
    outputSize: { type: String, required: true },
    amountPaid: { type: Number, default: 0 },
    paymentStatus: { type: String, enum: ['Free', 'Paid'], default: 'Free' },
    paymentReference: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('BannerDownload', bannerDownloadSchema);
