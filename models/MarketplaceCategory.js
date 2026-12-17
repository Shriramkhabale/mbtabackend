const mongoose = require('mongoose');

const marketplaceCategorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    subcategories: [{ type: String, trim: true }],
    icon: { type: String, default: '🛍️' },
    image: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('MarketplaceCategory', marketplaceCategorySchema);
