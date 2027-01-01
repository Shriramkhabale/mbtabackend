const mongoose = require('mongoose');

// ---------------------------------------------------------------------------
// 1. Per-retailer Billing Configuration (Opening Balance, Account Openings,
//    Custom Fields, Privacy Preference)
// ---------------------------------------------------------------------------
const customFieldDefSchema = new mongoose.Schema({
  fieldKey: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  type: { type: String, enum: ['text', 'number', 'select', 'date', 'textarea'], default: 'text' },
  options: { type: [String], default: [] },
  placeholder: { type: String, default: '' },
  required: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  order: { type: Number, default: 0 }
}, { _id: true });

const accountOpeningSchema = new mongoose.Schema({
  accountId: { type: String, required: true, trim: true },
  accountKind: { type: String, enum: ['bank', 'wallet'], default: 'bank' },
  openingBalance: { type: Number, default: 0 }
}, { _id: false });

const crmBillingConfigSchema = new mongoose.Schema({
  retailerId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  openingCashBalance: {
    type: Number,
    default: 0
  },
  openingBalanceDate: {
    type: Date,
    default: () => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return d;
    }
  },
  accountOpeningBalances: {
    type: [accountOpeningSchema],
    default: []
  },
  customFields: {
    type: [customFieldDefSchema],
    default: []
  },
  blurBalancesByDefault: {
    type: Boolean,
    default: false
  },
  defaultCustomerName: {
    type: String,
    default: 'As a Customer',
    trim: true
  }
}, {
  timestamps: true
});

// ---------------------------------------------------------------------------
// 2. Dynamic Work Categories (PAN, Passport, Xerox, Bus/Flight Booking, etc.)
// ---------------------------------------------------------------------------
const crmWorkCategorySchema = new mongoose.Schema({
  retailerId: {
    type: String,
    required: true,
    index: true,
    trim: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  icon: {
    type: String,
    default: '💼',
    trim: true
  },
  color: {
    type: String,
    default: '#ea580c',
    trim: true
  },
  // Links to read-only Profile / Tab rate chart key (e.g. 'epan_kyc', 'manual_new_pan')
  rateChartKey: {
    type: String,
    default: '',
    trim: true
  },
  defaultCharge: {
    type: Number,
    default: 0,
    min: 0
  },
  costFee: {
    type: Number,
    default: 0,
    min: 0
  },
  isGstApplicable: {
    type: Boolean,
    default: false
  },
  defaultGstRate: {
    type: Number,
    default: 18,
    min: 0,
    max: 100
  },
  description: {
    type: String,
    default: '',
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  order: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

crmWorkCategorySchema.index({ retailerId: 1, name: 1 });

// ---------------------------------------------------------------------------
// 3. Connected Wallets (BHIM, PhonePe, Paytm, GPay, etc.)
//    Bank accounts continue to be read from the existing BankAccount model.
// ---------------------------------------------------------------------------
const crmWalletAccountSchema = new mongoose.Schema({
  walletId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  retailerId: {
    type: String,
    required: true,
    index: true,
    trim: true
  },
  walletName: {
    type: String,
    required: true,
    trim: true
  },
  provider: {
    type: String,
    default: 'BHIM',
    trim: true
  },
  upiIdOrHandle: {
    type: String,
    default: '',
    trim: true
  },
  openingBalance: {
    type: Number,
    default: 0
  },
  color: {
    type: String,
    default: '#0d9488',
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  isDeleted: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// ---------------------------------------------------------------------------
// 4. Fast Entry / Cash Book Entries (Google Form-style 2–3s entry flow)
// ---------------------------------------------------------------------------
const crmQuickEntrySchema = new mongoose.Schema({
  entryId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  retailerId: {
    type: String,
    required: true,
    index: true,
    trim: true
  },
  entryDate: {
    type: Date,
    default: Date.now,
    index: true
  },
  direction: {
    type: String,
    enum: ['in', 'out'],
    default: 'in',
    index: true
  },
  entryKind: {
    type: String,
    enum: ['service', 'cash_in', 'cash_out', 'expense', 'deposit', 'withdrawal'],
    default: 'service'
  },
  categoryId: {
    type: String,
    default: '',
    trim: true
  },
  categoryName: {
    type: String,
    default: 'General',
    trim: true
  },
  workName: {
    type: String,
    default: '',
    trim: true
  },
  operatedByUid: {
    type: String,
    default: '',
    trim: true
  },
  operatedByName: {
    type: String,
    default: 'Retailer',
    trim: true
  },
  rateChartKey: {
    type: String,
    default: '',
    trim: true
  },
  customerType: {
    type: String,
    enum: ['default', 'existing', 'new'],
    default: 'default'
  },
  customerUid: {
    type: String,
    default: '',
    trim: true
  },
  customerName: {
    type: String,
    default: 'As a Customer',
    trim: true
  },
  customerMobile: {
    type: String,
    default: '',
    trim: true
  },
  // Where money enters/exits
  paymentMode: {
    type: String,
    enum: ['Cash', 'Bank', 'Wallet', 'UPI'],
    default: 'Cash'
  },
  accountKind: {
    type: String,
    enum: ['cash', 'bank', 'wallet'],
    default: 'cash'
  },
  accountId: {
    type: String,
    default: 'cash_drawer',
    trim: true
  },
  accountName: {
    type: String,
    default: 'Cash Drawer',
    trim: true
  },
  // Amounts & Backend Profit Calculation
  amountCharged: {
    type: Number,
    required: true,
    min: 0
  },
  costFee: {
    type: Number,
    default: 0,
    min: 0
  },
  costFeeSource: {
    type: String,
    enum: ['rate_chart', 'category', 'manual', 'missing', 'not_applicable'],
    default: 'not_applicable'
  },
  profit: {
    type: Number,
    default: 0
  },
  // Optional GST-ready invoice fields
  gstEnabled: {
    type: Boolean,
    default: false
  },
  gstRate: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  gstAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  totalAmount: {
    type: Number,
    required: true,
    min: 0
  },
  // Non-GST Bill Book & Partial Payment / Due Tracking
  discount: {
    type: Number,
    default: 0,
    min: 0
  },
  otherCharges: {
    type: Number,
    default: 0,
    min: 0
  },
  amountReceived: {
    type: Number,
    default: null,
    min: 0
  },
  balanceDue: {
    type: Number,
    default: 0,
    min: 0
  },
  paymentStatus: {
    type: String,
    enum: ['Paid', 'Partial', 'Due'],
    default: 'Paid'
  },
  invoiceItems: {
    type: mongoose.Schema.Types.Mixed,
    default: []
  },
  // Dynamic custom field responses
  customFields: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  referenceNumber: {
    type: String,
    default: '',
    trim: true
  },
  remarks: {
    type: String,
    default: '',
    trim: true
  },
  createdByRole: {
    type: String,
    enum: ['retailer', 'employee', 'admin'],
    default: 'retailer'
  },
  createdByName: {
    type: String,
    default: 'Retailer',
    trim: true
  },
  createdByUid: {
    type: String,
    default: '',
    trim: true
  },
  // Soft-hide from visible table while preserving record for balance/history calculations
  isHiddenFromList: {
    type: Boolean,
    default: false,
    index: true
  }
}, {
  timestamps: true
});

crmQuickEntrySchema.index({ retailerId: 1, entryDate: -1 });

const CrmBillingConfig = mongoose.models.CrmBillingConfig || mongoose.model('CrmBillingConfig', crmBillingConfigSchema);
const CrmWorkCategory = mongoose.models.CrmWorkCategory || mongoose.model('CrmWorkCategory', crmWorkCategorySchema);
const CrmWalletAccount = mongoose.models.CrmWalletAccount || mongoose.model('CrmWalletAccount', crmWalletAccountSchema);
const CrmQuickEntry = mongoose.models.CrmQuickEntry || mongoose.model('CrmQuickEntry', crmQuickEntrySchema);

module.exports = {
  CrmBillingConfig,
  CrmWorkCategory,
  CrmWalletAccount,
  CrmQuickEntry
};
