const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const {
  CrmBillingConfig,
  CrmWorkCategory,
  CrmWalletAccount,
  CrmQuickEntry
} = require('../models/CrmBilling');
const BankAccount = require('../models/BankAccount');
const MoneyTransaction = require('../models/MoneyTransaction');
const CustomerBill = require('../models/CustomerBill');
const BusinessExpense = require('../models/BusinessExpense');
const Customer = require('../models/Customer');
const User = require('../models/User');
const Employee = require('../models/Employee');
const { getNextCustomerUid } = require('../models/Counter');

// ---------------------------------------------------------------------------
// Helpers (Retailer scoping, Actor, Date ranges, Read-only Rate Chart)
// ---------------------------------------------------------------------------

function getReqRetailerId(req) {
  const fromHeader = req.headers['x-retailer-id'] || req.headers['x-user-id'];
  if (fromHeader && typeof fromHeader === 'string' && fromHeader.trim() && fromHeader.trim().toLowerCase() !== 'user') {
    return fromHeader.trim();
  }
  const fromQuery = req.query.retailerId || req.query.userId;
  if (fromQuery && typeof fromQuery === 'string' && fromQuery.trim() && fromQuery.trim().toLowerCase() !== 'user') {
    return fromQuery.trim();
  }
  const fromBody = req.body && (req.body.retailerId || req.body.userId);
  if (fromBody && typeof fromBody === 'string' && fromBody.trim() && fromBody.trim().toLowerCase() !== 'user') {
    return fromBody.trim();
  }
  if (req.user && (req.user.userId || req.user.retailerId)) {
    return (req.user.userId || req.user.retailerId).trim();
  }
  return 'MBTAR000010101';
}

function getReqActor(req) {
  const employeeUid = req.headers['x-employee-uid'] || (req.user && req.user.employeeUid) || (req.body && req.body.employeeUid);
  const employeeName = req.headers['x-employee-name'] || (req.user && req.user.employeeName) || (req.body && req.body.employeeName);
  if (employeeUid) {
    return {
      role: 'employee',
      uid: String(employeeUid).trim(),
      name: employeeName ? String(employeeName).trim() : String(employeeUid).trim()
    };
  }
  return {
    role: 'retailer',
    uid: getReqRetailerId(req),
    name: 'Retailer'
  };
}

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function computePaymentFields({ amountCharged, discount = 0, otherCharges = 0, gstAmount = 0, amountReceived, direction = 'in' }) {
  const base = Math.max(0, round2(amountCharged));
  if (direction === 'out') {
    return {
      discount: 0,
      otherCharges: 0,
      totalAmount: base,
      amountReceived: base,
      balanceDue: 0,
      paymentStatus: 'Paid'
    };
  }
  const disc = Math.max(0, round2(discount));
  const other = Math.max(0, round2(otherCharges));
  const gst = Math.max(0, round2(gstAmount));
  const grandTotal = Math.max(0, round2(base - disc + other + gst));
  const hasExplicitReceived = amountReceived !== undefined && amountReceived !== null && amountReceived !== '';
  const received = hasExplicitReceived ? Math.max(0, Math.min(grandTotal, round2(amountReceived))) : grandTotal;
  const balanceDue = Math.max(0, round2(grandTotal - received));
  const paymentStatus = balanceDue <= 0 ? 'Paid' : (received > 0 ? 'Partial' : 'Due');
  return {
    discount: disc,
    otherCharges: other,
    totalAmount: grandTotal,
    amountReceived: received,
    balanceDue,
    paymentStatus
  };
}

function genId(prefix) {
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${stamp}${rand}`;
}

function getPeriodBounds({ mode = 'day', date, year, month, startDate, endDate }) {
  const now = new Date();
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  if (mode === 'custom' && (startDate || endDate)) {
    const start = startDate ? new Date(startDate) : new Date(now.getFullYear(), now.getMonth(), 1);
    start.setHours(0, 0, 0, 0);
    const end = endDate ? new Date(endDate) : new Date(now);
    end.setHours(23, 59, 59, 999);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return { error: 'Invalid custom date range.' };
    }
    if (start > end) {
      return { error: 'Start date cannot be after end date.' };
    }
    const fmt = (d) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    return { start, end, label: `${fmt(start)} – ${fmt(end)}`, mode: 'custom' };
  }

  if (mode === 'month') {
    const y = year ? parseInt(year, 10) : now.getFullYear();
    const m = month ? parseInt(month, 10) : (now.getMonth() + 1);
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
      return { error: 'Invalid month or year.' };
    }
    const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const end = new Date(y, m, 0, 23, 59, 59, 999);
    return { start, end, label: `${monthNames[m - 1]} ${y}`, mode: 'month' };
  }

  // Default: day
  const target = date ? new Date(date) : new Date(now);
  if (isNaN(target.getTime())) {
    return { error: 'Invalid date.' };
  }
  const start = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 0, 0, 0, 0);
  const end = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 23, 59, 59, 999);
  const label = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  return { start, end, label, mode: 'day' };
}

/**
 * Read-only loader for existing Profile / Service Tab rate-chart fees.
 * Pulls from backend/panTabsConfig.json and backend/offlineTabsConfig.json
 * without modifying those files.
 */
function loadProfileRateChart() {
  const items = [];
  const sources = [
    { file: path.join(__dirname, '..', 'panTabsConfig.json'), group: 'PAN / NSDL Services' },
    { file: path.join(__dirname, '..', 'offlineTabsConfig.json'), group: 'Offline Services' }
  ];

  for (const src of sources) {
    try {
      if (!fs.existsSync(src.file)) continue;
      const raw = JSON.parse(fs.readFileSync(src.file, 'utf8'));
      if (!Array.isArray(raw)) continue;
      for (const tab of raw) {
        if (!tab || !tab.id) continue;
        const fee = Number(tab.fee);
        items.push({
          key: String(tab.id),
          label: String(tab.label || tab.id),
          group: src.group,
          fee: Number.isFinite(fee) && fee >= 0 ? fee : 0,
          badge: tab.badge || ''
        });
      }
    } catch (err) {
      console.warn(`[CRM Billing] Could not read rate chart from ${path.basename(src.file)}:`, err.message);
    }
  }

  return items;
}

function getRateChartMap() {
  const list = loadProfileRateChart();
  const map = new Map();
  list.forEach((item) => map.set(item.key.toLowerCase(), item));
  return { list, map };
}

// Default starter work categories seeded per retailer if empty
const DEFAULT_WORK_CATEGORIES = [
  { name: 'PAN Card (New / KYC)', icon: '🪪', color: '#ea580c', rateChartKey: 'epan_kyc', defaultCharge: 200, costFee: 107, description: 'New PAN / e-PAN KYC (linked to NSDL ₹107 fee)' },
  { name: 'PAN Correction', icon: '✏️', color: '#f97316', rateChartKey: 'epan_correction', defaultCharge: 200, costFee: 107, description: 'PAN Correction (linked to NSDL ₹107 fee)' },
  { name: 'Manual New PAN', icon: '📄', color: '#d97706', rateChartKey: 'manual_new_pan', defaultCharge: 250, costFee: 156, description: 'Manual New PAN Form 49A (₹156 portal fee)' },
  { name: 'Passport', icon: '🛂', color: '#0284c7', rateChartKey: '', defaultCharge: 2000, costFee: 1500, description: 'Passport application & appointment assistance' },
  { name: 'Xerox / Printout', icon: '🖨️', color: '#475569', rateChartKey: '', defaultCharge: 10, costFee: 2, description: 'Photocopy, scanning, and print services' },
  { name: 'Bus / Flight Booking', icon: '✈️', color: '#7c3aed', rateChartKey: '', defaultCharge: 100, costFee: 0, description: 'Ticket booking service charge / commission' },
  { name: 'Money Transfer / AEPS', icon: '💸', color: '#059669', rateChartKey: '', defaultCharge: 20, costFee: 0, description: 'Cash-in / cash-out transfer service' },
  { name: 'Other Service', icon: '💼', color: '#64748b', rateChartKey: '', defaultCharge: 0, costFee: 0, description: 'Miscellaneous customer service' }
];

async function ensureBillingConfig(retailerId) {
  let config = await CrmBillingConfig.findOne({ retailerId });
  if (!config) {
    config = await CrmBillingConfig.create({
      retailerId,
      openingCashBalance: 0,
      openingBalanceDate: (() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
      })(),
      accountOpeningBalances: [],
      customFields: [],
      blurBalancesByDefault: false,
      defaultCustomerName: 'As a Customer'
    });
  }
  return config;
}

async function ensureDefaultCategories(retailerId) {
  const count = await CrmWorkCategory.countDocuments({ retailerId });
  if (count === 0) {
    const docs = DEFAULT_WORK_CATEGORIES.map((c, idx) => ({
      ...c,
      retailerId,
      isActive: true,
      order: idx
    }));
    await CrmWorkCategory.insertMany(docs);
  }
}

/**
 * Helper to resolve backend cost fee and profit for a quick entry.
 * Priority: Profile rate chart (if linked) -> Category costFee -> Manual costFee (if provided) -> Missing warning.
 */
function computeProfitFromRateChart({ amountCharged, direction, entryKind, rateChartKey, categoryDoc, manualCostFee, rateMap }) {
  const charged = round2(amountCharged);
  if (direction === 'out' || entryKind === 'expense' || entryKind === 'cash_out' || entryKind === 'withdrawal') {
    return { costFee: 0, costFeeSource: 'not_applicable', profit: 0, warning: null };
  }

  let costFee = 0;
  let costFeeSource = 'not_applicable';
  let warning = null;

  const lookupKey = String(rateChartKey || (categoryDoc && categoryDoc.rateChartKey) || '').trim().toLowerCase();

  if (lookupKey) {
    const chartItem = rateMap.get(lookupKey);
    if (chartItem) {
      costFee = round2(chartItem.fee);
      costFeeSource = 'rate_chart';
    } else if (manualCostFee !== undefined && manualCostFee !== null && manualCostFee !== '') {
      costFee = Math.max(0, round2(manualCostFee));
      costFeeSource = 'manual';
      warning = `Rate-chart entry "${lookupKey}" not found; used manual cost fee ₹${costFee}.`;
    } else if (categoryDoc && Number(categoryDoc.costFee) > 0) {
      costFee = round2(categoryDoc.costFee);
      costFeeSource = 'category';
      warning = `Rate-chart entry "${lookupKey}" not found; used category cost fee ₹${costFee}.`;
    } else {
      costFee = 0;
      costFeeSource = 'missing';
      warning = `Rate-chart entry "${lookupKey}" not found; cost fee defaulted to ₹0.`;
    }
  } else if (manualCostFee !== undefined && manualCostFee !== null && manualCostFee !== '') {
    costFee = Math.max(0, round2(manualCostFee));
    costFeeSource = 'manual';
  } else if (categoryDoc && Number(categoryDoc.costFee) > 0) {
    costFee = round2(categoryDoc.costFee);
    costFeeSource = 'category';
  } else if (entryKind === 'service') {
    costFee = 0;
    costFeeSource = 'missing';
  }

  const profit = round2(charged - costFee);
  return { costFee, costFeeSource, profit, warning };
}

/**
 * Compute live per-account balances (Cash Drawer + Connected Banks + Wallets)
 * combining:
 * - Opening balances from CrmBillingConfig / CrmWalletAccount
 * - CrmQuickEntry records
 * - Existing MoneyTransaction (Successful) records (read-only)
 * - Existing BusinessExpense records (read-only)
 */
async function computeAllBalances(retailerId, periodStart = null, periodEnd = null) {
  const [config, banks, wallets, quickEntries, moneyTxns, expenses, userDoc] = await Promise.all([
    ensureBillingConfig(retailerId),
    BankAccount.find({ retailerId, isDeleted: { $ne: true }, isActive: { $ne: false } }).lean(),
    CrmWalletAccount.find({ retailerId, isDeleted: { $ne: true }, isActive: { $ne: false } }).lean(),
    CrmQuickEntry.find({ retailerId }).lean(),
    MoneyTransaction.find({ retailerId, status: 'Successful' }).lean(),
    BusinessExpense.find({ retailerId }).lean(),
    User.findOne({ $or: [{ userId: retailerId }, { retailerId }] }).select('walletBalance userId retailerId').lean()
  ]);

  const mbMitraWalletBalance = round2(userDoc ? Number(userDoc.walletBalance) || 0 : 0);

  const openingMap = new Map();
  (config.accountOpeningBalances || []).forEach((item) => {
    openingMap.set(String(item.accountId), Number(item.openingBalance) || 0);
  });

  // Cash Drawer tracking
  let cashOpening = Number(config.openingCashBalance) || 0;
  let cashBeforePeriod = 0;
  let periodCashIn = 0;
  let periodCashOut = 0;
  let lifetimeCashIn = 0;
  let lifetimeCashOut = 0;

  // Build account buckets for banks & wallets
  const accountMap = new Map();
  banks.forEach((b) => {
    const id = String(b._id);
    const opening = openingMap.has(id)
      ? openingMap.get(id)
      : (openingMap.has(b.accountId) ? openingMap.get(b.accountId) : 0);
    accountMap.set(id, {
      accountId: id,
      altId: b.accountId || '',
      accountKind: 'bank',
      name: b.accountNickname ? `${b.bankName} (${b.accountNickname})` : b.bankName,
      bankName: b.bankName,
      subLabel: b.accountNumber ? `•••• ${String(b.accountNumber).slice(-4)}` : (b.upiId || 'Bank Account'),
      upiId: b.upiId || '',
      openingBalance: round2(opening),
      periodIn: 0,
      periodOut: 0,
      lifetimeIn: 0,
      lifetimeOut: 0,
      currentBalance: round2(opening),
      color: '#0284c7',
      isDefault: Boolean(b.isDefault)
    });
  });

  wallets.forEach((w) => {
    const id = String(w._id);
    const opening = openingMap.has(id) ? openingMap.get(id) : (Number(w.openingBalance) || 0);
    accountMap.set(id, {
      accountId: id,
      altId: w.walletId || '',
      accountKind: 'wallet',
      name: w.walletName,
      bankName: w.provider || w.walletName,
      subLabel: w.upiIdOrHandle || `${w.provider || 'UPI'} Wallet`,
      upiId: w.upiIdOrHandle || '',
      openingBalance: round2(opening),
      periodIn: 0,
      periodOut: 0,
      lifetimeIn: 0,
      lifetimeOut: 0,
      currentBalance: round2(opening),
      color: w.color || '#0d9488',
      isDefault: false
    });
  });

  const findAccountBucket = (accountId, accountName) => {
    if (accountId && accountMap.has(String(accountId))) return accountMap.get(String(accountId));
    for (const acc of accountMap.values()) {
      if (accountId && acc.altId && acc.altId === String(accountId)) return acc;
    }
    if (accountName) {
      const lower = String(accountName).toLowerCase();
      for (const acc of accountMap.values()) {
        if (acc.name.toLowerCase() === lower || (acc.bankName && acc.bankName.toLowerCase() === lower)) return acc;
      }
    }
    return null;
  };

  const inPeriod = (dateVal) => {
    if (!periodStart || !periodEnd) return true;
    const t = new Date(dateVal).getTime();
    return t >= periodStart.getTime() && t <= periodEnd.getTime();
  };

  const isBeforePeriod = (dateVal) => {
    if (!periodStart) return false;
    return new Date(dateVal).getTime() < periodStart.getTime();
  };

  // 1. Apply Quick Entries (for partial/due bills, only actual amountReceived moves drawer/bank)
  for (const e of quickEntries) {
    const isIn = e.direction === 'in';
    const amt = isIn && e.amountReceived !== null && e.amountReceived !== undefined
      ? round2(e.amountReceived)
      : round2(e.totalAmount || e.amountCharged || 0);
    if (amt <= 0) continue;
    const isCash = e.accountKind === 'cash' || e.paymentMode === 'Cash';

    if (isCash) {
      if (isIn) {
        lifetimeCashIn += amt;
        if (inPeriod(e.entryDate)) periodCashIn += amt;
        if (isBeforePeriod(e.entryDate)) cashBeforePeriod += amt;
      } else {
        lifetimeCashOut += amt;
        if (inPeriod(e.entryDate)) periodCashOut += amt;
        if (isBeforePeriod(e.entryDate)) cashBeforePeriod -= amt;
      }
    } else {
      const bucket = findAccountBucket(e.accountId, e.accountName);
      if (bucket) {
        if (isIn) {
          bucket.lifetimeIn += amt;
          if (inPeriod(e.entryDate)) bucket.periodIn += amt;
        } else {
          bucket.lifetimeOut += amt;
          if (inPeriod(e.entryDate)) bucket.periodOut += amt;
        }
      }
    }
  }

  // 2. Apply existing MoneyTransaction movements (read-only)
  for (const t of moneyTxns) {
    const isOnlineToCash = t.transactionType === 'Online to Cash';
    const cashIn = isOnlineToCash ? 0 : (Number(t.cashAmount) || 0);
    const cashOut = isOnlineToCash ? (Number(t.netCashAmount || t.cashAmount) || 0) : 0;
    const onlineIn = isOnlineToCash ? (Number(t.onlineAmount || t.netOnlineAmount) || 0) : 0;
    const onlineOut = isOnlineToCash ? 0 : (Number(t.netOnlineAmount) || 0);

    if (cashIn > 0) {
      lifetimeCashIn += cashIn;
      if (inPeriod(t.transactionDate)) periodCashIn += cashIn;
      if (isBeforePeriod(t.transactionDate)) cashBeforePeriod += cashIn;
    }
    if (cashOut > 0) {
      lifetimeCashOut += cashOut;
      if (inPeriod(t.transactionDate)) periodCashOut += cashOut;
      if (isBeforePeriod(t.transactionDate)) cashBeforePeriod -= cashOut;
    }

    const bucket = findAccountBucket(t.bankAccountId, t.bankName);
    if (bucket) {
      if (onlineIn > 0) {
        bucket.lifetimeIn += onlineIn;
        if (inPeriod(t.transactionDate)) bucket.periodIn += onlineIn;
      }
      if (onlineOut > 0) {
        bucket.lifetimeOut += onlineOut;
        if (inPeriod(t.transactionDate)) bucket.periodOut += onlineOut;
      }
    }
  }

  // 3. Apply existing BusinessExpense cash/bank outflows (read-only)
  for (const ex of expenses) {
    const amt = Number(ex.amount) || 0;
    if (amt <= 0) continue;
    if (ex.paymentMode === 'Cash') {
      lifetimeCashOut += amt;
      if (inPeriod(ex.expenseDate)) periodCashOut += amt;
      if (isBeforePeriod(ex.expenseDate)) cashBeforePeriod -= amt;
    } else {
      const bucket = findAccountBucket(ex.bankAccountId, ex.bankName);
      if (bucket) {
        bucket.lifetimeOut += amt;
        if (inPeriod(ex.expenseDate)) bucket.periodOut += amt;
      }
    }
  }

  const remainingCashBalance = round2(cashOpening + lifetimeCashIn - lifetimeCashOut);
  const periodOpeningCash = round2(cashOpening + cashBeforePeriod);
  const periodClosingCash = round2(periodOpeningCash + periodCashIn - periodCashOut);

  const accounts = Array.from(accountMap.values()).map((acc) => ({
    ...acc,
    periodIn: round2(acc.periodIn),
    periodOut: round2(acc.periodOut),
    lifetimeIn: round2(acc.lifetimeIn),
    lifetimeOut: round2(acc.lifetimeOut),
    currentBalance: round2(acc.openingBalance + acc.lifetimeIn - acc.lifetimeOut)
  }));

  const warnings = [];
  if (remainingCashBalance < 0) {
    warnings.push({
      type: 'negative_cash',
      account: 'Cash Drawer',
      balance: remainingCashBalance,
      message: `Cash Drawer balance is negative (₹${remainingCashBalance.toLocaleString('en-IN')}). Check opening balance or cash-out entries.`
    });
  } else if (remainingCashBalance === 0 && (lifetimeCashIn > 0 || lifetimeCashOut > 0)) {
    warnings.push({
      type: 'zero_cash',
      account: 'Cash Drawer',
      balance: 0,
      message: 'Cash Drawer balance is ₹0.'
    });
  }

  accounts.forEach((acc) => {
    if (acc.currentBalance < 0) {
      warnings.push({
        type: 'negative_account',
        account: acc.name,
        accountId: acc.accountId,
        balance: acc.currentBalance,
        message: `${acc.name} balance is negative (₹${acc.currentBalance.toLocaleString('en-IN')}).`
      });
    }
  });

  const totalBankBalance = round2(accounts.filter((a) => a.accountKind === 'bank').reduce((s, a) => s + a.currentBalance, 0));
  const totalWalletBalance = round2(accounts.filter((a) => a.accountKind === 'wallet').reduce((s, a) => s + a.currentBalance, 0));
  const totalOnlineBalance = round2(totalBankBalance + totalWalletBalance + mbMitraWalletBalance);

  return {
    config,
    cashDrawer: {
      openingCashBalance: round2(cashOpening),
      openingBalanceDate: config.openingBalanceDate,
      periodOpeningCash,
      periodCashIn: round2(periodCashIn),
      periodCashOut: round2(periodCashOut),
      periodClosingCash,
      lifetimeCashIn: round2(lifetimeCashIn),
      lifetimeCashOut: round2(lifetimeCashOut),
      remainingCashBalance
    },
    accounts,
    totals: {
      totalBankBalance,
      totalWalletBalance,
      mbMitraWalletBalance,
      totalOnlineBalance,
      totalLiquidBalance: round2(remainingCashBalance + totalOnlineBalance)
    },
    warnings
  };
}

// ---------------------------------------------------------------------------
// 1. RATE CHART (Read-only from existing Profile / Tab configs)
// ---------------------------------------------------------------------------
router.get('/rate-chart', (req, res) => {
  const rateChart = loadProfileRateChart();
  res.json({
    success: true,
    count: rateChart.length,
    sourceFiles: ['panTabsConfig.json', 'offlineTabsConfig.json'],
    rateChart
  });
});

// ---------------------------------------------------------------------------
// 2. BILLING CONFIG (Opening Balance, Account Openings, Custom Fields)
// ---------------------------------------------------------------------------
router.get('/config', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const config = await ensureBillingConfig(retailerId);
    res.json({ success: true, config });
  } catch (err) {
    console.error('[CRM Billing] GET /config error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/config', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const config = await ensureBillingConfig(retailerId);

    const {
      openingCashBalance,
      openingBalanceDate,
      accountOpeningBalances,
      customFields,
      blurBalancesByDefault,
      defaultCustomerName
    } = req.body;

    if (openingCashBalance !== undefined) {
      const val = Number(openingCashBalance);
      if (!Number.isFinite(val)) {
        return res.status(400).json({ success: false, message: 'Opening cash balance must be a valid number.' });
      }
      if (val < 0) {
        return res.status(400).json({ success: false, message: 'Opening cash balance cannot be negative.' });
      }
      config.openingCashBalance = round2(val);
    }

    if (openingBalanceDate) {
      const d = new Date(openingBalanceDate);
      if (isNaN(d.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid opening balance date.' });
      }
      config.openingBalanceDate = d;
    }

    if (Array.isArray(accountOpeningBalances)) {
      config.accountOpeningBalances = accountOpeningBalances
        .filter((a) => a && a.accountId)
        .map((a) => ({
          accountId: String(a.accountId).trim(),
          accountKind: a.accountKind === 'wallet' ? 'wallet' : 'bank',
          openingBalance: Math.max(0, round2(a.openingBalance))
        }));
    }

    if (Array.isArray(customFields)) {
      config.customFields = customFields
        .filter((f) => f && f.label && String(f.label).trim())
        .map((f, idx) => {
          const cleanLabel = String(f.label).trim();
          const generatedKey = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
          return {
            fieldKey: (f.fieldKey && String(f.fieldKey).trim()) || generatedKey || `field_${idx}`,
            label: cleanLabel,
            type: ['text', 'number', 'select', 'date', 'textarea'].includes(f.type) ? f.type : 'text',
            options: Array.isArray(f.options)
              ? f.options.map((o) => String(o).trim()).filter(Boolean)
              : (typeof f.options === 'string' ? f.options.split(',').map((o) => o.trim()).filter(Boolean) : []),
            placeholder: String(f.placeholder || '').trim(),
            required: Boolean(f.required),
            isActive: f.isActive !== false,
            order: typeof f.order === 'number' ? f.order : idx
          };
        });
    }

    if (typeof blurBalancesByDefault === 'boolean') {
      config.blurBalancesByDefault = blurBalancesByDefault;
    }

    if (typeof defaultCustomerName === 'string' && defaultCustomerName.trim()) {
      config.defaultCustomerName = defaultCustomerName.trim();
    }

    await config.save();
    res.json({ success: true, message: 'Billing settings saved.', config });
  } catch (err) {
    console.error('[CRM Billing] PUT /config error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 3. DYNAMIC WORK CATEGORIES (CRUD)
// ---------------------------------------------------------------------------
router.get('/categories', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    await ensureDefaultCategories(retailerId);
    const categories = await CrmWorkCategory.find({ retailerId }).sort({ order: 1, createdAt: 1 }).lean();
    const { map: rateMap } = getRateChartMap();

    const enriched = categories.map((c) => {
      const rateMatch = c.rateChartKey ? rateMap.get(c.rateChartKey.toLowerCase()) : null;
      return {
        ...c,
        effectiveCostFee: rateMatch ? rateMatch.fee : (Number(c.costFee) || 0),
        rateChartFound: c.rateChartKey ? Boolean(rateMatch) : null,
        rateChartLabel: rateMatch ? rateMatch.label : ''
      };
    });

    res.json({ success: true, categories: enriched });
  } catch (err) {
    console.error('[CRM Billing] GET /categories error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/categories', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { name, icon, color, rateChartKey, defaultCharge, costFee, isGstApplicable, defaultGstRate, description } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Category name is required.' });
    }
    const chargeVal = Number(defaultCharge || 0);
    const costVal = Number(costFee || 0);
    if (!Number.isFinite(chargeVal) || chargeVal < 0) {
      return res.status(400).json({ success: false, message: 'Default charge cannot be negative.' });
    }
    if (!Number.isFinite(costVal) || costVal < 0) {
      return res.status(400).json({ success: false, message: 'Cost fee cannot be negative.' });
    }

    const existingCount = await CrmWorkCategory.countDocuments({ retailerId });
    const category = await CrmWorkCategory.create({
      retailerId,
      name: String(name).trim(),
      icon: (icon && String(icon).trim()) || '💼',
      color: (color && String(color).trim()) || '#ea580c',
      rateChartKey: String(rateChartKey || '').trim(),
      defaultCharge: round2(chargeVal),
      costFee: round2(costVal),
      isGstApplicable: Boolean(isGstApplicable),
      defaultGstRate: Math.min(100, Math.max(0, Number(defaultGstRate) || 18)),
      description: String(description || '').trim(),
      isActive: true,
      order: existingCount
    });

    res.status(201).json({ success: true, message: 'Category created.', category });
  } catch (err) {
    console.error('[CRM Billing] POST /categories error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const category = await CrmWorkCategory.findOne({ _id: req.params.id, retailerId });
    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    const { name, icon, color, rateChartKey, defaultCharge, costFee, isGstApplicable, defaultGstRate, description, isActive } = req.body;
    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ success: false, message: 'Category name cannot be empty.' });
      }
      category.name = String(name).trim();
    }
    if (icon !== undefined) category.icon = String(icon).trim() || '💼';
    if (color !== undefined) category.color = String(color).trim() || '#ea580c';
    if (rateChartKey !== undefined) category.rateChartKey = String(rateChartKey || '').trim();
    if (defaultCharge !== undefined) {
      const v = Number(defaultCharge);
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ success: false, message: 'Default charge cannot be negative.' });
      category.defaultCharge = round2(v);
    }
    if (costFee !== undefined) {
      const v = Number(costFee);
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ success: false, message: 'Cost fee cannot be negative.' });
      category.costFee = round2(v);
    }
    if (isGstApplicable !== undefined) category.isGstApplicable = Boolean(isGstApplicable);
    if (defaultGstRate !== undefined) category.defaultGstRate = Math.min(100, Math.max(0, Number(defaultGstRate) || 0));
    if (description !== undefined) category.description = String(description || '').trim();
    if (isActive !== undefined) category.isActive = Boolean(isActive);

    await category.save();
    res.json({ success: true, message: 'Category updated.', category });
  } catch (err) {
    console.error('[CRM Billing] PUT /categories/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/categories/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const deleted = await CrmWorkCategory.findOneAndDelete({ _id: req.params.id, retailerId });
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }
    res.json({ success: true, message: 'Category deleted.' });
  } catch (err) {
    console.error('[CRM Billing] DELETE /categories/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 4. CONNECTED BANKS & WALLETS (BHIM-style) WITH LIVE BALANCES
// ---------------------------------------------------------------------------
router.get('/accounts', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const data = await computeAllBalances(retailerId);
    res.json({
      success: true,
      cashDrawer: data.cashDrawer,
      accounts: data.accounts,
      totals: data.totals,
      warnings: data.warnings
    });
  } catch (err) {
    console.error('[CRM Billing] GET /accounts error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/wallets', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { walletName, provider, upiIdOrHandle, openingBalance, color } = req.body;
    if (!walletName || !String(walletName).trim()) {
      return res.status(400).json({ success: false, message: 'Wallet name is required (e.g., BHIM Wallet).' });
    }
    const openVal = Number(openingBalance || 0);
    if (!Number.isFinite(openVal) || openVal < 0) {
      return res.status(400).json({ success: false, message: 'Opening balance cannot be negative.' });
    }

    const wallet = await CrmWalletAccount.create({
      walletId: genId('WLT'),
      retailerId,
      walletName: String(walletName).trim(),
      provider: String(provider || 'BHIM').trim(),
      upiIdOrHandle: String(upiIdOrHandle || '').trim(),
      openingBalance: round2(openVal),
      color: String(color || '#0d9488').trim(),
      isActive: true,
      isDeleted: false
    });

    res.status(201).json({ success: true, message: 'Wallet account added.', wallet });
  } catch (err) {
    console.error('[CRM Billing] POST /wallets error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/wallets/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const wallet = await CrmWalletAccount.findOne({ _id: req.params.id, retailerId, isDeleted: { $ne: true } });
    if (!wallet) {
      return res.status(404).json({ success: false, message: 'Wallet account not found.' });
    }
    const { walletName, provider, upiIdOrHandle, openingBalance, color } = req.body;
    if (walletName !== undefined && String(walletName).trim()) wallet.walletName = String(walletName).trim();
    if (provider !== undefined) wallet.provider = String(provider || '').trim();
    if (upiIdOrHandle !== undefined) wallet.upiIdOrHandle = String(upiIdOrHandle || '').trim();
    if (openingBalance !== undefined) {
      const openVal = Number(openingBalance);
      if (!Number.isFinite(openVal) || openVal < 0) {
        return res.status(400).json({ success: false, message: 'Opening balance cannot be negative.' });
      }
      wallet.openingBalance = round2(openVal);
    }
    if (color !== undefined) wallet.color = String(color || '#0d9488').trim();
    await wallet.save();

    res.json({ success: true, message: 'Wallet updated.', wallet });
  } catch (err) {
    console.error('[CRM Billing] PUT /wallets/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/wallets/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const wallet = await CrmWalletAccount.findOne({ _id: req.params.id, retailerId });
    if (!wallet) {
      return res.status(404).json({ success: false, message: 'Wallet account not found.' });
    }
    wallet.isDeleted = true;
    wallet.isActive = false;
    await wallet.save();
    res.json({ success: true, message: 'Wallet removed.' });
  } catch (err) {
    console.error('[CRM Billing] DELETE /wallets/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 4b. OPERATORS LIST (Retailer + Active Employees for "Operated By" dropdown)
// ---------------------------------------------------------------------------
router.get('/operators', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const employees = await Employee.find({ retailerId, status: 'Active' })
      .select('employeeUid fullName designation')
      .sort({ fullName: 1 })
      .lean();
    const operators = [
      { uid: retailerId, name: 'Retailer (Owner)', role: 'retailer' },
      ...employees.map((e) => ({
        uid: e.employeeUid,
        name: e.fullName || e.employeeUid,
        designation: e.designation || '',
        role: 'employee'
      }))
    ];
    res.json({ success: true, operators });
  } catch (err) {
    console.error('[CRM Billing] GET /operators error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 5. FAST CUSTOMER SEARCH & QUICK ADD (uses existing Customer model)
// ---------------------------------------------------------------------------
router.get('/customers/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const filter = q
      ? {
          $or: [
            { customerName: { $regex: q, $options: 'i' } },
            { mobileNumber: { $regex: q, $options: 'i' } },
            { customerUid: { $regex: q, $options: 'i' } }
          ]
        }
      : {};

    const customers = await Customer.find(filter)
      .select('customerUid customerName mobileNumber email')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    res.json({ success: true, customers });
  } catch (err) {
    console.error('[CRM Billing] GET /customers/search error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/customers/quick', async (req, res) => {
  try {
    const { customerName, mobileNumber, email } = req.body;
    if (!customerName || !String(customerName).trim()) {
      return res.status(400).json({ success: false, message: 'Customer name is required.' });
    }
    const cleanMobile = String(mobileNumber || '').replace(/\D/g, '').slice(-10);
    if (cleanMobile && cleanMobile.length !== 10) {
      return res.status(400).json({ success: false, message: 'Mobile number must be 10 digits.' });
    }

    if (cleanMobile) {
      const existing = await Customer.findOne({ mobileNumber: cleanMobile })
        .select('customerUid customerName mobileNumber email')
        .lean();
      if (existing) {
        return res.json({
          success: true,
          alreadyExisted: true,
          message: `Existing customer found: ${existing.customerName}`,
          customer: existing
        });
      }
    }

    const customerUid = await getNextCustomerUid();
    const customer = await Customer.create({
      customerUid,
      customerName: String(customerName).trim(),
      mobileNumber: cleanMobile || '0000000000',
      email: String(email || '').trim()
    });

    res.status(201).json({
      success: true,
      alreadyExisted: false,
      message: 'Customer added quickly.',
      customer: {
        _id: customer._id,
        customerUid: customer.customerUid,
        customerName: customer.customerName,
        mobileNumber: customer.mobileNumber,
        email: customer.email || ''
      }
    });
  } catch (err) {
    console.error('[CRM Billing] POST /customers/quick error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 6. FAST ENTRIES (CRUD + Backend Profit Calculation)
// ---------------------------------------------------------------------------
router.get('/entries', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { mode, date, year, month, startDate, endDate, direction, categoryName, accountId, search, limit = 300 } = req.query;

    const filter = { retailerId, isHiddenFromList: { $ne: true } };
    if (mode || startDate || endDate || date || year || month) {
      const bounds = getPeriodBounds({ mode: mode || 'day', date, year, month, startDate, endDate });
      if (bounds.error) {
        return res.status(400).json({ success: false, message: bounds.error });
      }
      filter.entryDate = { $gte: bounds.start, $lte: bounds.end };
    }
    if (direction === 'in' || direction === 'out') filter.direction = direction;
    if (categoryName && categoryName !== 'ALL') filter.categoryName = categoryName;
    if (accountId && accountId !== 'ALL') filter.accountId = accountId;
    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { entryId: { $regex: q, $options: 'i' } },
        { customerName: { $regex: q, $options: 'i' } },
        { customerMobile: { $regex: q, $options: 'i' } },
        { customerUid: { $regex: q, $options: 'i' } },
        { categoryName: { $regex: q, $options: 'i' } },
        { accountName: { $regex: q, $options: 'i' } },
        { referenceNumber: { $regex: q, $options: 'i' } },
        { remarks: { $regex: q, $options: 'i' } }
      ];
    }

    const entries = await CrmQuickEntry.find(filter)
      .sort({ entryDate: -1, createdAt: -1 })
      .limit(Math.min(1000, Number(limit) || 300))
      .lean();

    res.json({ success: true, count: entries.length, entries });
  } catch (err) {
    console.error('[CRM Billing] GET /entries error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/entries', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const actor = getReqActor(req);
    const {
      entryDate,
      direction = 'in',
      entryKind = 'service',
      categoryId,
      categoryName,
      workName = '',
      operatedByUid = '',
      operatedByName = '',
      rateChartKey,
      customerType = 'default',
      customerUid = '',
      customerName = '',
      customerMobile = '',
      paymentMode = 'Cash',
      accountKind,
      accountId,
      accountName,
      amountCharged,
      manualCostFee,
      gstEnabled = false,
      gstRate = 0,
      discount = 0,
      otherCharges = 0,
      amountReceived,
      invoiceItems = [],
      customFields = {},
      referenceNumber = '',
      remarks = ''
    } = req.body;

    const dir = direction === 'out' ? 'out' : 'in';
    const rawAmt = Number(amountCharged);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than ₹0.' });
    }

    const parsedDate = entryDate ? new Date(entryDate) : new Date();
    if (isNaN(parsedDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid entry date.' });
    }

    // Lookup category if provided
    let categoryDoc = null;
    if (categoryId) {
      categoryDoc = await CrmWorkCategory.findOne({ _id: categoryId, retailerId }).lean();
    }

    const finalCategoryName = String(categoryName || (categoryDoc && categoryDoc.name) || (dir === 'out' ? 'Cash Out / Expense' : 'General')).trim();
    const finalWorkName = String(workName || '').trim() || finalCategoryName;
    const finalOperatedByUid = String(operatedByUid || actor.uid || '').trim();
    const finalOperatedByName = String(operatedByName || actor.name || 'Retailer').trim();
    const { map: rateMap } = getRateChartMap();

    const profitCalc = computeProfitFromRateChart({
      amountCharged: rawAmt,
      direction: dir,
      entryKind,
      rateChartKey,
      categoryDoc,
      manualCostFee,
      rateMap
    });

    // Optional GST calculation
    const useGst = Boolean(gstEnabled) && dir === 'in';
    const appliedGstRate = useGst ? Math.min(100, Math.max(0, Number(gstRate) || 0)) : 0;
    const gstAmount = useGst ? round2((rawAmt * appliedGstRate) / 100) : 0;
    const payCalc = computePaymentFields({
      amountCharged: rawAmt,
      discount,
      otherCharges,
      gstAmount,
      amountReceived,
      direction: dir
    });
    const totalAmount = payCalc.totalAmount;

    // Resolve account kind/id/name
    const isCash = paymentMode === 'Cash' || accountKind === 'cash' || accountId === 'cash_drawer';
    const resolvedKind = isCash ? 'cash' : (accountKind === 'wallet' ? 'wallet' : 'bank');
    const resolvedAccountId = isCash ? 'cash_drawer' : String(accountId || '').trim();
    const resolvedAccountName = isCash ? 'Cash Drawer' : String(accountName || paymentMode || 'Bank Account').trim();

    // Check balances before saving (non-blocking warning for negative/zero balance)
    const warnings = [];
    if (profitCalc.warning) warnings.push(profitCalc.warning);

    const balanceState = await computeAllBalances(retailerId);
    if (dir === 'out') {
      if (resolvedKind === 'cash') {
        const projected = round2(balanceState.cashDrawer.remainingCashBalance - totalAmount);
        if (projected < 0) {
          warnings.push(`Warning: Cash Drawer balance will go negative (₹${projected.toLocaleString('en-IN')}).`);
        }
      } else {
        const acc = balanceState.accounts.find((a) => a.accountId === resolvedAccountId);
        if (acc) {
          const projected = round2(acc.currentBalance - totalAmount);
          if (projected < 0) {
            warnings.push(`Warning: ${acc.name} balance will go negative (₹${projected.toLocaleString('en-IN')}).`);
          }
        }
      }
    }

    const finalCustomerName = String(customerName || '').trim() || 'As a Customer';

    const entry = await CrmQuickEntry.create({
      entryId: genId('QENT'),
      retailerId,
      entryDate: parsedDate,
      direction: dir,
      entryKind: ['service', 'cash_in', 'cash_out', 'expense', 'deposit', 'withdrawal'].includes(entryKind) ? entryKind : (dir === 'out' ? 'cash_out' : 'service'),
      categoryId: categoryDoc ? String(categoryDoc._id) : '',
      categoryName: finalCategoryName,
      workName: finalWorkName,
      operatedByUid: finalOperatedByUid,
      operatedByName: finalOperatedByName,
      rateChartKey: String(rateChartKey || (categoryDoc && categoryDoc.rateChartKey) || '').trim(),
      customerType: ['default', 'existing', 'new'].includes(customerType) ? customerType : 'default',
      customerUid: String(customerUid || '').trim(),
      customerName: finalCustomerName,
      customerMobile: String(customerMobile || '').trim(),
      paymentMode: ['Cash', 'Bank', 'Wallet', 'UPI'].includes(paymentMode) ? paymentMode : 'Cash',
      accountKind: resolvedKind,
      accountId: resolvedAccountId,
      accountName: resolvedAccountName,
      amountCharged: round2(rawAmt),
      costFee: profitCalc.costFee,
      costFeeSource: profitCalc.costFeeSource,
      profit: profitCalc.profit,
      gstEnabled: useGst,
      gstRate: appliedGstRate,
      gstAmount,
      totalAmount,
      discount: payCalc.discount,
      otherCharges: payCalc.otherCharges,
      amountReceived: payCalc.amountReceived,
      balanceDue: payCalc.balanceDue,
      paymentStatus: payCalc.paymentStatus,
      invoiceItems: Array.isArray(invoiceItems) ? invoiceItems : [],
      customFields: (customFields && typeof customFields === 'object') ? customFields : {},
      referenceNumber: String(referenceNumber || '').trim(),
      remarks: String(remarks || '').trim(),
      createdByRole: actor.role,
      createdByName: actor.name,
      createdByUid: actor.uid
    });

    res.status(201).json({
      success: true,
      message: warnings.length > 0 ? 'Entry saved with warnings.' : 'Entry saved!',
      entry,
      warnings
    });
  } catch (err) {
    console.error('[CRM Billing] POST /entries error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/entries/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const entry = await CrmQuickEntry.findOne({ _id: req.params.id, retailerId });
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Entry not found.' });
    }

    const { amountCharged, manualCostFee, categoryName, customerName, customerMobile, paymentMode, accountKind, accountId, accountName, referenceNumber, remarks, entryDate, customFields, gstEnabled, gstRate, direction, discount, otherCharges, amountReceived, invoiceItems } = req.body;

    if (direction === 'in' || direction === 'out') entry.direction = direction;
    if (entryDate) {
      const d = new Date(entryDate);
      if (!isNaN(d.getTime())) entry.entryDate = d;
    }
    if (amountCharged !== undefined) {
      const rawAmt = Number(amountCharged);
      if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
        return res.status(400).json({ success: false, message: 'Amount must be greater than ₹0.' });
      }
      entry.amountCharged = round2(rawAmt);
    }
    if (categoryName !== undefined) entry.categoryName = String(categoryName).trim() || entry.categoryName;
    if (customerName !== undefined) entry.customerName = String(customerName).trim() || 'As a Customer';
    if (customerMobile !== undefined) entry.customerMobile = String(customerMobile).trim();
    if (paymentMode !== undefined && ['Cash', 'Bank', 'Wallet', 'UPI'].includes(paymentMode)) entry.paymentMode = paymentMode;
    if (accountKind !== undefined && ['cash', 'bank', 'wallet'].includes(accountKind)) entry.accountKind = accountKind;
    if (accountId !== undefined) entry.accountId = String(accountId).trim();
    if (accountName !== undefined) entry.accountName = String(accountName).trim();
    if (referenceNumber !== undefined) entry.referenceNumber = String(referenceNumber).trim();
    if (remarks !== undefined) entry.remarks = String(remarks).trim();
    if (customFields && typeof customFields === 'object') entry.customFields = customFields;

    // Recompute GST, discount, partial payment & backend profit
    const useGst = gstEnabled !== undefined ? Boolean(gstEnabled) : entry.gstEnabled;
    entry.gstEnabled = useGst && entry.direction === 'in';
    entry.gstRate = entry.gstEnabled ? Math.min(100, Math.max(0, Number(gstRate !== undefined ? gstRate : entry.gstRate) || 0)) : 0;
    entry.gstAmount = entry.gstEnabled ? round2((entry.amountCharged * entry.gstRate) / 100) : 0;
    const payCalc = computePaymentFields({
      amountCharged: entry.amountCharged,
      discount: discount !== undefined ? discount : (entry.discount || 0),
      otherCharges: otherCharges !== undefined ? otherCharges : (entry.otherCharges || 0),
      gstAmount: entry.gstAmount,
      amountReceived: amountReceived !== undefined ? amountReceived : entry.amountReceived,
      direction: entry.direction
    });
    entry.discount = payCalc.discount;
    entry.otherCharges = payCalc.otherCharges;
    entry.totalAmount = payCalc.totalAmount;
    entry.amountReceived = payCalc.amountReceived;
    entry.balanceDue = payCalc.balanceDue;
    entry.paymentStatus = payCalc.paymentStatus;
    if (Array.isArray(invoiceItems)) entry.invoiceItems = invoiceItems;

    const categoryDoc = entry.categoryId ? await CrmWorkCategory.findOne({ _id: entry.categoryId, retailerId }).lean() : null;
    const { map: rateMap } = getRateChartMap();
    const profitCalc = computeProfitFromRateChart({
      amountCharged: entry.amountCharged,
      direction: entry.direction,
      entryKind: entry.entryKind,
      rateChartKey: entry.rateChartKey,
      categoryDoc,
      manualCostFee,
      rateMap
    });
    entry.costFee = profitCalc.costFee;
    entry.costFeeSource = profitCalc.costFeeSource;
    entry.profit = profitCalc.profit;

    await entry.save();
    res.json({ success: true, message: 'Entry updated.', entry });
  } catch (err) {
    console.error('[CRM Billing] PUT /entries/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/entries/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const permanent = req.query.permanent === 'true';

    if (permanent) {
      const deleted = await CrmQuickEntry.findOneAndDelete({ _id: req.params.id, retailerId });
      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Entry not found.' });
      }
      return res.json({ success: true, message: 'Entry permanently deleted.' });
    }

    // Soft-hide row from visible list while preserving transaction history & balance calculations
    const entry = await CrmQuickEntry.findOneAndUpdate(
      { _id: req.params.id, retailerId },
      { $set: { isHiddenFromList: true } },
      { returnDocument: 'after' }
    );
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Entry not found.' });
    }
    res.json({ success: true, message: 'Row removed from list. Balance calculations preserved.', entry });
  } catch (err) {
    console.error('[CRM Billing] DELETE /entries/:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 7. UNIFIED CASH BOOK & ANALYTICS (Day / Month / Custom + Today Hero KPIs)
// ---------------------------------------------------------------------------
router.get('/cashbook', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { mode = 'day', date, year, month, startDate, endDate } = req.query;

    const bounds = getPeriodBounds({ mode, date, year, month, startDate, endDate });
    if (bounds.error) {
      return res.status(400).json({ success: false, message: bounds.error });
    }

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const [balances, periodEntries, todayEntries, periodBills, todayBills, periodExpenses, todayExpenses, periodTxns, todayTxns] = await Promise.all([
      computeAllBalances(retailerId, bounds.start, bounds.end),
      CrmQuickEntry.find({ retailerId, entryDate: { $gte: bounds.start, $lte: bounds.end } }).sort({ entryDate: -1, createdAt: -1 }).lean(),
      CrmQuickEntry.find({ retailerId, entryDate: { $gte: todayStart, $lte: todayEnd } }).lean(),
      CustomerBill.find({ createdBy: retailerId, billDate: { $gte: bounds.start, $lte: bounds.end } }).lean(),
      CustomerBill.find({ createdBy: retailerId, billDate: { $gte: todayStart, $lte: todayEnd } }).lean(),
      BusinessExpense.find({ retailerId, expenseDate: { $gte: bounds.start, $lte: bounds.end } }).lean(),
      BusinessExpense.find({ retailerId, expenseDate: { $gte: todayStart, $lte: todayEnd } }).lean(),
      MoneyTransaction.find({ retailerId, status: 'Successful', transactionDate: { $gte: bounds.start, $lte: bounds.end } }).lean(),
      MoneyTransaction.find({ retailerId, status: 'Successful', transactionDate: { $gte: todayStart, $lte: todayEnd } }).lean()
    ]);

    // Today's Hero KPIs
    const todayQuickRev = todayEntries.filter((e) => e.direction === 'in').reduce((s, e) => s + (Number(e.totalAmount) || 0), 0);
    const todayQuickProfit = todayEntries.filter((e) => e.direction === 'in').reduce((s, e) => s + (Number(e.profit) || 0), 0);
    const todayQuickCost = todayEntries.filter((e) => e.direction === 'in').reduce((s, e) => s + (Number(e.costFee) || 0), 0);
    const todayQuickOut = todayEntries.filter((e) => e.direction === 'out').reduce((s, e) => s + (Number(e.totalAmount) || 0), 0);
    const todayBillRev = todayBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const todayTxnComm = todayTxns.reduce((s, t) => s + (Number(t.commissionAmount) || 0), 0);
    const todayExpTotal = todayExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
    const todayCashIn = todayEntries
      .filter((e) => e.direction === 'in' && (e.accountKind === 'cash' || e.paymentMode === 'Cash'))
      .reduce((s, e) => s + (Number(e.totalAmount) || 0), 0)
      + todayTxns.filter((t) => t.transactionType !== 'Online to Cash').reduce((s, t) => s + (Number(t.cashAmount) || 0), 0);
    const todayCashOut = todayEntries
      .filter((e) => e.direction === 'out' && (e.accountKind === 'cash' || e.paymentMode === 'Cash'))
      .reduce((s, e) => s + (Number(e.totalAmount) || 0), 0)
      + todayTxns.filter((t) => t.transactionType === 'Online to Cash').reduce((s, t) => s + (Number(t.netCashAmount || t.cashAmount) || 0), 0)
      + todayExpenses.filter((ex) => ex.paymentMode === 'Cash').reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

    // Selected Period KPIs
    const periodQuickIn = periodEntries.filter((e) => e.direction === 'in');
    const periodQuickOut = periodEntries.filter((e) => e.direction === 'out');
    const periodQuickRev = periodQuickIn.reduce((s, e) => s + (Number(e.totalAmount) || 0), 0);
    const periodQuickCost = periodQuickIn.reduce((s, e) => s + (Number(e.costFee) || 0), 0);
    const periodQuickProfit = periodQuickIn.reduce((s, e) => s + (Number(e.profit) || 0), 0);
    const periodBalanceDue = periodQuickIn.reduce((s, e) => s + (Number(e.balanceDue) || 0), 0);
    const periodQuickOutTotal = periodQuickOut.reduce((s, e) => s + (Number(e.totalAmount) || 0), 0);
    const periodBillRev = periodBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const periodTxnComm = periodTxns.reduce((s, t) => s + (Number(t.commissionAmount) || 0), 0);
    const periodTxnIn = periodTxns.reduce((s, t) => s + (t.transactionType === 'Online to Cash' ? (Number(t.onlineAmount || t.netOnlineAmount) || 0) : (Number(t.cashAmount) || 0)), 0);
    const periodTxnOut = periodTxns.reduce((s, t) => s + (t.transactionType === 'Online to Cash' ? (Number(t.netCashAmount || t.cashAmount) || 0) : (Number(t.netOnlineAmount) || 0)), 0);
    const periodExpTotal = periodExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

    // Category Breakdown
    const catMap = new Map();
    for (const e of periodQuickIn) {
      const key = e.categoryName || 'General';
      if (!catMap.has(key)) {
        catMap.set(key, { categoryName: key, count: 0, revenue: 0, costFee: 0, profit: 0 });
      }
      const bucket = catMap.get(key);
      bucket.count += 1;
      bucket.revenue = round2(bucket.revenue + (Number(e.amountCharged) || 0));
      bucket.costFee = round2(bucket.costFee + (Number(e.costFee) || 0));
      bucket.profit = round2(bucket.profit + (Number(e.profit) || 0));
    }

    const missingRateEntries = periodQuickIn.filter((e) => e.costFeeSource === 'missing').length;

    res.json({
      success: true,
      mode: bounds.mode,
      periodLabel: bounds.label,
      startDate: bounds.start,
      endDate: bounds.end,
      today: {
        revenue: round2(todayQuickRev + todayBillRev + todayTxnComm),
        quickEntryRevenue: round2(todayQuickRev),
        billRevenue: round2(todayBillRev),
        commissionEarned: round2(todayTxnComm),
        costFees: round2(todayQuickCost),
        profit: round2(todayQuickProfit + todayTxnComm - todayExpTotal - todayQuickOut),
        grossServiceProfit: round2(todayQuickProfit),
        cashIn: round2(todayCashIn),
        cashOut: round2(todayCashOut),
        entriesCount: todayEntries.length
      },
      period: {
        totalRevenue: round2(periodQuickRev + periodBillRev + periodTxnComm),
        quickEntryRevenue: round2(periodQuickRev),
        billRevenue: round2(periodBillRev),
        commissionEarned: round2(periodTxnComm),
        totalCostFees: round2(periodQuickCost),
        grossServiceProfit: round2(periodQuickProfit),
        totalOutflows: round2(periodQuickOutTotal + periodExpTotal),
        netProfit: round2(periodQuickProfit + periodTxnComm + periodBillRev - periodQuickOutTotal - periodExpTotal),
        balanceDue: round2(periodBalanceDue),
        entriesCount: periodEntries.length,
        billsCount: periodBills.length,
        txnsCount: periodTxns.length,
        expensesCount: periodExpenses.length,
        missingRateEntries
      },
      cashDrawer: balances.cashDrawer,
      accounts: balances.accounts,
      totals: balances.totals,
      moneySummary: {
        workMoney: round2(periodQuickRev + periodBillRev),
        workProfit: round2(periodQuickProfit),
        transactionMoneyIn: round2(periodTxnIn),
        transactionMoneyOut: round2(periodTxnOut),
        transactionCommission: round2(periodTxnComm),
        cashBalance: balances.cashDrawer.remainingCashBalance,
        bankBalance: balances.totals.totalBankBalance,
        walletBalance: balances.totals.totalWalletBalance,
        mbMitraWalletBalance: balances.totals.mbMitraWalletBalance,
        onlineBalance: balances.totals.totalOnlineBalance,
        totalRemainingMoney: balances.totals.totalLiquidBalance,
        balanceDue: round2(periodBalanceDue)
      },
      warnings: balances.warnings,
      categoryBreakdown: Array.from(catMap.values()).sort((a, b) => b.revenue - a.revenue),
      entries: periodEntries.filter((e) => !e.isHiddenFromList)
    });
  } catch (err) {
    console.error('[CRM Billing] GET /cashbook error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
