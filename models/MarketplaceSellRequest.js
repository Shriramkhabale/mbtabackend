const mongoose = require('mongoose');

const marketplaceSellRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true, trim: true },
    retailerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userId: { type: String, required: true, trim: true },
    retailerName: { type: String, default: '', trim: true },
    productName: { type: String, required: true, trim: true },
    category: { type: String, required: true, trim: true },
    subcategory: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    specifications: { type: String, default: '', trim: true },
    images: [{ type: String }],
    expectedPrice: { type: Number, required: true, min: 0 },
    stock: { type: Number, required: true, min: 1 },
    contactDetails: { type: String, required: true, trim: true },
    remarks: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: [
        'Pending Review',
        'Under Review',
        'Approved',
        'Rejected',
        'Changes Requested',
        'Additional Information Required',
        'Published',
        'Unpublished'
      ],
      default: 'Pending Review',
    },
    adminRemarks: { type: String, default: '', trim: true },
    finalListingPrice: { type: Number, default: 0 },
    commissionType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
    commissionValue: { type: Number, default: 0, min: 0 },
    adminCommissionAmount: { type: Number, default: 0, min: 0 },
    retailerPayout: { type: Number, default: 0, min: 0 },
    publishedProductId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketplaceProduct', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('MarketplaceSellRequest', marketplaceSellRequestSchema);
