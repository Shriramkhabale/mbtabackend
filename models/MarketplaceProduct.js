const mongoose = require('mongoose');

const marketplaceProductSchema = new mongoose.Schema(
  {
    sellerType: { type: String, enum: ['ADMIN', 'RETAILER'], default: 'ADMIN' },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    sellerUserId: { type: String, default: 'ADMIN', trim: true },
    sellerName: { type: String, default: 'MB Mitra', trim: true },
    title: { type: String, required: true, trim: true },
    sku: { type: String, default: '', trim: true },
    categoryName: { type: String, required: true, trim: true },
    subcategoryName: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    specifications: { type: String, default: '', trim: true },
    images: [{ type: String }],
    purchasePrice: { type: Number, default: 0, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    commissionType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
    commissionValue: { type: Number, default: 0, min: 0 },
    adminCommissionAmount: { type: Number, default: 0, min: 0 },
    retailerPayout: { type: Number, default: 0, min: 0 },
    stock: { type: Number, default: 0, min: 0 },
    minStockLevel: { type: Number, default: 5, min: 0 },
    isFeatured: { type: Boolean, default: false },
    isDigital: { type: Boolean, default: false },
    digitalFileUrl: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    approvalStatus: {
      type: String,
      enum: ['Approved', 'Pending Review', 'Rejected', 'Changes Requested'],
      default: 'Approved',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('MarketplaceProduct', marketplaceProductSchema);
