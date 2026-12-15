const mongoose = require('mongoose');

const slideBannerSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    masterFile: { type: String, required: true },
    personalisation: {
      logo: {
        enabled: { type: Boolean, default: true },
        x: { type: Number, default: 5 },
        y: { type: Number, default: 5 },
        width: { type: Number, default: 15 },
        height: { type: Number, default: 15 }
      },
      shopName: {
        enabled: { type: Boolean, default: true },
        x: { type: Number, default: 5 },
        y: { type: Number, default: 82 },
        fontSize: { type: Number, default: 28 },
        color: { type: String, default: '#0f172a' }
      },
      shopAddress: {
        enabled: { type: Boolean, default: true },
        x: { type: Number, default: 5 },
        y: { type: Number, default: 88 },
        fontSize: { type: Number, default: 18 },
        color: { type: String, default: '#334155' }
      },
      mobile: {
        enabled: { type: Boolean, default: true },
        x: { type: Number, default: 5 },
        y: { type: Number, default: 93 },
        fontSize: { type: Number, default: 20 },
        color: { type: String, default: '#ea580c' }
      }
    },
    outputSizes: [
      {
        label: { type: String },
        width: { type: Number },
        height: { type: Number }
      }
    ],
    price: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    visibility: { type: String, enum: ['all', 'selected'], default: 'all' },
    allowedRetailers: [{ type: String }]
  },
  { timestamps: true }
);

module.exports = mongoose.model('SlideBanner', slideBannerSchema);
