const mongoose = require('mongoose');

const marketplaceOrderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, trim: true },
    retailerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userId: { type: String, required: true, trim: true },
    retailerName: { type: String, default: '', trim: true },
    retailerMobile: { type: String, default: '', trim: true },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'MarketplaceProduct', required: true },
        title: { type: String, required: true },
        sku: { type: String, default: '' },
        quantity: { type: Number, required: true, min: 1 },
        unitPrice: { type: Number, required: true, min: 0 },
        discount: { type: Number, default: 0 },
        lineTotal: { type: Number, required: true, min: 0 },
        sellerType: { type: String, default: 'ADMIN' },
        sellerUserId: { type: String, default: 'ADMIN' },
        adminCommissionAmount: { type: Number, default: 0, min: 0 },
        retailerPayout: { type: Number, default: 0, min: 0 },
      },
    ],
    subtotal: { type: Number, required: true, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    shippingCharge: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    finalAmount: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: ['Wallet', 'Online'], default: 'Wallet' },
    paymentStatus: { type: String, enum: ['Pending', 'Paid', 'Refunded'], default: 'Pending' },
    paymentReference: { type: String, default: '' },
    orderStatus: {
      type: String,
      enum: [
        'Pending Payment',
        'Payment Confirmed',
        'Processing',
        'Packed',
        'Dispatched',
        'Shipped',
        'Delivered',
        'Cancelled',
        'Refund Pending',
        'Refunded',
      ],
      default: 'Pending Payment',
    },
    deliveryAddress: { type: String, required: true, trim: true },
    courierName: { type: String, default: '', trim: true },
    trackingId: { type: String, default: '', trim: true },
    updates: [
      {
        status: { type: String, required: true },
        remark: { type: String, default: '' },
        updatedBy: { type: String, default: 'System' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('MarketplaceOrder', marketplaceOrderSchema);
