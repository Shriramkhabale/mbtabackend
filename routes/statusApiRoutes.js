const axios = require('axios');
const express = require('express');
const qs = require('qs');
const User = require('../models/User');
const SiteSettings = require('../models/SiteSettings');
const WalletTransaction = require('../models/WalletTransaction');
const verifyRetailer = require('../middleware/verifyRetailer');

const router = express.Router();

const STATUS_API_SERVICES = {
  aadhar_card_details_by_otp_api: {
    label: 'Aadhaar Card Details by OTP',
    url: 'https://api.dhboss.com/apicall/aadhar_card_details_by_otp_api/'
  },
  advance_pan_verification: {
    label: 'Advance PAN Verification',
    url: 'https://api.dhboss.com/apicall/advance_pan_verification/'
  },
  offline_aadhar_kyc: {
    label: 'Aadhaar Paperless Offline e-KYC',
    url: 'https://api.dhboss.com/apicall/offline_aadhar_kyc/'
  },
  pan_link_status: {
    label: 'PAN-Aadhaar Link Status',
    url: 'https://api.dhboss.com/apicall/pan_link_status/'
  },
  indiapost: {
    label: 'India Post Tracking',
    url: 'https://api.dhboss.com/apicall/indiapost/'
  },
  pro_pan_verification: {
    label: 'Pro PAN Verification by PAN Number',
    url: 'https://api.dhboss.com/apicall/pro_pan_verification/'
  }
};

const DYNAMIC_PERMISSION_IDS = [
  'dyn.servicesLink',
  'dyn.jobLinks',
  'dyn.admitCard',
  'dyn.formLinks',
  'dyn.vedioLink',
  'dyn.trainingLinks',
  'dyn.productLinks',
  'dyn.govtLinks',
  'dyn.print',
  'dyn.schorshipLinks',
  'dyn.statusApi'
];

const hasStatusApiPermission = (permissions) => {
  if (!Array.isArray(permissions)) return false;
  if (permissions.includes('none')) return false;
  if (permissions.includes('dyn.statusApi') || permissions.length === 0) return true;

  const hasDynamicMenuPermission = permissions.includes('dynamicMenus');
  const hasGranularDynamicPermission = permissions.some(permission =>
    DYNAMIC_PERMISSION_IDS.includes(permission)
  );
  return hasDynamicMenuPermission && !hasGranularDynamicPermission;
};

const redactProviderData = (value, apiKey) => {
  if (typeof value === 'string') {
    return apiKey ? value.split(apiKey).join('[redacted]') : value;
  }
  if (Array.isArray(value)) {
    return value.map(item => redactProviderData(item, apiKey));
  }
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    /status.?api|api.?key|secret|token/i.test(key)
      ? '[redacted]'
      : redactProviderData(child, apiKey)
  ]));
};

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const pickFirstValue = (source, keys) => {
  if (!source || typeof source !== 'object') return '';
  for (const key of keys) {
    const val = source[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
};

const normalizeProPanResponse = (providerData) => {
  const root = providerData && typeof providerData === 'object' ? providerData : {};
  const payload =
    (root.data && typeof root.data === 'object' && !Array.isArray(root.data) && root.data) ||
    (root.response && typeof root.response === 'object' && !Array.isArray(root.response) && root.response) ||
    (root.result && typeof root.result === 'object' && !Array.isArray(root.result) && root.result) ||
    root;

  const orNotAvailable = (val) => val || 'Not Available';

  return {
    pan_no: orNotAvailable(pickFirstValue(payload, ['pan_no', 'panno', 'pan'])),
    holder_name: orNotAvailable(pickFirstValue(payload, ['holder_name', 'full_name', 'name', 'pan_holder_name'])),
    father_name: orNotAvailable(pickFirstValue(payload, ['father_name', 'fathers_name', 'fatherName'])),
    first_name: orNotAvailable(pickFirstValue(payload, ['first_name', 'firstName'])),
    middle_name: orNotAvailable(pickFirstValue(payload, ['middle_name', 'middleName'])),
    last_name: orNotAvailable(pickFirstValue(payload, ['last_name', 'lastName'])),
    f_first_name: orNotAvailable(pickFirstValue(payload, ['f_first_name', 'father_first_name', 'fatherFirstName'])),
    f_middle_name: orNotAvailable(pickFirstValue(payload, ['f_middle_name', 'father_middle_name', 'fatherMiddleName'])),
    f_last_name: orNotAvailable(pickFirstValue(payload, ['f_last_name', 'father_last_name', 'fatherLastName'])),
    gender: orNotAvailable(pickFirstValue(payload, ['gender'])),
    dob: orNotAvailable(pickFirstValue(payload, ['dob', 'date_of_birth', 'dateOfBirth'])),
    category: orNotAvailable(pickFirstValue(payload, ['category', 'pan_type', 'type'])),
    link_status: orNotAvailable(
      typeof payload.aadhaar_linking_status === 'boolean'
        ? (payload.aadhaar_linking_status ? 'Linked' : 'Not Linked')
        : pickFirstValue(payload, ['link_status', 'aadhaar_seeding_status', 'aadhaar_linked', 'aadhaar_link_status'])
    )
  };
};

const normalizePanLinkResponse = (providerData) => {
  const root = providerData && typeof providerData === 'object' ? providerData : {};
  const payload =
    (root.data && typeof root.data === 'object' && !Array.isArray(root.data) && root.data) ||
    (root.response && typeof root.response === 'object' && !Array.isArray(root.response) && root.response) ||
    (root.result && typeof root.result === 'object' && !Array.isArray(root.result) && root.result) ||
    root;

  const orNotAvailable = (val) => (val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : 'Not Available');
  const linkedRaw = payload.linked !== undefined ? payload.linked : (payload.is_linked !== undefined ? payload.is_linked : pickFirstValue(payload, ['link_status', 'aadhaar_seeding_status', 'status']));
  const linkedVal = typeof linkedRaw === 'boolean' ? (linkedRaw ? 'Yes' : 'No') : orNotAvailable(linkedRaw);

  return {
    uid_number: orNotAvailable(pickFirstValue(payload, ['uid_number', 'uidno', 'aadhaar_number', 'aadhar_number'])),
    pan_number: orNotAvailable(pickFirstValue(payload, ['pan_number', 'panno', 'pan_no', 'pan'])),
    linked: linkedRaw !== undefined && linkedRaw !== null ? (typeof linkedRaw === 'boolean' ? (linkedRaw ? 'Yes' : 'No') : String(linkedRaw).trim()) : 'Not Available',
    message: payload.message !== undefined && payload.message !== null ? String(payload.message).trim() : (orNotAvailable(pickFirstValue(payload, ['msg', 'text', 'remarks']) || root.message))
  };
};

const getAadhaarOtpToken = (serviceId, providerData) => (
  serviceId === 'aadhar_card_details_by_otp_api' &&
  providerData &&
  typeof providerData.token === 'string'
    ? providerData.token
    : undefined
);

const getProviderTimeout = (serviceId, parameters) => (
  serviceId === 'aadhar_card_details_by_otp_api' &&
  typeof parameters.otp === 'string' &&
  parameters.otp.trim().length > 0 &&
  typeof parameters.token === 'string' &&
  parameters.token.length > 0
    ? 120000
    : 20000
);

const isProviderTimeout = error => (
  Boolean(error && ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code))
);

const requireStatusApiPermission = async (req, res, next) => {
  try {
    const user = await User.findOne({
      userId: req.retailer.userId,
      role: 'retailer',
      status: 'Approved'
    }).select('permissions');

    if (!user || !hasStatusApiPermission(user.permissions)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to use Status API.'
      });
    }

    req.statusApiUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
};

const validateParameters = (parameters) => {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    return 'Request parameters must be a JSON object.';
  }

  for (const [key, value] of Object.entries(parameters)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,49}$/.test(key)) {
      return 'Request parameter names may only contain letters, numbers, underscores, and hyphens.';
    }
    if (key.toLowerCase() === 'apikeyfill') {
      return 'Do not include the provider API key; the server adds it securely.';
    }
    if (!['string', 'number', 'boolean'].includes(typeof value) ||
        (typeof value === 'string' && value.length > 5000)) {
      return `Request parameter "${key}" must be a string, number, or boolean no longer than 5000 characters.`;
    }
  }

  if (Buffer.byteLength(JSON.stringify(parameters), 'utf8') > 16 * 1024) {
    return 'Request parameters exceed the 16 KB limit.';
  }

  return '';
};

const getStatusApiFeesMap = async () => {
  const setting = await SiteSettings.findOne({ key: 'status_api_fees' }).lean();
  if (!setting || !setting.value) return {};
  try {
    const parsed = typeof setting.value === 'string' ? JSON.parse(setting.value) : setting.value;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

router.get('/fees', async (req, res) => {
  try {
    const fees = await getStatusApiFeesMap();
    return res.json({ success: true, fees });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/fees', async (req, res) => {
  try {
    const incoming = req.body?.fees || {};
    const sanitized = {};
    for (const key of Object.keys(STATUS_API_SERVICES)) {
      sanitized[key] = Math.max(0, Number(incoming[key]) || 0);
    }
    await SiteSettings.findOneAndUpdate(
      { key: 'status_api_fees' },
      { key: 'status_api_fees', value: JSON.stringify(sanitized), updatedAt: new Date() },
      { upsert: true, new: true }
    );
    return res.json({ success: true, fees: sanitized });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/history', async (req, res) => {
  try {
    const items = await WalletTransaction.find({
      description: /^Status API/i
    }).sort({ createdAt: -1 }).limit(200).lean();
    return res.json({ success: true, items });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/run', verifyRetailer, requireStatusApiPermission, async (req, res) => {
  const { serviceId, parameters } = req.body || {};
  const normalizedServiceId = String(serviceId || '');
  if (!Object.prototype.hasOwnProperty.call(STATUS_API_SERVICES, normalizedServiceId)) {
    return res.status(400).json({ success: false, message: 'Select one of the available Status APIs.' });
  }
  const service = STATUS_API_SERVICES[normalizedServiceId];

  const parameterError = validateParameters(parameters);
  if (parameterError) {
    return res.status(400).json({ success: false, message: parameterError });
  }

  let providerParameters = parameters;
  if (normalizedServiceId === 'pro_pan_verification') {
    const normalizedPan = String(parameters.pan_no || '').trim().toUpperCase();
    if (!PAN_REGEX.test(normalizedPan)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid 10-character PAN number (e.g., ABCDE1234F).'
      });
    }
    providerParameters = { pan_no: normalizedPan };
  }

  const apiKey = String(process.env.StatusAPI || '').trim();
  if (!apiKey) {
    return res.status(503).json({ success: false, message: 'Status API is not configured on the server.' });
  }

  const feesMap = await getStatusApiFeesMap();
  const isAadhaarSendOtp = normalizedServiceId === 'aadhar_card_details_by_otp_api' && !(providerParameters.otp && providerParameters.token);
  const feeAmount = isAadhaarSendOtp ? 0 : Math.max(0, Number(feesMap[normalizedServiceId]) || 0);

  let fullUser = null;
  if (feeAmount > 0) {
    fullUser = await User.findOne({ userId: req.retailer.userId, role: 'retailer' });
    if (!fullUser || (fullUser.walletBalance || 0) < feeAmount) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Fee ₹${feeAmount} required. Current balance: ₹${((fullUser && fullUser.walletBalance) || 0).toFixed(2)}`
      });
    }
  }

  try {
    const response = await axios.post(
      service.url,
      qs.stringify({ ...providerParameters, apikeyfill: apiKey }),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: getProviderTimeout(normalizedServiceId, providerParameters),
        maxRedirects: 0,
        maxContentLength: 2 * 1024 * 1024,
        maxBodyLength: 16 * 1024
      }
    );

    const otpToken = getAadhaarOtpToken(normalizedServiceId, response.data);
    const panDetails = (normalizedServiceId === 'pro_pan_verification' || normalizedServiceId === 'advance_pan_verification')
      ? normalizeProPanResponse(response.data)
      : undefined;
    const panLinkDetails = normalizedServiceId === 'pan_link_status'
      ? normalizePanLinkResponse(response.data)
      : undefined;

    let updatedWalletBalance;
    if (!isAadhaarSendOtp) {
      try {
        if (feeAmount > 0 && fullUser) {
          const balanceBefore = fullUser.walletBalance || 0;
          fullUser.walletBalance = parseFloat((balanceBefore - feeAmount).toFixed(2));
          await fullUser.save();
          updatedWalletBalance = fullUser.walletBalance;
          await WalletTransaction.create({
            userId: fullUser.userId,
            transactionType: 'Debit',
            amount: feeAmount,
            balanceBefore,
            balanceAfter: fullUser.walletBalance,
            description: `Status API - ${service.label}`,
            referenceNumber: `SAPI${Date.now()}${Math.floor(100 + Math.random() * 900)}`,
            status: 'Success'
          });
        } else {
          await WalletTransaction.create({
            userId: req.retailer.userId,
            transactionType: 'Debit',
            amount: 0,
            balanceBefore: 0,
            balanceAfter: 0,
            description: `Status API - ${service.label}`,
            referenceNumber: `SAPI${Date.now()}${Math.floor(100 + Math.random() * 900)}`,
            status: 'Success'
          });
        }
      } catch (logErr) {
        console.error('[Status API] Failed to record wallet/history:', logErr.message);
      }
    }

    return res.json({
      success: true,
      service: service.label,
      data: redactProviderData(response.data, apiKey),
      ...(otpToken ? { otpToken } : {}),
      ...(panDetails ? { panDetails } : {}),
      ...(panLinkDetails ? { panLinkDetails } : {}),
      ...(updatedWalletBalance !== undefined ? { walletBalance: updatedWalletBalance } : {})
    });
  } catch (error) {
    if (error.response) {
      return res.status(502).json({
        success: false,
        message: 'The provider could not complete the Status API request.',
        data: redactProviderData(error.response.data, apiKey)
      });
    }

    const timedOut = isProviderTimeout(error);
    console.error('[Status API] Provider request failed:', {
      serviceId: normalizedServiceId,
      code: error.code || 'UNKNOWN',
      message: error.message
    });
    return res.status(timedOut ? 504 : 502).json({
      success: false,
      message: timedOut
        ? 'The provider timed out while processing this request. Check the provider request status before retrying; verification may already have completed.'
        : 'Could not connect to the Status API provider. Check provider availability and confirm the backend server outbound IP is whitelisted.'
    });
  }
});

module.exports = {
  router,
  STATUS_API_SERVICES,
  hasStatusApiPermission,
  validateParameters,
  redactProviderData,
  getAadhaarOtpToken,
  getProviderTimeout,
  isProviderTimeout,
  normalizeProPanResponse,
  normalizePanLinkResponse
};
