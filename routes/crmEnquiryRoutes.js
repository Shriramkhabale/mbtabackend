const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const mongoose = require('mongoose');

const CrmEnquiry = require('../models/CrmEnquiry');
const Task = require('../models/Task');
const { CrmQuickEntry } = require('../models/CrmBilling');
const { getNextTaskId } = require('../models/Counter');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function getReqRetailerId(req) {
  const fromHeader = req.headers['x-retailer-id'] || req.headers['x-user-id'];
  if (fromHeader && typeof fromHeader === 'string' && fromHeader.trim() && fromHeader.trim().toLowerCase() !== 'user') {
    let id = fromHeader.trim();
    if (id.includes('-EMP')) id = id.split('-EMP')[0].trim();
    return id;
  }
  const fromQuery = req.query.retailerId || req.query.userId;
  if (fromQuery && typeof fromQuery === 'string' && fromQuery.trim() && fromQuery.trim().toLowerCase() !== 'user') {
    let id = fromQuery.trim();
    if (id.includes('-EMP')) id = id.split('-EMP')[0].trim();
    return id;
  }
  const fromBody = req.body && (req.body.retailerId || req.body.userId);
  if (fromBody && typeof fromBody === 'string' && fromBody.trim() && fromBody.trim().toLowerCase() !== 'user') {
    let id = fromBody.trim();
    if (id.includes('-EMP')) id = id.split('-EMP')[0].trim();
    return id;
  }
  return 'MBTAR000010101';
}

function getReqActor(req) {
  const employeeUid = req.headers['x-employee-uid'] || (req.body && req.body.employeeUid);
  const employeeName = req.headers['x-employee-name'] || (req.body && req.body.employeeName);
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

function genId(prefix) {
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${stamp}${rand}`;
}

function getTodayString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildEnquiryQuery(id, retailerId) {
  const query = { retailerId };
  if (mongoose.Types.ObjectId.isValid(id)) {
    query.$or = [{ _id: id }, { enquiryId: id }];
  } else {
    query.enquiryId = id;
  }
  return query;
}

// ---------------------------------------------------------------------------
// 1. GET /api/crm/enquiries/summary - Summary Report KPIs
// ---------------------------------------------------------------------------
router.get('/summary', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { startDate, endDate } = req.query;

    const filter = { retailerId };
    if (startDate || endDate) {
      filter.enquiryDate = {};
      if (startDate) {
        const s = new Date(startDate);
        s.setHours(0, 0, 0, 0);
        if (!isNaN(s.getTime())) filter.enquiryDate.$gte = s;
      }
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        if (!isNaN(e.getTime())) filter.enquiryDate.$lte = e;
      }
    }

    const list = await CrmEnquiry.find(filter).lean();
    const todayStr = getTodayString();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    let todayCount = 0;
    let newCount = 0;
    let followUpCount = 0;
    let convertedTaskCount = 0;
    let convertedBillingCount = 0;
    let closedCount = 0;
    let dueFollowUps = 0;
    let totalQuotedValue = 0;
    let convertedQuotedValue = 0;
    const categoryBreakdown = {};

    for (const item of list) {
      const fee = Number(item.quotedFee) || 0;
      totalQuotedValue += fee;
      if (item.enquiryDate && new Date(item.enquiryDate) >= startOfToday) todayCount++;

      if (item.status === 'New') newCount++;
      else if (['Follow-Up', 'Interested', 'Awaiting Documents', 'Quote Shared', 'Call Back Later'].includes(item.status)) followUpCount++;
      else if (item.status === 'Converted to Task') {
        convertedTaskCount++;
        convertedQuotedValue += fee;
      } else if (item.status === 'Converted to Billing') {
        convertedBillingCount++;
        convertedQuotedValue += fee;
      } else if (['Closed / Lost', 'Not Interested'].includes(item.status)) closedCount++;

      if (
        item.expectedReturnDate &&
        item.expectedReturnDate <= todayStr &&
        ['New', 'Follow-Up', 'Interested', 'Awaiting Documents', 'Quote Shared', 'Call Back Later'].includes(item.status)
      ) {
        dueFollowUps++;
      }

      const cat = item.category || 'General';
      categoryBreakdown[cat] = (categoryBreakdown[cat] || 0) + 1;
    }

    const total = list.length;
    const convertedTotal = convertedTaskCount + convertedBillingCount;
    const conversionRate = total > 0 ? Math.round((convertedTotal / total) * 100) : 0;

    res.json({
      success: true,
      summary: {
        total,
        todayCount,
        newCount,
        followUpCount,
        dueFollowUps,
        convertedTaskCount,
        convertedBillingCount,
        convertedTotal,
        closedCount,
        conversionRate,
        totalQuotedValue: Math.round(totalQuotedValue * 100) / 100,
        convertedQuotedValue: Math.round(convertedQuotedValue * 100) / 100
      },
      categoryBreakdown
    });
  } catch (err) {
    console.error('[CRM Enquiry] GET /summary error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2. GET /api/crm/enquiries - List with search & filtering
// ---------------------------------------------------------------------------
router.get('/', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const { search, status, category, startDate, endDate, limit = 200 } = req.query;

    const filter = { retailerId };
    if (status && status !== 'ALL') filter.status = status;
    if (category && category !== 'ALL') filter.category = category;
    if (startDate || endDate) {
      filter.enquiryDate = {};
      if (startDate) {
        const s = new Date(startDate);
        s.setHours(0, 0, 0, 0);
        if (!isNaN(s.getTime())) filter.enquiryDate.$gte = s;
      }
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        if (!isNaN(e.getTime())) filter.enquiryDate.$lte = e;
      }
    }
    if (search && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { enquiryId: { $regex: q, $options: 'i' } },
        { customerName: { $regex: q, $options: 'i' } },
        { mobileNumber: { $regex: q, $options: 'i' } },
        { serviceName: { $regex: q, $options: 'i' } },
        { location: { $regex: q, $options: 'i' } },
        { notes: { $regex: q, $options: 'i' } }
      ];
    }

    const enquiries = await CrmEnquiry.find(filter)
      .sort({ enquiryDate: -1, createdAt: -1 })
      .limit(Math.min(500, Number(limit) || 200))
      .lean();

    res.json({ success: true, count: enquiries.length, enquiries });
  } catch (err) {
    console.error('[CRM Enquiry] GET / error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 3. POST /api/crm/enquiries - Log a walk-in lead / enquiry
// ---------------------------------------------------------------------------
router.post('/', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const actor = getReqActor(req);
    const {
      customerName,
      mobileNumber = '',
      serviceName,
      category = 'General',
      location = '',
      notes = '',
      expectedReturnDate = '',
      quotedFee = 0,
      enquiryDate
    } = req.body;

    if (!customerName || !String(customerName).trim()) {
      return res.status(400).json({ success: false, message: 'Customer name is required.' });
    }
    if (!serviceName || !String(serviceName).trim()) {
      return res.status(400).json({ success: false, message: 'Service requested is required.' });
    }

    const feeVal = Number(quotedFee || 0);
    if (!Number.isFinite(feeVal) || feeVal < 0) {
      return res.status(400).json({ success: false, message: 'Quoted fee cannot be negative.' });
    }

    const cleanMobile = String(mobileNumber || '').replace(/\D/g, '').slice(-10);
    const parsedDate = enquiryDate ? new Date(enquiryDate) : new Date();

    const enquiry = await CrmEnquiry.create({
      enquiryId: genId('ENQ'),
      retailerId,
      enquiryDate: isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
      customerName: String(customerName).trim(),
      mobileNumber: cleanMobile,
      serviceName: String(serviceName).trim(),
      category: String(category || 'General').trim(),
      location: String(location || '').trim(),
      notes: String(notes || '').trim(),
      expectedReturnDate: String(expectedReturnDate || '').trim(),
      quotedFee: Math.round(feeVal * 100) / 100,
      status: 'New',
      createdByRole: actor.role,
      createdByName: actor.name,
      createdByUid: actor.uid
    });

    res.status(201).json({ success: true, message: 'Enquiry logged successfully.', enquiry });
  } catch (err) {
    console.error('[CRM Enquiry] POST / error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 4. PUT /api/crm/enquiries/:id - Update enquiry details / status
// ---------------------------------------------------------------------------
router.put('/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const enquiry = await CrmEnquiry.findOne(buildEnquiryQuery(req.params.id, retailerId));
    if (!enquiry) {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }

    const { customerName, mobileNumber, serviceName, category, location, notes, expectedReturnDate, quotedFee, status } = req.body;
    if (customerName !== undefined && String(customerName).trim()) enquiry.customerName = String(customerName).trim();
    if (mobileNumber !== undefined) enquiry.mobileNumber = String(mobileNumber || '').replace(/\D/g, '').slice(-10);
    if (serviceName !== undefined && String(serviceName).trim()) enquiry.serviceName = String(serviceName).trim();
    if (category !== undefined) enquiry.category = String(category || 'General').trim();
    if (location !== undefined) enquiry.location = String(location || '').trim();
    if (notes !== undefined) enquiry.notes = String(notes || '').trim();
    if (expectedReturnDate !== undefined) enquiry.expectedReturnDate = String(expectedReturnDate || '').trim();
    if (quotedFee !== undefined) {
      const feeVal = Number(quotedFee);
      if (!Number.isFinite(feeVal) || feeVal < 0) {
        return res.status(400).json({ success: false, message: 'Quoted fee cannot be negative.' });
      }
      enquiry.quotedFee = Math.round(feeVal * 100) / 100;
    }
    const allowedStatuses = [
      'New',
      'Follow-Up',
      'Interested',
      'Awaiting Documents',
      'Quote Shared',
      'Call Back Later',
      'Converted to Task',
      'Converted to Billing',
      'Not Interested',
      'Closed / Lost'
    ];
    if (status && allowedStatuses.includes(status)) {
      enquiry.status = status;
    }

    await enquiry.save();
    res.json({ success: true, message: 'Enquiry updated.', enquiry });
  } catch (err) {
    console.error('[CRM Enquiry] PUT /:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 5. POST /api/crm/enquiries/:id/convert-to-task - Convert lead to Task (no schema dup)
// ---------------------------------------------------------------------------
router.post('/:id/convert-to-task', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const actor = getReqActor(req);
    const enquiry = await CrmEnquiry.findOne(buildEnquiryQuery(req.params.id, retailerId));
    if (!enquiry) {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }
    if (enquiry.convertedTaskId) {
      return res.json({
        success: true,
        alreadyConverted: true,
        message: `Already linked to Task ${enquiry.convertedTaskId}`,
        enquiry,
        taskId: enquiry.convertedTaskId
      });
    }

    const taskId = await getNextTaskId(retailerId);
    const today = getTodayString();
    const dueDate = enquiry.expectedReturnDate && enquiry.expectedReturnDate >= today
      ? enquiry.expectedReturnDate
      : today;

    const noteParts = [
      `Converted from Enquiry ${enquiry.enquiryId}`,
      enquiry.mobileNumber ? `Mobile: ${enquiry.mobileNumber}` : '',
      enquiry.location ? `Location: ${enquiry.location}` : '',
      enquiry.quotedFee ? `Quoted Fee: ₹${enquiry.quotedFee}` : '',
      enquiry.notes ? `Notes: ${enquiry.notes}` : ''
    ].filter(Boolean);

    const task = await Task.create({
      taskId,
      retailerId,
      title: `${enquiry.serviceName} — ${enquiry.customerName}`,
      description: noteParts.join(' | '),
      category: enquiry.category || 'General',
      startDate: today,
      dueDate,
      priority: 'Medium',
      workStatus: 'Pending',
      assignmentType: 'myself',
      assignedToName: actor.role === 'employee' ? actor.name : 'Retailer',
      assignedToUid: actor.uid,
      notes: noteParts.join('\n'),
      dynamicFields: enquiry.mobileNumber ? { applicantMobile: enquiry.mobileNumber } : {},
      operatedByUid: actor.uid,
      operatedByName: actor.name,
      createdBy: { uid: actor.uid, name: actor.name, role: actor.role },
      createdByName: actor.name,
      createdByRole: actor.role,
      createdByUid: actor.uid,
      statusHistory: [{
        fromStatus: null,
        toStatus: 'Pending',
        changedAt: new Date(),
        changedByUid: actor.uid,
        changedByName: actor.name,
        changedByRole: actor.role,
        remarks: `Created from Enquiry ${enquiry.enquiryId}`
      }]
    });

    enquiry.status = 'Converted to Task';
    enquiry.convertedTaskId = task.taskId;
    enquiry.convertedAt = new Date();
    await enquiry.save();

    res.status(201).json({
      success: true,
      message: `Converted to Task ${task.taskId}`,
      enquiry,
      task
    });
  } catch (err) {
    console.error('[CRM Enquiry] convert-to-task error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 6. POST /api/crm/enquiries/:id/convert-to-billing - Convert lead to Fast Billing Entry
// ---------------------------------------------------------------------------
router.post('/:id/convert-to-billing', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const actor = getReqActor(req);
    const enquiry = await CrmEnquiry.findOne(buildEnquiryQuery(req.params.id, retailerId));
    if (!enquiry) {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }
    if (enquiry.convertedBillingEntryId) {
      return res.json({
        success: true,
        alreadyConverted: true,
        message: `Already linked to Billing Entry ${enquiry.convertedBillingEntryId}`,
        enquiry,
        entryId: enquiry.convertedBillingEntryId
      });
    }

    const amount = Number(req.body.amount !== undefined ? req.body.amount : enquiry.quotedFee);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Quoted fee is ₹0. Please enter a valid amount greater than ₹0 before converting to Billing.'
      });
    }

    const paymentMode = ['Cash', 'Bank', 'Wallet', 'UPI'].includes(req.body.paymentMode) ? req.body.paymentMode : 'Cash';
    const isCash = paymentMode === 'Cash';

    const entry = await CrmQuickEntry.create({
      entryId: genId('QENT'),
      retailerId,
      entryDate: new Date(),
      direction: 'in',
      entryKind: 'service',
      categoryName: enquiry.serviceName || enquiry.category || 'General',
      customerType: 'default',
      customerName: enquiry.customerName || 'As a Customer',
      customerMobile: enquiry.mobileNumber || '',
      paymentMode,
      accountKind: isCash ? 'cash' : (paymentMode === 'Wallet' ? 'wallet' : 'bank'),
      accountId: isCash ? 'cash_drawer' : '',
      accountName: isCash ? 'Cash Drawer' : paymentMode,
      amountCharged: Math.round(amount * 100) / 100,
      costFee: 0,
      costFeeSource: 'missing',
      profit: Math.round(amount * 100) / 100,
      totalAmount: Math.round(amount * 100) / 100,
      remarks: `Converted from Enquiry ${enquiry.enquiryId}${enquiry.notes ? ` — ${enquiry.notes}` : ''}`,
      createdByRole: actor.role,
      createdByName: actor.name,
      createdByUid: actor.uid
    });

    enquiry.status = 'Converted to Billing';
    enquiry.convertedBillingEntryId = entry.entryId;
    enquiry.convertedAt = new Date();
    await enquiry.save();

    res.status(201).json({
      success: true,
      message: `Converted to Billing Entry ${entry.entryId} (₹${amount.toLocaleString('en-IN')})`,
      enquiry,
      entry
    });
  } catch (err) {
    console.error('[CRM Enquiry] convert-to-billing error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 7. DELETE /api/crm/enquiries/:id - Delete enquiry
// ---------------------------------------------------------------------------
router.delete('/:id', async (req, res) => {
  try {
    const retailerId = getReqRetailerId(req);
    const deleted = await CrmEnquiry.findOneAndDelete(buildEnquiryQuery(req.params.id, retailerId));
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Enquiry not found.' });
    }
    res.json({ success: true, message: 'Enquiry deleted.' });
  } catch (err) {
    console.error('[CRM Enquiry] DELETE /:id error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
