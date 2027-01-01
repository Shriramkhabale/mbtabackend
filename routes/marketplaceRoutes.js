const express = require('express');
const router = express.Router();
const MarketplaceCategory = require('../models/MarketplaceCategory');
const MarketplaceProduct = require('../models/MarketplaceProduct');
const MarketplaceOrder = require('../models/MarketplaceOrder');
const MarketplaceSellRequest = require('../models/MarketplaceSellRequest');
const { MarketplaceBanner, MarketplaceInventoryLog, MarketplaceCommissionRule } = require('../models/MarketplaceExtras');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { verifySessionToken } = require('../utils/sessionToken');
const { memoryUpload, uploadBufferToGridFS } = require('../utils/gridfsStorage');

const upload = memoryUpload({ maxSizeBytes: 15 * 1024 * 1024 });

const authenticateRetailer = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    let user = null;
    if (token) {
      const decoded = verifySessionToken(token);
      if (decoded && decoded.userId) {
        user = await User.findOne({ userId: decoded.userId, role: 'retailer', status: 'Approved' });
      }
    }
    if (!user && req.headers['x-user-id']) {
      user = await User.findOne({ userId: req.headers['x-user-id'], role: 'retailer', status: 'Approved' });
    }
    if (!user) return res.status(401).json({ success: false, message: 'Unauthorized retailer access.' });
    req.retailer = user;
    next();
  } catch {
    return res.status(401).json({ success: false, message: 'Authentication failed.' });
  }
};

const ensureDefaultCategories = async () => {
  const count = await MarketplaceCategory.countDocuments();
  if (count === 0) {
    await MarketplaceCategory.insertMany([
      { name: 'Print & Stationery', icon: '🖨️', subcategories: ['Paper', 'Ink & Toner', 'ID Cards & Lanyards'] },
      { name: 'Office Supplies', icon: '🗂️', subcategories: ['Files & Folders', 'Stamps', 'Desk Accessories'] },
      { name: 'IT & Accessories', icon: '💻', subcategories: ['Biometric Devices', 'Printers & Scanners', 'Cables & USB'] },
      { name: 'Travel & Support', icon: '🧳', subcategories: ['Travel Kits', 'Luggage Tags', 'Umrah / Hajj Kits'] },
      { name: 'Other / Custom', icon: '📦', subcategories: ['General', 'Digital Templates'] },
    ]);
  }
};

// Public/Retailer: Banners & Categories & Products
router.get('/banners', async (_req, res) => {
  try {
    const banners = await MarketplaceBanner.find({ isActive: true }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: banners });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load banners.' });
  }
});

router.get('/categories', async (_req, res) => {
  try {
    await ensureDefaultCategories();
    const categories = await MarketplaceCategory.find({ isActive: true }).sort({ name: 1 }).lean();
    return res.json({ success: true, data: categories });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load categories.' });
  }
});

router.get('/products', async (req, res) => {
  try {
    const { search, category, subcategory, sort, inStockOnly } = req.query;
    const filter = { isActive: true, approvalStatus: 'Approved' };
    if (category && category !== 'All') filter.categoryName = category;
    if (subcategory && subcategory !== 'All') filter.subcategoryName = subcategory;
    if (inStockOnly === 'true') filter.stock = { $gt: 0 };
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [{ title: regex }, { description: regex }, { categoryName: regex }, { sku: regex }];
    }

    let sortObj = { isFeatured: -1, createdAt: -1 };
    if (sort === 'price_asc') sortObj = { sellingPrice: 1 };
    else if (sort === 'price_desc') sortObj = { sellingPrice: -1 };
    else if (sort === 'newest') sortObj = { createdAt: -1 };

    const products = await MarketplaceProduct.find(filter).sort(sortObj).lean();
    return res.json({ success: true, data: products });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load products.' });
  }
});

router.get('/products/:id', async (req, res) => {
  try {
    const product = await MarketplaceProduct.findOne({
      _id: req.params.id,
      isActive: true,
      approvalStatus: 'Approved',
    }).lean();
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    const related = await MarketplaceProduct.find({
      _id: { $ne: product._id },
      categoryName: product.categoryName,
      isActive: true,
      approvalStatus: 'Approved',
    })
      .limit(4)
      .lean();
    return res.json({ success: true, data: product, related });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load product.' });
  }
});

// Retailer: Checkout (Server-side price, stock & Wallet deduction)
router.post('/orders/checkout', authenticateRetailer, async (req, res) => {
  try {
    const { items, deliveryAddress, paymentMethod } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart is empty.' });
    }
    if (!deliveryAddress || !String(deliveryAddress).trim()) {
      return res.status(400).json({ success: false, message: 'Delivery address is required.' });
    }

    let subtotal = 0;
    let discountTotal = 0;
    const verifiedItems = [];

    for (const item of items) {
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty < 1) {
        return res.status(400).json({ success: false, message: 'Invalid item quantity.' });
      }
      const prod = await MarketplaceProduct.findOne({
        _id: item.productId,
        isActive: true,
        approvalStatus: 'Approved',
      });
      if (!prod) {
        return res.status(404).json({ success: false, message: 'One of the products is no longer available.' });
      }
      if (prod.stock < qty) {
        return res.status(400).json({ success: false, message: `Insufficient stock for ${prod.title}. Available: ${prod.stock}` });
      }
      const unitPrice = Number(prod.sellingPrice || 0);
      const disc = Number(prod.discount || 0);
      const effectiveUnit = Math.max(0, unitPrice - disc);
      const lineTotal = effectiveUnit * qty;
      let itemCommission = 0;
      if (prod.sellerType === 'RETAILER') {
        const cType = prod.commissionType === 'fixed' ? 'fixed' : 'percentage';
        const cVal = Number(prod.commissionValue || 0);
        const perUnitComm = cType === 'fixed' ? Math.min(cVal, effectiveUnit) : Number(((effectiveUnit * cVal) / 100).toFixed(2));
        itemCommission = Number((perUnitComm * qty).toFixed(2));
      }
      const itemRetailerPayout = Number(Math.max(0, lineTotal - itemCommission).toFixed(2));

      subtotal += unitPrice * qty;
      discountTotal += disc * qty;
      verifiedItems.push({
        productId: prod._id,
        title: prod.title,
        sku: prod.sku || '',
        quantity: qty,
        unitPrice,
        discount: disc,
        lineTotal,
        sellerType: prod.sellerType,
        sellerUserId: prod.sellerUserId,
        adminCommissionAmount: itemCommission,
        retailerPayout: itemRetailerPayout,
      });
    }

    const finalAmount = Math.max(0, subtotal - discountTotal);
    const retailer = await User.findById(req.retailer._id);
    if (!retailer) return res.status(404).json({ success: false, message: 'Retailer not found.' });

    const balanceBefore = Number(retailer.walletBalance || 0);
    if (balanceBefore < finalAmount) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Available: ₹${balanceBefore.toFixed(2)}, Required: ₹${finalAmount.toFixed(2)}.`,
      });
    }

    for (const vi of verifiedItems) {
      const updatedProd = await MarketplaceProduct.findOneAndUpdate(
        { _id: vi.productId, stock: { $gte: vi.quantity } },
        { $inc: { stock: -vi.quantity } },
        { new: true }
      );
      if (!updatedProd) {
        return res.status(409).json({ success: false, message: `Stock changed for ${vi.title}. Please retry.` });
      }
      await MarketplaceInventoryLog.create({
        productId: vi.productId,
        productTitle: vi.title,
        changeQty: -vi.quantity,
        previousStock: updatedProd.stock + vi.quantity,
        newStock: updatedProd.stock,
        reason: 'Order Checkout',
        updatedBy: retailer.userId,
      });
    }

    const balanceAfter = balanceBefore - finalAmount;
    const referenceNumber = `MKTPAY${Date.now()}`;
    retailer.walletBalance = balanceAfter;
    await retailer.save();

    const orderId = `ORD${Date.now().toString().slice(-8)}`;
    await WalletTransaction.create({
      userId: retailer.userId,
      transactionType: 'Debit',
      amount: finalAmount,
      balanceBefore,
      balanceAfter,
      description: `Marketplace Order ${orderId}`,
      referenceNumber,
      status: 'Success',
    });

    const order = await MarketplaceOrder.create({
      orderId,
      retailerId: retailer._id,
      userId: retailer.userId,
      retailerName: retailer.name || retailer.shopName || retailer.userId,
      retailerMobile: retailer.mobile || '',
      items: verifiedItems,
      subtotal,
      discountTotal,
      shippingCharge: 0,
      taxAmount: 0,
      finalAmount,
      paymentMethod: paymentMethod || 'Wallet',
      paymentStatus: 'Paid',
      paymentReference: referenceNumber,
      orderStatus: 'Payment Confirmed',
      deliveryAddress: String(deliveryAddress).trim(),
      updates: [{ status: 'Payment Confirmed', remark: `Paid ₹${finalAmount.toFixed(2)} via Wallet.`, updatedBy: retailer.userId }],
    });

    return res.status(201).json({
      success: true,
      message: `Order ${orderId} placed successfully!`,
      data: order,
      walletBalance: balanceAfter,
    });
  } catch (err) {
    console.error('Marketplace checkout error:', err);
    return res.status(500).json({ success: false, message: 'Checkout failed.' });
  }
});

router.get('/orders/my', authenticateRetailer, async (req, res) => {
  try {
    const orders = await MarketplaceOrder.find({ userId: req.retailer.userId }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: orders });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load orders.' });
  }
});

// Retailer: Sell With Us (Submit Product Listing Request)
router.post('/sell-requests', authenticateRetailer, (req, res) => {
  upload.array('images', 8)(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Image upload failed.' });
    try {
      const { productName, category, subcategory, description, specifications, expectedPrice, stock, contactDetails, remarks } = req.body;
      if (!productName || !category || !expectedPrice || !stock || !contactDetails) {
        return res.status(400).json({ success: false, message: 'Please fill all required product fields.' });
      }
      const requestId = `SREQ${Date.now().toString().slice(-8)}`;
      const imageIds = await Promise.all(
        (req.files || []).map((f) =>
          uploadBufferToGridFS(f.buffer, {
            filename: f.originalname,
            contentType: f.mimetype,
            metadata: { module: 'marketplace', role: 'sell-request', userId: req.retailer.userId },
          })
        )
      );
      const images = imageIds.map((id) => `/api/files/${id}`);

      const doc = await MarketplaceSellRequest.create({
        requestId,
        retailerId: req.retailer._id,
        userId: req.retailer.userId,
        retailerName: req.retailer.name || req.retailer.shopName || req.retailer.userId,
        productName: String(productName).trim(),
        category: String(category).trim(),
        subcategory: subcategory ? String(subcategory).trim() : '',
        description: description ? String(description).trim() : '',
        specifications: specifications ? String(specifications).trim() : '',
        images,
        expectedPrice: Number(expectedPrice),
        stock: Number(stock),
        contactDetails: String(contactDetails).trim(),
        remarks: remarks ? String(remarks).trim() : '',
        status: 'Pending Review',
      });

      return res.status(201).json({ success: true, message: `Sell request ${requestId} submitted for Admin approval.`, data: doc });
    } catch (error) {
      console.error('Sell request submit error:', error);
      return res.status(500).json({ success: false, message: 'Failed to submit sell request.' });
    }
  });
});

router.get('/sell-requests/my', authenticateRetailer, async (req, res) => {
  try {
    const list = await MarketplaceSellRequest.find({ userId: req.retailer.userId }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: list });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load sell requests.' });
  }
});

// Retailer: My Earnings from settled paid orders
router.get('/earnings/my', authenticateRetailer, async (req, res) => {
  try {
    const orders = await MarketplaceOrder.find({
      paymentStatus: 'Paid',
      orderStatus: { $nin: ['Cancelled', 'Refunded', 'Refund Pending'] },
      'items.sellerUserId': req.retailer.userId,
    })
      .sort({ createdAt: -1 })
      .lean();

    let grossSales = 0;
    let totalCommission = 0;
    let netEarnings = 0;
    const transactions = [];

    for (const o of orders) {
      for (const it of o.items || []) {
        if (it.sellerUserId !== req.retailer.userId) continue;
        const gross = Number(it.lineTotal || 0);
        const comm = Number(it.adminCommissionAmount || 0);
        const payout = Number(it.retailerPayout !== undefined ? it.retailerPayout : Math.max(0, gross - comm));
        grossSales += gross;
        totalCommission += comm;
        netEarnings += payout;
        transactions.push({
          orderId: o.orderId,
          orderDate: o.createdAt,
          orderStatus: o.orderStatus,
          paymentStatus: o.paymentStatus,
          productTitle: it.title,
          quantity: it.quantity,
          grossAmount: gross,
          adminCommission: comm,
          retailerPayout: payout,
        });
      }
    }

    return res.json({
      success: true,
      data: {
        grossSales: Number(grossSales.toFixed(2)),
        totalCommission: Number(totalCommission.toFixed(2)),
        netEarnings: Number(netEarnings.toFixed(2)),
        transactions,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message || 'Failed to load earnings.' });
  }
});

const authenticateAdmin = async (req, res, next) => {
  try {
    const authorization = req.get('authorization') || '';
    if (authorization) {
      const match = /^Bearer\s+(.+)$/i.exec(authorization);
      const session = match && verifySessionToken(match[1], ['admin', 'retailer', 'staff']);
      if (!session) {
        return res.status(401).json({ success: false, message: 'Admin authentication required.' });
      }
      if (session.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Admin access required.' });
      }
      req.admin = session;
      return next();
    }

    const headerUserId = (req.get('x-user-id') || '').trim();
    if (!headerUserId) {
      return res.status(401).json({ success: false, message: 'Admin authentication required.' });
    }
    const adminUser = await User.findOne({ userId: headerUserId, role: 'admin' }).select('userId role').lean();
    if (!adminUser) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    req.admin = adminUser;
    return next();
  } catch (err) {
    return next(err);
  }
};

router.use('/admin', authenticateAdmin);

// Admin: Dashboard Stats
router.get('/admin/stats', async (_req, res) => {
  try {
    const [totalProducts, activeProducts, lowStockProducts, pendingSellRequests, rejectedProducts, totalOrders, pendingOrders, paidOrders] =
      await Promise.all([
        MarketplaceProduct.countDocuments(),
        MarketplaceProduct.countDocuments({ isActive: true, approvalStatus: 'Approved' }),
        MarketplaceProduct.countDocuments({ $expr: { $lte: ['$stock', '$minStockLevel'] } }),
        MarketplaceSellRequest.countDocuments({ status: 'Pending Review' }),
        MarketplaceSellRequest.countDocuments({ status: 'Rejected' }),
        MarketplaceOrder.countDocuments(),
        MarketplaceOrder.countDocuments({ orderStatus: { $in: ['Pending Payment', 'Payment Confirmed', 'Processing', 'Packed'] } }),
        MarketplaceOrder.find({ paymentStatus: 'Paid', orderStatus: { $nin: ['Cancelled', 'Refunded', 'Refund Pending'] } }).select('finalAmount items').lean(),
      ]);
    const totalRevenue = paidOrders.reduce((sum, o) => sum + Number(o.finalAmount || 0), 0);
    const totalCommissionEarned = paidOrders.reduce(
      (sum, o) => sum + (o.items || []).reduce((s, it) => s + Number(it.adminCommissionAmount || 0), 0),
      0
    );
    return res.json({
      success: true,
      data: {
        totalProducts,
        activeProducts,
        lowStockProducts,
        pendingSellRequests,
        rejectedProducts,
        totalOrders,
        pendingOrders,
        totalRevenue: Number(totalRevenue.toFixed(2)),
        totalCommissionEarned: Number(totalCommissionEarned.toFixed(2)),
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load stats.' });
  }
});

// Admin: Categories CRUD
router.get('/admin/categories', async (_req, res) => {
  await ensureDefaultCategories();
  const list = await MarketplaceCategory.find().sort({ name: 1 }).lean();
  res.json({ success: true, data: list });
});

router.post('/admin/categories', async (req, res) => {
  try {
    const { name, icon, subcategories } = req.body;
    const subs = Array.isArray(subcategories)
      ? subcategories
      : String(subcategories || '').split(',').map((s) => s.trim()).filter(Boolean);
    const cat = await MarketplaceCategory.create({ name: String(name).trim(), icon: icon || '🛍️', subcategories: subs });
    res.status(201).json({ success: true, data: cat });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message || 'Failed to create category.' });
  }
});

router.delete('/admin/categories/:id', async (req, res) => {
  await MarketplaceCategory.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// Admin: Products CRUD
router.get('/admin/products', async (_req, res) => {
  const list = await MarketplaceProduct.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: list });
});

router.post('/admin/products', (req, res) => {
  upload.array('images', 8)(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    try {
      const { title, sku, categoryName, subcategoryName, description, specifications, purchasePrice, sellingPrice, discount, stock, minStockLevel, isFeatured, isActive } = req.body;
      const imageIds = await Promise.all(
        (req.files || []).map((f) =>
          uploadBufferToGridFS(f.buffer, {
            filename: f.originalname,
            contentType: f.mimetype,
            metadata: { module: 'marketplace', role: 'product' },
          })
        )
      );
      const images = imageIds.map((id) => `/api/files/${id}`);
      const prod = await MarketplaceProduct.create({
        sellerType: 'ADMIN',
        sellerUserId: 'ADMIN',
        sellerName: 'MB Mitra',
        title: String(title).trim(),
        sku: sku || '',
        categoryName,
        subcategoryName: subcategoryName || '',
        description: description || '',
        specifications: specifications || '',
        images,
        purchasePrice: Number(purchasePrice || 0),
        sellingPrice: Number(sellingPrice || 0),
        discount: Number(discount || 0),
        stock: Number(stock || 0),
        minStockLevel: Number(minStockLevel || 5),
        isFeatured: isFeatured === 'true' || isFeatured === true,
        isActive: isActive !== 'false' && isActive !== false,
        approvalStatus: 'Approved',
      });
      res.status(201).json({ success: true, data: prod });
    } catch (error) {
      res.status(400).json({ success: false, message: error.message || 'Failed to create product.' });
    }
  });
});

router.put('/admin/products/:id', async (req, res) => {
  try {
    const allowedFields = [
      'title', 'sku', 'categoryName', 'subcategoryName', 'description', 'specifications',
      'purchasePrice', 'sellingPrice', 'discount', 'stock', 'minStockLevel', 'isFeatured', 'isActive'
    ];
    const numericFields = new Set(['purchasePrice', 'sellingPrice', 'discount', 'stock', 'minStockLevel']);
    const booleanFields = new Set(['isFeatured', 'isActive']);
    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] === undefined) continue;
      if (numericFields.has(field)) {
        const value = Number(req.body[field]);
        if (!Number.isFinite(value) || value < 0) {
          return res.status(400).json({ success: false, message: `${field} must be a non-negative number.` });
        }
        updates[field] = value;
      } else if (booleanFields.has(field)) {
        if (typeof req.body[field] === 'boolean') {
          updates[field] = req.body[field];
        } else if (req.body[field] === 'true' || req.body[field] === 'false') {
          updates[field] = req.body[field] === 'true';
        } else {
          return res.status(400).json({ success: false, message: `${field} must be true or false.` });
        }
      } else if (typeof req.body[field] === 'string') {
        updates[field] = req.body[field].trim();
      } else {
        return res.status(400).json({ success: false, message: `${field} must be text.` });
      }
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({ success: false, message: 'At least one product field is required.' });
    }

    const updated = await MarketplaceProduct.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true
    });
    if (!updated) return res.status(404).json({ success: false, message: 'Product not found.' });
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || 'Failed to update product.' });
  }
});

router.delete('/admin/products/:id', async (req, res) => {
  await MarketplaceProduct.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

// Admin: Sell Requests Review
router.get('/admin/sell-requests', async (_req, res) => {
  const list = await MarketplaceSellRequest.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: list });
});

router.post('/admin/sell-requests/:id/review', async (req, res) => {
  try {
    const { action, adminRemarks, finalListingPrice, commissionType, commissionValue, stock } = req.body;
    const sr = await MarketplaceSellRequest.findById(req.params.id);
    if (!sr) return res.status(404).json({ success: false, message: 'Sell request not found.' });

    sr.adminRemarks = adminRemarks || '';
    if (action === 'approve') {
      if (sr.publishedProductId) {
        return res.status(409).json({ success: false, message: 'This sell request has already been published.' });
      }
      const priceInput = finalListingPrice === undefined || finalListingPrice === ''
        ? sr.expectedPrice
        : finalListingPrice;
      const price = Number(priceInput);
      const qty = Number(stock !== undefined ? stock : sr.stock);
      const cType = commissionType === undefined || commissionType === 'percentage'
        ? 'percentage'
        : commissionType;
      const cVal = Number(commissionValue || 0);

      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty < 0 ||
          !Number.isFinite(cVal) || cVal < 0 || !['percentage', 'fixed'].includes(cType)) {
        return res.status(400).json({ success: false, message: 'Invalid price, stock, or commission value.' });
      }
      if (cType === 'percentage' && cVal > 100) {
        return res.status(400).json({ success: false, message: 'Percentage commission cannot exceed 100%.' });
      }

      const adminCommissionAmount = cType === 'fixed'
        ? Math.min(cVal, price)
        : Number(((price * cVal) / 100).toFixed(2));
      const retailerPayout = Number(Math.max(0, price - adminCommissionAmount).toFixed(2));
      sr.finalListingPrice = price;
      sr.commissionType = cType;
      sr.commissionValue = cVal;
      sr.adminCommissionAmount = adminCommissionAmount;
      sr.retailerPayout = retailerPayout;
      sr.status = 'Published';

      const prod = await MarketplaceProduct.create({
        sellerType: 'RETAILER',
        sellerId: sr.retailerId,
        sellerUserId: sr.userId,
        sellerName: sr.retailerName,
        title: sr.productName,
        categoryName: sr.category,
        subcategoryName: sr.subcategory,
        description: sr.description,
        specifications: sr.specifications,
        images: sr.images,
        sellingPrice: price,
        commissionType: cType,
        commissionValue: cVal,
        adminCommissionAmount,
        retailerPayout,
        stock: qty,
        isActive: true,
        approvalStatus: 'Approved',
      });
      sr.publishedProductId = prod._id;
    } else if (action === 'reject') {
      sr.status = 'Rejected';
    } else if (action === 'changes') {
      sr.status = 'Changes Requested';
    } else if (action === 'info') {
      sr.status = 'Additional Information Required';
    } else {
      return res.status(400).json({ success: false, message: 'Select a valid review action.' });
    }
    await sr.save();
    res.json({ success: true, data: sr });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Review failed.' });
  }
});

// Admin: Orders Management
router.get('/admin/orders', async (_req, res) => {
  const list = await MarketplaceOrder.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: list });
});

router.put('/admin/orders/:id/status', async (req, res) => {
  try {
    const { orderStatus, courierName, trackingId, remark } = req.body;
    const order = await MarketplaceOrder.findById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    if (orderStatus) order.orderStatus = orderStatus;
    if (courierName !== undefined) order.courierName = courierName;
    if (trackingId !== undefined) order.trackingId = trackingId;
    order.updates.push({ status: order.orderStatus, remark: remark || `Updated to ${order.orderStatus}`, updatedBy: 'Admin' });
    await order.save();
    res.json({ success: true, data: order });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to update order.' });
  }
});

// Admin: Inventory & Commissions & Banners
router.get('/admin/inventory', async (_req, res) => {
  const logs = await MarketplaceInventoryLog.find().sort({ createdAt: -1 }).limit(100).lean();
  res.json({ success: true, data: logs });
});

router.get('/admin/commissions', async (_req, res) => {
  const rules = await MarketplaceCommissionRule.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: rules });
});

router.post('/admin/commissions', async (req, res) => {
  const rule = await MarketplaceCommissionRule.create(req.body);
  res.status(201).json({ success: true, data: rule });
});

router.delete('/admin/commissions/:id', async (req, res) => {
  await MarketplaceCommissionRule.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

router.get('/admin/banners', async (_req, res) => {
  const list = await MarketplaceBanner.find().sort({ createdAt: -1 }).lean();
  res.json({ success: true, data: list });
});

router.post('/admin/banners', (req, res) => {
  upload.single('image')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    const bannerId = req.file
      ? await uploadBufferToGridFS(req.file.buffer, {
          filename: req.file.originalname,
          contentType: req.file.mimetype,
          metadata: { module: 'marketplace', role: 'banner' },
        })
      : '';
    const banner = await MarketplaceBanner.create({
      title: req.body.title || 'Offer',
      subtitle: req.body.subtitle || '',
      targetCategory: req.body.targetCategory || '',
      image: bannerId ? `/api/files/${bannerId}` : '',
      isActive: true,
    });
    res.status(201).json({ success: true, data: banner });
  });
});

router.delete('/admin/banners/:id', async (req, res) => {
  await MarketplaceBanner.findByIdAndDelete(req.params.id);
  res.json({ success: true });
});

module.exports = router;
