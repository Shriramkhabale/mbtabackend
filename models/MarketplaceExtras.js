const mongoose = require('mongoose');

const bannerSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, default: '', trim: true },
    image: { type: String, default: '' },
    targetCategory: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const inventoryLogSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketplaceProduct', required: true },
    productTitle: { type: String, required: true },
    changeQty: { type: Number, required: true },
    previousStock: { type: Number, required: true },
    newStock: { type: Number, required: true },
    reason: { type: String, default: '' },
    updatedBy: { type: String, default: 'System' },
  },
  { timestamps: true }
);

const commissionRuleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    categoryName: { type: String, default: 'All', trim: true },
    commissionType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
    commissionValue: { type: Number, required: true, min: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = {
  MarketplaceBanner: mongoose.model('MarketplaceBanner', bannerSchema),
  MarketplaceInventoryLog: mongoose.model('MarketplaceInventoryLog', inventoryLogSchema),
  MarketplaceCommissionRule: mongoose.model('MarketplaceCommissionRule', commissionRuleSchema),
};
