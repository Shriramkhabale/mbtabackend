const mongoose = require('mongoose');

const retailerMyLinkSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, trim: true, index: true },
    title: { type: String, required: true, trim: true },
    category: { type: String, default: 'link', trim: true },
    url: { type: String, required: true, trim: true },
    icon: { type: String, default: '🔗' },
    imgData: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('RetailerMyLink', retailerMyLinkSchema);
