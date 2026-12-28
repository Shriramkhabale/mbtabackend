const express = require('express');
const router = express.Router();
const https = require('https');
const fs = require('fs');
const multer = require('multer');
const { spawn } = require('child_process');
const PanCardApplication = require('../models/PanCardApplication');
const EtdsTransaction = require('../models/EtdsTransaction');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const path = require('path');
const { cloudinary } = require('../cloudinaryConfig');
const { uploadFileToR2, getObjectFromR2 } = require('../utils/r2Storage');
const { notifyAdmin, notifyRetailer } = require('../socket/notificationService');
const { getPythonExecutable } = require('../utils/toolHelpers');
const { verifySessionToken } = require('../utils/sessionToken');

const authorizePanApplication = async (req, res, next) => {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const session = match && verifySessionToken(match[1], ['retailer', 'admin', 'staff']);
    if (!session) {
      return res.status(401).json({ success: false, message: 'Please log in again to access this document.' });
    }

    const application = await PanCardApplication.findById(req.params.id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    if (session.role === 'retailer') {
      const retailer = await User.findOne({
        userId: session.userId,
        role: 'retailer',
        status: 'Approved'
      });
      if (!retailer || String(application.userId).toLowerCase() !== session.userId.toLowerCase()) {
        return res.status(403).json({ success: false, message: 'You can only access your own PAN application documents.' });
      }
    }

    req.panApplication = application;
    next();
  } catch (error) {
    next(error);
  }
};

// Configure isolated temp storage for Photo & PDF Reducer
const REDUCER_TEMP_DIR = path.join(__dirname, '..', 'uploads', 'temp', 'reducer');
if (!fs.existsSync(REDUCER_TEMP_DIR)) {
  fs.mkdirSync(REDUCER_TEMP_DIR, { recursive: true });
}

const reducerStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, REDUCER_TEMP_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    cb(null, `red_${Date.now()}_${Math.random().toString(36).substring(2, 8)}_${safeBase}${ext}`);
  }
});

const reducerUpload = multer({
  storage: reducerStorage,
  limits: { fileSize: 40 * 1024 * 1024 } // 40 MB max input file size
});

const DISABLED_ETDS_TAB_IDS = new Set([
  'epan_kyc',
  'epan_correction_otp',
  'epan_sign_photo',
  'epan_correction_sign_photo'
]);
const DISABLED_ETDS_MESSAGE = 'Please submit this E-PAN service through its provider authorization flow.';

const emitNotificationSafely = (notificationPromise) => {
  notificationPromise.catch(error => console.error('Notification delivery error:', error));
};

const uploadPanAsset = async (asset, folder, publicId) => {
  if (!asset || !asset.startsWith('data:')) return asset || '';

  const match = asset.match(/^data:([^;]+);base64,(.*)$/s);
  if (!match) throw new Error('Invalid base64 asset data.');

  const contentType = match[1].trim();
  const buffer = Buffer.from(match[2], 'base64');
  const extMap = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
  };
  const ext = extMap[contentType.toLowerCase()] || 'bin';
  const cleanFolder = String(folder || 'pan').replace(/^\/+|\/+$/g, '');
  const key = `${cleanFolder}/${publicId}.${ext}`;

  await uploadFileToR2({ key, body: buffer, contentType });
  return `r2://${key}`;
};

const migrateLegacyPanDocuments = async (application) => {
  let changed = false;
  const details = application.details && typeof application.details === 'object'
    ? { ...application.details }
    : {};

  const photoUrl = await uploadPanAsset(
    application.photoUrl || details.photoUrl,
    'mb_mitra/pan-applications',
    `${application.ackNumber}_photo`
  );
  if (photoUrl && photoUrl !== application.photoUrl) {
    application.photoUrl = photoUrl;
    details.photoUrl = photoUrl;
    changed = true;
  }

  const signatureUrl = await uploadPanAsset(
    application.signatureUrl || details.signatureUrl,
    'mb_mitra/pan-applications',
    `${application.ackNumber}_signature`
  );
  if (signatureUrl && signatureUrl !== application.signatureUrl) {
    application.signatureUrl = signatureUrl;
    details.signatureUrl = signatureUrl;
    changed = true;
  }

  const documents = Array.isArray(application.additionalDocuments)
    ? application.additionalDocuments
    : [];
  for (let index = 0; index < documents.length; index += 1) {
    const document = documents[index];
    if (document.dataUrl && document.dataUrl.startsWith('data:')) {
      document.dataUrl = await uploadPanAsset(
        document.dataUrl,
        'mb_mitra/pan-applications/additional-documents',
        `${application.ackNumber}_${index}_${Date.now()}`
      );
      changed = true;
    }
  }

  if (changed) {
    application.details = details;
    application.markModified('details');
    application.markModified('additionalDocuments');
    await application.save();
  }

  return application;
};

const panConfigFile = path.join(__dirname, '..', 'panTabsConfig.json');

const defaultPanTabsConfig = [
  {
    id: 'manual_new_pan',
    label: 'Manual New PAN',
    icon: '📄',
    fee: 107,
    badge: 'Form 49A Physical',
    description: 'Detailed manual PAN Application with Photo & Signature Upload support.',
    fields: [
      { name: 'category', label: 'CATEGORY OF APPLICANT', type: 'select', options: ['INDIVIDUAL', 'FIRM', 'BODY OF INDIVIDUALS', 'TRUST', 'ASSOCIATION OF PERSONS', 'LOCAL AUTHORITY', 'COMPANY', 'HINDU UNDIVIDED FAMILY', 'LIMITED LIABILITY PARTNERSHIP', 'ARTIFICIAL JURIDICAL PERSON', 'GOVERNMENT'], required: true, hidden: false, formType: 'Both' },
      { name: 'aadhaarNumber', label: 'AADHAAR NO', type: 'text', placeholder: '12 DIGITS UID NO', required: true, hidden: false, formType: 'Form 93' },
      { name: 'proofOfDob', label: 'PROOF OF DOB', type: 'select', options: ['ABHA HEALTH GOVT ID CARD (CENTRAL GOVT)', 'AADHAAR CARD ISSUED BY UIDAI', 'BIRTH CERTIFICATE ISSUED BY MUNICIPALITY', 'MATRICULATION / 10TH PASSING CERTIFICATE', 'PASSPORT', 'DRIVING LICENSE'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'title', label: 'TITLE', type: 'select', options: ['SELECT', 'SHRI', 'SMT', 'KUMARI'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'lastName', label: 'LAST NAME / SURNAME', type: 'text', placeholder: 'LAST NAME / SURNAME', required: true, hidden: false, formType: 'Form 93' },
      { name: 'firstName', label: 'FIRST NAME', type: 'text', placeholder: 'FIRST NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'middleName', label: 'MIDDLE NAME', type: 'text', placeholder: 'MIDDLE NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'isSingleParent', label: 'WHETHER MOTHER/FATHER IS A SINGLE PARENT', type: 'select', options: ['NO', 'YES'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'fatherLastName', label: "FATHER'S LAST NAME", type: 'text', placeholder: 'FATHER LAST NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'fatherFirstName', label: "FATHER'S FIRST NAME", type: 'text', placeholder: 'FATHER FIRST NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'fatherMiddleName', label: "FATHER'S MIDDLE NAME", type: 'text', placeholder: 'FATHER MIDDLE NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'motherLastName', label: "MOTHER'S LAST NAME", type: 'text', placeholder: 'MOTHER LAST NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'motherFirstName', label: "MOTHER'S FIRST NAME", type: 'text', placeholder: 'MOTHER FIRST NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'motherMiddleName', label: "MOTHER'S MIDDLE NAME", type: 'text', placeholder: 'MOTHER MIDDLE NAME', required: false, hidden: false, formType: 'Form 93' },
      { name: 'nameAsPerAadhaar', label: 'NAME AS PER AADHAAR', type: 'text', placeholder: 'NAME AS PER AADHAAR', required: true, hidden: false, formType: 'Form 93' },
      { name: 'gender', label: 'GENDER', type: 'select', options: ['SELECT', 'MALE', 'FEMALE', 'TRANSGENDER'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'dob', label: 'DATE OF BIRTH', type: 'date', required: true, hidden: false, formType: 'Form 93' },
      { name: 'mobileNumber', label: 'MOBILE NO.', type: 'tel', placeholder: 'MOBILE NO.', required: true, hidden: false, formType: 'Both' },
      { name: 'email', label: 'EMAIL ID', type: 'email', placeholder: 'EMAIL ID', required: true, hidden: false, formType: 'Both' },
      { name: 'flatNo', label: 'FLAT/DOOR/BLOCK NO', type: 'text', placeholder: 'FLAT/DOOR/BLOCK NO', required: true, hidden: false, formType: 'Form 93' },
      { name: 'premises', label: 'PREMISES/BUILDING/VILLAGE', type: 'text', placeholder: 'PREMISES/BUILDING/VILLAGE', required: true, hidden: false, formType: 'Form 93' },
      { name: 'roadStreet', label: 'ROAD/STREET/POST OFFICE', type: 'text', placeholder: 'ROAD/STREET/LANE/POST OFFICE', required: true, hidden: false, formType: 'Form 93' },
      { name: 'areaTaluka', label: 'AREA/TALUKA/SUB DIVISION', type: 'text', placeholder: 'AREA/TALUKA/SUB DIVISION', required: true, hidden: false, formType: 'Form 93' },
      { name: 'state', label: 'STATE', type: 'select', options: ['PLEASE SELECT', 'MAHARASHTRA', 'KARNATAKA', 'GUJARAT', 'DELHI', 'UTTAR PRADESH', 'MADHYA PRADESH', 'TAMIL NADU'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'district', label: 'TOWN/DISTRICT', type: 'select', options: ['SELECT', 'MUMBAI', 'PUNE', 'NAGPUR', 'THANE', 'BANGALORE', 'KOLHAPUR'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'pincode', label: 'PINCODE', type: 'text', placeholder: 'PINCODE', required: true, hidden: false, formType: 'Form 93' },
      { name: 'commFlatNo', label: 'OFFICE FLAT/DOOR/BLOCK NO', type: 'text', placeholder: 'OFFICE FLAT NO', required: false, hidden: false, formType: 'Both' },
      { name: 'commPremises', label: 'OFFICE PREMISES/BUILDING/VILLAGE', type: 'text', placeholder: 'OFFICE PREMISES', required: false, hidden: false, formType: 'Both' },
      { name: 'commRoadStreet', label: 'OFFICE ROAD/STREET/POST OFFICE', type: 'text', placeholder: 'OFFICE ROAD STREET', required: false, hidden: false, formType: 'Both' },
      { name: 'commAreaTaluka', label: 'OFFICE AREA/TALUKA/SUB DIVISION', type: 'text', placeholder: 'OFFICE AREA TALUKA', required: false, hidden: false, formType: 'Both' },
      { name: 'commState', label: 'OFFICE STATE', type: 'select', options: ['PLEASE SELECT', 'MAHARASHTRA', 'KARNATAKA', 'GUJARAT', 'DELHI', 'UTTAR PRADESH', 'MADHYA PRADESH', 'TAMIL NADU'], required: false, hidden: false, formType: 'Both' },
      { name: 'commDistrict', label: 'OFFICE TOWN/DISTRICT', type: 'select', options: ['SELECT', 'MUMBAI', 'PUNE', 'NAGPUR', 'THANE', 'BANGALORE', 'KOLHAPUR'], required: false, hidden: false, formType: 'Both' },
      { name: 'commPincode', label: 'OFFICE PINCODE', type: 'text', placeholder: 'OFFICE PINCODE', required: false, hidden: false, formType: 'Both' },
      { name: 'proofOfIdentity', label: 'PROOF OF IDENTITY', type: 'select', options: ['AADHAAR CARD ISSUED BY THE UNIQUE IDENTIFICATION AUTHORITY OF INDIA', 'VOTER ID CARD', 'PASSPORT', 'DRIVING LICENSE'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'proofOfAddress', label: 'PROOF OF ADDRESS', type: 'select', options: ['AADHAAR CARD ISSUED BY THE UNIQUE IDENTIFICATION AUTHORITY OF INDIA', 'VOTER ID CARD', 'PASSPORT', 'ELECTRICITY BILL'], required: true, hidden: false, formType: 'Form 93' },
      { name: 'photoUrl', label: 'Upload Applicant Photo', type: 'file', required: false, hidden: false, formType: 'Form 93' },
      { name: 'signatureUrl', label: 'Upload Applicant Signature', type: 'file', required: false, hidden: false, formType: 'Form 93' },
      // Form 94 (Non-Individual / Other Entities) Fields
      { name: 'entityName', label: '1. NAME OF FIRM / ENTITY', type: 'text', placeholder: 'ENTER FULL NAME OF FIRM', required: true, formType: 'Form 94', hidden: false },
      { name: 'dateOfIncorporation', label: '2. DATE OF INCORPORATION / AGREEMENT / TRUST DEED / FORMATION', type: 'date', required: true, formType: 'Form 94', hidden: false },
      { name: 'registrationNumber', label: 'REGISTRATION NUMBER (FOR COMPANY, FIRM, LLP, TRUST, ETC.)', type: 'text', placeholder: 'ENTER REGISTRATION / CIN NO.', required: false, formType: 'Form 94', hidden: false },
      { name: 'tin', label: 'TAXPAYER IDENTIFICATION NUMBER (TIN IN COUNTRY OF RESIDENCE, IF ANY)', type: 'text', placeholder: 'ENTER TIN IN COUNTRY OF RESIDENCE (IF APPLICABLE)', required: false, formType: 'Both', hidden: false },
      { name: 'stdCode', label: 'STD CODE', type: 'text', placeholder: 'STD', required: false, formType: 'Form 94', hidden: false },
      { name: 'landlineNumber', label: 'LANDLINE NO. WITH STD CODE', type: 'text', placeholder: 'LANDLINE NO.', required: false, formType: 'Form 94', hidden: false },
      { name: 'proofOfIncorporation', label: 'PROOF OF INCORPORATION / AGREEMENT / DEED', type: 'select', options: ['REGISTRATION CERTIFICATE ISSUED BY REGISTRAR OF COMPANIES', 'PARTNERSHIP DEED', 'TRUST DEED', 'LLP AGREEMENT', 'CERTIFICATE OF INCORPORATION'], required: true, formType: 'Form 94', hidden: false },
      { name: 'verifierName', label: 'AUTHORIZED SIGNATORY / VERIFIER NAME', type: 'text', placeholder: 'AUTHORIZED SIGNATORY / VERIFIER NAME', required: true, formType: 'Form 94', hidden: false },
      { name: 'designation', label: 'DESIGNATION OF SIGNATORY', type: 'select', options: ['PARTNER', 'DIRECTOR', 'TRUSTEE', 'AUTHORISED SIGNATORY', 'PROPRIETOR', 'KARTA'], required: true, formType: 'Form 94', hidden: false },
      { name: 'proofOfIncorporationUrl', label: 'UPLOAD REGISTRATION CERTIFICATE (ROC / DEED)', type: 'file', required: false, formType: 'Form 94', hidden: false }
    ]
  },
  {
    id: 'epan_kyc',
    label: 'E-Pan Kyc',
    icon: '📲',
    fee: 107,
    badge: 'PAN CARD Service Documents Upload',
    description: 'Instant E-KYC application using Aadhaar OTP / Biometric verification.',
    fields: [
      { name: 'applicantName', label: 'Applicant Full Name (As per Aadhaar)', type: 'text', placeholder: 'Enter full name of applicant...', icon: '👤', required: true, hidden: false },
      { name: 'fatherName', label: "Father's Full Name", type: 'text', placeholder: "Enter father's full name...", icon: '👨‍👦', required: true, hidden: false },
      { name: 'dob', label: 'Date of Birth (DOB)', type: 'date', icon: '📅', required: true, hidden: false },
      { name: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female', 'Transgender'], icon: '🚻', required: true, hidden: false },
      { name: 'mobileNumber', label: 'Mobile Number', type: 'tel', placeholder: '10-digit mobile number...', icon: '📱', required: true, hidden: false },
      { name: 'email', label: 'Email Address', type: 'email', placeholder: 'Enter email for e-PAN soft copy...', icon: '📧', required: true, hidden: false },
      { name: 'aadhaarNumber', label: '12-Digit Aadhaar Number', type: 'text', placeholder: '12-digit Aadhaar number...', icon: '🆔', required: true, hidden: false }
    ]
  },
  {
    id: 'epan_correction',
    label: 'PAN Correction',
    icon: '📝',
    fee: 107,
    badge: 'PAN Update Service',
    description: 'Update or correct personal details on your existing PAN Card record.',
    fields: [
      // Primary & Common Fields (Both Form 93 & Form 94)
      { name: 'category', label: 'CATEGORY OF APPLICANT', type: 'select', options: ['INDIVIDUAL', 'FIRM', 'BODY OF INDIVIDUALS', 'TRUST', 'ASSOCIATION OF PERSONS', 'LOCAL AUTHORITY', 'COMPANY', 'HINDU UNDIVIDED FAMILY', 'LIMITED LIABILITY PARTNERSHIP', 'ARTIFICIAL JURIDICAL PERSON', 'GOVERNMENT'], required: true, formType: 'Both', hidden: false },
      { name: 'panNumber', label: 'EXISTING PAN NUMBER', type: 'text', placeholder: 'e.g. ABCDE1234F', required: true, formType: 'Both', hidden: false },

      // Form 93 (Individual Specific Fields)
      { name: 'aadhaarNumber', label: 'AADHAAR NO', type: 'text', placeholder: '12 DIGITS UID NO', required: true, formType: 'Form 93', hidden: false },
      { name: 'title', label: 'TITLE', type: 'select', options: ['SELECT', 'SHRI', 'SMT', 'KUMARI'], required: true, formType: 'Form 93', hidden: false },
      { name: 'firstName', label: 'FIRST NAME', type: 'text', placeholder: 'FIRST NAME', required: true, formType: 'Form 93', hidden: false },
      { name: 'middleName', label: 'MIDDLE NAME', type: 'text', placeholder: 'MIDDLE NAME', required: false, formType: 'Form 93', hidden: false },
      { name: 'lastName', label: 'LAST NAME / SURNAME', type: 'text', placeholder: 'LAST NAME / SURNAME', required: true, formType: 'Form 93', hidden: false },
      { name: 'nameAsPerAadhaar', label: 'NAME AS PER AADHAAR', type: 'text', placeholder: 'NAME AS PER AADHAAR', required: true, formType: 'Form 93', hidden: false },
      { name: 'gender', label: 'GENDER', type: 'select', options: ['SELECT', 'MALE', 'FEMALE', 'TRANSGENDER'], required: true, formType: 'Form 93', hidden: false },
      { name: 'dob', label: 'DATE OF BIRTH', type: 'date', required: true, formType: 'Form 93', hidden: false },
      { name: 'addressType', label: 'ADDRESS TYPE', type: 'select', options: ['RESIDENCE', 'OFFICE'], required: true, formType: 'Form 93', hidden: false },
      { name: 'parentToPrint', label: 'NAME OF PARENT TO PRINT ON PAN CARD', type: 'select', options: ['Father', 'Mother'], required: true, formType: 'Form 93', hidden: false },
      { name: 'fatherFirstName', label: "FATHER'S FIRST NAME", type: 'text', placeholder: "FATHER'S FIRST NAME", required: true, formType: 'Form 93', hidden: false },
      { name: 'fatherMiddleName', label: "FATHER'S MIDDLE NAME", type: 'text', placeholder: "FATHER'S MIDDLE NAME", required: false, formType: 'Form 93', hidden: false },
      { name: 'fatherLastName', label: "FATHER'S LAST NAME", type: 'text', placeholder: "FATHER'S LAST NAME", required: true, formType: 'Form 93', hidden: false },
      { name: 'motherFirstName', label: "MOTHER'S FIRST NAME", type: 'text', placeholder: "MOTHER'S FIRST NAME", required: false, formType: 'Form 93', hidden: false },
      { name: 'motherMiddleName', label: "MOTHER'S MIDDLE NAME", type: 'text', placeholder: "MOTHER'S MIDDLE NAME", required: false, formType: 'Form 93', hidden: false },
      { name: 'motherLastName', label: "MOTHER'S LAST NAME", type: 'text', placeholder: "MOTHER'S LAST NAME", required: false, formType: 'Form 93', hidden: false },
      { name: 'proofOfDob', label: 'PROOF OF DATE OF BIRTH', type: 'select', options: ['AADHAAR CARD', 'BIRTH CERTIFICATE', '10TH CERTIFICATE', 'PASSPORT'], required: true, formType: 'Form 93', hidden: false },
      { name: 'passportNumber', label: 'PASSPORT NUMBER (IF APPLICABLE)', type: 'text', placeholder: 'PASSPORT NUMBER', required: false, formType: 'Form 93', hidden: false },
      { name: 'photoUrl', label: 'UPLOAD APPLICANT PHOTO', type: 'file', required: false, formType: 'Form 93', hidden: false },
      { name: 'proofOfDobUrl', label: 'UPLOAD DATE OF BIRTH PROOF', type: 'file', required: false, formType: 'Form 93', hidden: false },

      // Form 94 (Non-Individual Specific Fields - Part A)
      { name: 'entityName', label: '1. NAME OF FIRM / ENTITY', type: 'text', placeholder: 'ENTER FULL NAME OF FIRM', required: true, formType: 'Form 94', hidden: false },
      { name: 'dateOfIncorporation', label: '2. DATE OF INCORPORATION / AGREEMENT / TRUST DEED / FORMATION', type: 'date', required: true, formType: 'Form 94', hidden: false },
      { name: 'registrationNumber', label: 'REGISTRATION NUMBER (FOR COMPANY, FIRM, LLP, TRUST, ETC.)', type: 'text', placeholder: 'ENTER REGISTRATION / CIN NO.', required: false, formType: 'Form 94', hidden: false },
      { name: 'tin', label: 'TAXPAYER IDENTIFICATION NUMBER (TIN IN COUNTRY OF RESIDENCE, IF ANY)', type: 'text', placeholder: 'ENTER TIN IN COUNTRY OF RESIDENCE (IF APPLICABLE)', required: false, formType: 'Both', hidden: false },
      { name: 'stdCode', label: 'STD CODE', type: 'text', placeholder: 'STD', required: false, formType: 'Form 94', hidden: false },
      { name: 'landlineNumber', label: 'LANDLINE NO. WITH STD CODE', type: 'text', placeholder: 'LANDLINE NO.', required: false, formType: 'Form 94', hidden: false },

      // Common Contact & Address Fields (Both Form 93 & Form 94)
      { name: 'mobileNumber', label: 'MOBILE NO.', type: 'tel', placeholder: '10-DIGIT MOBILE NO.', required: true, formType: 'Both', hidden: false },
      { name: 'email', label: 'EMAIL ID', type: 'email', placeholder: 'OFFICIAL EMAIL ID', required: true, formType: 'Both', hidden: false },
      { name: 'flatNo', label: 'FLAT / DOOR / BUILDING', type: 'text', placeholder: 'FLAT / DOOR / BUILDING', required: true, formType: 'Both', hidden: false },
      { name: 'roadStreet', label: 'ROAD / STREET / BLOCK / SECTOR', type: 'text', placeholder: 'ROAD / STREET / BLOCK / SECTOR', required: true, formType: 'Both', hidden: false },
      { name: 'postOffice', label: 'POST OFFICE', type: 'text', placeholder: 'POST OFFICE', required: true, formType: 'Both', hidden: false },
      { name: 'areaTaluka', label: 'AREA / LOCALITY / TOWN / CITY', type: 'text', placeholder: 'AREA / LOCALITY / TOWN / CITY', required: true, formType: 'Both', hidden: false },
      { name: 'state', label: 'STATE / UNION TERRITORY', type: 'select', options: ['PLEASE SELECT', 'MAHARASHTRA', 'KARNATAKA', 'GUJARAT', 'DELHI', 'UTTAR PRADESH', 'MADHYA PRADESH', 'TAMIL NADU', 'ANDHRA PRADESH', 'BIHAR', 'RAJASTHAN', 'WEST BENGAL'], required: true, formType: 'Both', hidden: false },
      { name: 'district', label: 'DISTRICT', type: 'select', options: ['SELECT', 'MUMBAI', 'PUNE', 'NAGPUR', 'THANE', 'BANGALORE', 'KOLHAPUR', 'AHMEDABAD', 'SURAT', 'JAIPUR', 'LUCKNOW', 'PATNA', 'KOLKATA', 'HYDERABAD', 'CHENNAI'], required: true, formType: 'Both', hidden: false },
      { name: 'country', label: 'COUNTRY / REGION', type: 'text', placeholder: 'INDIA', required: true, formType: 'Both', hidden: false },
      { name: 'pincode', label: 'PIN / ZIP CODE', type: 'text', placeholder: 'PIN / ZIP CODE', required: true, formType: 'Both', hidden: false },

      // Part B - Declarations & Proof Documents (Both & Form 94)
      { name: 'proofOfIdentity', label: 'PROOF OF IDENTITY', type: 'select', options: ['AADHAAR CARD', 'VOTER ID CARD', 'PASSPORT', 'DRIVING LICENSE', 'CERTIFICATE OF INCORPORATION / REGISTRATION', 'PARTNERSHIP DEED', 'TRUST DEED', 'LLP AGREEMENT'], required: true, formType: 'Both', hidden: false },
      { name: 'proofOfAddress', label: 'PROOF OF ADDRESS', type: 'select', options: ['AADHAAR CARD', 'VOTER ID CARD', 'PASSPORT', 'UTILITY BILL', 'BANK STATEMENT', 'REGISTRATION CERTIFICATE'], required: true, formType: 'Both', hidden: false },
      { name: 'proofOfIncorporation', label: 'PROOF OF INCORPORATION / AGREEMENT / DEED', type: 'select', options: ['REGISTRATION CERTIFICATE ISSUED BY REGISTRAR OF COMPANIES', 'PARTNERSHIP DEED', 'TRUST DEED', 'LLP AGREEMENT', 'CERTIFICATE OF INCORPORATION'], required: true, formType: 'Form 94', hidden: false },
      { name: 'copyOfPan', label: 'PROOF OF PAN', type: 'select', options: ['COPY OF PAN CARD ATTACHED', 'PAN ALLOTMENT LETTER ATTACHED', 'NO PAN COPY ATTACHED'], required: false, formType: 'Both', hidden: false },
      { name: 'verifierName', label: 'AUTHORIZED SIGNATORY / VERIFIER NAME', type: 'text', placeholder: 'AUTHORIZED SIGNATORY / VERIFIER NAME', required: true, formType: 'Form 94', hidden: false },
      { name: 'designation', label: 'DESIGNATION OF SIGNATORY', type: 'select', options: ['PARTNER', 'DIRECTOR', 'TRUSTEE', 'AUTHORISED SIGNATORY', 'PROPRIETOR', 'KARTA'], required: true, formType: 'Form 94', hidden: false },

      // Supporting Document Uploads
      { name: 'signatureUrl', label: 'UPLOAD APPLICANT / SIGNATORY SIGNATURE', type: 'file', required: false, formType: 'Both', hidden: false },
      { name: 'proofOfIncorporationUrl', label: 'UPLOAD REGISTRATION CERTIFICATE (ROC / DEED)', type: 'file', required: false, formType: 'Form 94', hidden: false },
      { name: 'proofOfIdentityUrl', label: 'UPLOAD IDENTITY PROOF', type: 'file', required: false, formType: 'Both', hidden: false },
      { name: 'proofOfAddressUrl', label: 'UPLOAD ADDRESS PROOF', type: 'file', required: false, formType: 'Both', hidden: false }
    ]
  },
  {
    id: 'find_pan_aadhaar',
    label: 'Find My PAN',
    icon: '🔍',
    fee: 107,
    badge: 'Aadhaar to PAN lookup',
    description: 'Find an existing PAN using the Aadhaar number.',
    fields: []
  },
  {
    id: 'epan_correction_otp',
    label: 'E-Pan Correction',
    icon: '⚡',
    fee: 107,
    badge: 'PAPER LESS E-Pan Correction OTP Base',
    description: 'Paperless E-Pan Correction OTP Base application.',
    fields: []
  },
  {
    id: 'epan_sign_photo',
    label: 'EPan (Sign&Photo)',
    icon: '📸',
    fee: 107,
    badge: 'PAPER LESS E- Pan Card Upload photo And Sign',
    description: 'Paperless E-Pan Card with photo and sign upload.',
    fields: []
  },
  {
    id: 'epan_correction_sign_photo',
    label: 'E Pan Correction photo with sign',
    icon: '✍️',
    fee: 107,
    badge: 'PAPER LESS E-Pan Correction photo with sign',
    description: 'Paperless E-Pan Correction with photo and sign.',
    fields: []
  }
];

let panTabsConfig = defaultPanTabsConfig;
try {
  if (fs.existsSync(panConfigFile)) {
    const raw = fs.readFileSync(panConfigFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      panTabsConfig = parsed.map(tab => {
        const def = defaultPanTabsConfig.find(d => d.id === tab.id);
        // If epan_correction only had fields without formType or missing Form 94, upgrade it to full def.fields
        if (tab.id === 'epan_correction' && (!tab.fields || tab.fields.length <= 31 || !tab.fields.some(f => f.formType === 'Form 94'))) {
          return { ...tab, fields: def ? def.fields : [] };
        }
        return tab;
      });

      // Merge any default tabs that may not be in panTabsConfig.json yet
      defaultPanTabsConfig.forEach(defTab => {
        if (!panTabsConfig.some(t => t.id === defTab.id)) {
          panTabsConfig.push(defTab);
        }
      });
    }
  }
} catch (e) {
  console.error('Error loading panTabsConfig.json:', e);
}

// GET dynamic PAN Card service sub-tabs configuration
router.get('/tabs', (req, res) => {
  const sanitized = panTabsConfig.map(tab => ({
    ...tab,
    fields: (tab.fields || []).map(f => {
      if (f.name === 'state') return { ...f, label: (f.label && f.label !== 'state') ? f.label : 'STATE' };
      if (f.name === 'district') return { ...f, label: (f.label && f.label !== 'district') ? f.label : 'TOWN/DISTRICT' };
      if (f.name && (f.name.startsWith('comm') || f.name.startsWith('office'))) {
        const cleanLabel = f.label ? f.label.replace(/\s*\(FORM 94\)/gi, '').trim() : f.label;
        return { ...f, label: cleanLabel, formType: 'Both' };
      }
      return f;
    })
  }));
  res.json(sanitized);
});

// Official PAN correction form supplied with this project. The browser uses it
// as the immutable background when creating a completed two-page PAN CR PDF.
router.get('/correction-template', (req, res) => {
  res.sendFile(path.join(__dirname, '..', '..', 'PAN CR individual.pdf'));
});

// POST & PUT update dynamic PAN Card service sub-tabs & form fields configuration (Admin)
const handleSaveTabs = (req, res) => {
  try {
    const listToSave = Array.isArray(req.body)
      ? req.body
      : (req.body && (req.body.tabs || req.body.panTabsConfigList)) || null;

    if (Array.isArray(listToSave)) {
      panTabsConfig = listToSave;
      try {
        fs.writeFileSync(panConfigFile, JSON.stringify(panTabsConfig, null, 2), 'utf8');
      } catch (err) {
        console.error('Error writing panTabsConfig.json:', err);
      }
      return res.json({ success: true, message: 'PAN Forms configuration updated successfully!', tabs: panTabsConfig });
    } else {
      return res.status(400).json({ success: false, message: 'Invalid payload. Expected an array of tab configurations.' });
    }
  } catch (err) {
    console.error('Error updating PAN tabs config:', err);
    res.status(500).json({ success: false, message: 'Failed to update PAN forms config' });
  }
};

router.post('/tabs', handleSaveTabs);
router.put('/tabs', handleSaveTabs);


// POST submit a new PAN card application
router.post('/submit', async (req, res) => {
  try {
    const {
      userId,
      applicationType,
      applicantName,
      fatherName,
      dob,
      gender,
      mobileNumber,
      email,
      aadhaarNumber,
      panNumber,
      panType,
      photoUrl,
      signatureUrl,
      remarks
    } = req.body;

    const requestedType = String(applicationType || '').trim().toLowerCase();
    const disabledEtdsTab = panTabsConfig.find(tab =>
      DISABLED_ETDS_TAB_IDS.has(tab.id) &&
      (String(tab.id).toLowerCase() === requestedType || String(tab.label || '').trim().toLowerCase() === requestedType)
    );
    const isEpanCorrectionRequest = requestedType === 'epan_correction_otp' ||
      requestedType === 'e-pan correction' ||
      (disabledEtdsTab && disabledEtdsTab.id === 'epan_correction_otp');
    if (isEpanCorrectionRequest) {
      const details = req.body.details && typeof req.body.details === 'object' ? req.body.details : {};
      const correctionFields = {
        title: req.body.title || details.title,
        firstName: req.body.firstName || details.firstname,
        middleName: req.body.middleName || details.middlename,
        lastName: req.body.lastName || details.lastname,
        panNumber: req.body.panNumber || details.pan,
        dob: req.body.dob || details.dateofbirth,
        mobileNumber: req.body.mobileNumber || details.mobileno,
        email: req.body.email || details.emailid
      };
      const missingFields = Object.entries(correctionFields)
        .filter(([name]) => name !== 'firstName' && name !== 'middleName')
        .filter(([, value]) => !String(value || '').trim())
        .map(([name]) => name);

      if (missingFields.length) {
        return res.status(400).json({
          success: false,
          message: `Please provide all required PAN correction fields: ${missingFields.join(', ')}.`
        });
      }

      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(String(correctionFields.panNumber).trim())) {
        return res.status(400).json({ success: false, message: 'Please provide a valid PAN number.' });
      }
      if (!['shri', 'smt', 'kumari'].includes(String(correctionFields.title).trim().toLowerCase())) {
        return res.status(400).json({ success: false, message: 'Please provide a valid title.' });
      }
      for (const name of ['firstName', 'middleName', 'lastName']) {
        if (String(correctionFields[name] || '').trim().length > 25) {
          return res.status(400).json({ success: false, message: `${name} cannot exceed 25 characters.` });
        }
      }
      const dobValue = String(correctionFields.dob).trim();
      const isoDob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dobValue);
      const providerDob = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dobValue);
      const dobParts = isoDob
        ? [Number(isoDob[1]), Number(isoDob[2]), Number(isoDob[3])]
        : providerDob
          ? [Number(providerDob[3]), Number(providerDob[2]), Number(providerDob[1])]
          : null;
      const parsedDob = dobParts ? new Date(Date.UTC(dobParts[0], dobParts[1] - 1, dobParts[2])) : null;
      if (!parsedDob || parsedDob.getUTCFullYear() !== dobParts[0] ||
          parsedDob.getUTCMonth() !== dobParts[1] - 1 || parsedDob.getUTCDate() !== dobParts[2]) {
        return res.status(400).json({ success: false, message: 'Please provide a valid date of birth.' });
      }
      if (!/^\d{10}$/.test(String(correctionFields.mobileNumber).trim())) {
        return res.status(400).json({ success: false, message: 'Mobile number must be exactly 10 digits.' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(correctionFields.email).trim())) {
        return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
      }
      if (String(correctionFields.email).trim().length > 75) {
        return res.status(400).json({ success: false, message: 'Email address cannot exceed 75 characters.' });
      }
    }

    const disabledEtdsAliases = new Set([
      'aadhaar otp new pan',
      'e-pan kyc',
      'e-pan correction',
      'epan (sign&photo)',
      'e pan correction photo with sign'
    ]);
    if (DISABLED_ETDS_TAB_IDS.has(requestedType) || disabledEtdsTab || disabledEtdsAliases.has(requestedType)) {
      return res.status(503).json({ success: false, message: DISABLED_ETDS_MESSAGE });
    }

    if (!userId || !applicationType || !applicantName || !mobileNumber || !email) {
      return res.status(400).json({ success: false, message: 'Please fill in all mandatory fields.' });
    }

    if (applicationType === 'E-PAN Correction' && !panNumber) {
      return res.status(400).json({ success: false, message: 'Existing PAN card number is required for correction.' });
    }

    // Validate application type — accept both built-in and any dynamically created tab labels
    const validBuiltInTypes = ['E-PAN KYC', 'Manual New PAN', 'Aadhaar OTP New PAN', 'E-PAN Correction', 'E-PAN Signature & Photo', 'Already PAN'];
    const dynamicTabLabels = panTabsConfig.map(t => t.label);
    const allValidTypes = [...new Set([...validBuiltInTypes, ...dynamicTabLabels])];
    if (!allValidTypes.includes(applicationType)) {
      return res.status(400).json({ success: false, message: 'Invalid PAN application type.' });
    }

    // Resolve fee from tab config — find matching tab by label or id
    const matchedTab = panTabsConfig.find(t =>
      t.label === applicationType ||
      t.id === applicationType ||
      (t.id === 'manual_new_pan' && applicationType === 'Manual New PAN') ||
      (t.id === 'epan_kyc' && (applicationType === 'Aadhaar OTP New PAN' || applicationType === 'E-PAN KYC')) ||
      (t.id === 'epan_correction' && (applicationType === 'Already PAN' || applicationType === 'E-PAN Correction'))
    );
    const feeAmount = (matchedTab && typeof matchedTab.fee === 'number') ? matchedTab.fee : 107;

    // Check user balance
    const user = await User.findOne({ userId: { $regex: new RegExp(`^${userId}$`, 'i') } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    if (user.walletBalance < feeAmount) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Fee ₹${feeAmount} required. Current balance: ₹${user.walletBalance.toFixed(2)}`
      });
    }

    // Generate Acknowledgement Number (e.g. MBM2026090212345)
    const randomDigits = Math.floor(10000 + Math.random() * 90000);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const ackNumber = `MBM${dateStr}${randomDigits}`;

    // Store hosted URLs instead of keeping the browser's base64 data in MongoDB.
    const uploadedPhotoUrl = await uploadPanAsset(
      photoUrl,
      'mb_mitra/pan-applications',
      `${ackNumber}_photo`
    );
    const uploadedSignatureUrl = await uploadPanAsset(
      signatureUrl,
      'mb_mitra/pan-applications',
      `${ackNumber}_signature`
    );
    const applicationDetails = {
      ...(req.body.details || req.body.manualData || {}),
      ...(uploadedPhotoUrl ? { photoUrl: uploadedPhotoUrl } : {}),
      ...(uploadedSignatureUrl ? { signatureUrl: uploadedSignatureUrl } : {})
    };

    // Deduct fee from user wallet
    const balanceBefore = user.walletBalance;
    user.walletBalance -= feeAmount;
    await user.save();

    // Log wallet debit transaction
    const newTx = new WalletTransaction({
      userId: user.userId,
      transactionType: 'Debit',
      amount: feeAmount,
      balanceBefore,
      balanceAfter: user.walletBalance,
      description: `PAN Application Fee - ${applicationType} (Ack: ${ackNumber})`,
      referenceNumber: ackNumber,
      status: 'Success'
    });
    await newTx.save();

    // Save PAN application
    const application = new PanCardApplication({
      userId: user.userId,
      applicationType,
      applicantName,
      fatherName: fatherName || '',
      dob: dob || '',
      gender: gender || 'Male',
      mobileNumber,
      email,
      aadhaarNumber: aadhaarNumber || '',
      panNumber: panNumber || '',
      panType: panType || 'Physical PAN Card & e-PAN',
      photoUrl: uploadedPhotoUrl,
      signatureUrl: uploadedSignatureUrl,
      feeAmount,
      ackNumber,
      status: 'Submitted',
      remarks: remarks || '',
      details: applicationDetails
    });

    await application.save();

    emitNotificationSafely(notifyAdmin(req.app.get('io'), {
      type: 'pan_application_submitted',
      title: 'New PAN application received',
      message: `${application.userId} submitted a ${application.applicationType} application.`,
      data: { applicationId: application._id, userId: application.userId, ackNumber: application.ackNumber }
    }));

    res.status(201).json({
      success: true,
      message: `PAN Application (${applicationType}) submitted successfully!`,
      ackNumber,
      feeDeducted: feeAmount,
      walletBalance: user.walletBalance,
      application
    });

  } catch (error) {
    console.error('PAN Application Submit Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error submitting application.' });
  }
});

// GET all PAN applications analytics & retailer submission stats for SuperAdmin
router.get('/stats', async (req, res) => {
  try {
    const applications = await PanCardApplication.find()
      .select('-photoUrl -signatureUrl -proofOfIdentityUrl -proofOfAddressUrl -proofOfDobUrl -proofOfOtherUrl -raPhotoUrl -details.photoUrl -details.signatureUrl -details.proofOfIdentityUrl -details.proofOfAddressUrl -details.proofOfDobUrl -details.proofOfOtherUrl -details.raPhotoUrl')
      .sort({ createdAt: -1 })
      .lean();
    const totalApplications = applications.length;

    const uniqueRetailersMap = {};
    let submittedCount = 0;
    let inProgressCount = 0;
    let approvedCount = 0;
    let completedCount = 0;
    let rejectedCount = 0;

    applications.forEach(app => {
      const uId = app.userId || 'Unknown Retailer';
      if (!uniqueRetailersMap[uId]) {
        uniqueRetailersMap[uId] = {
          userId: uId,
          totalCount: 0,
          manualCount: 0,
          ekycCount: 0,
          correctionCount: 0,
          latestSubmission: app.createdAt,
          statuses: { Submitted: 0, 'In Progress': 0, Approved: 0, Completed: 0, Rejected: 0 }
        };
      }

      uniqueRetailersMap[uId].totalCount += 1;
      
      const type = (app.applicationType || '').toLowerCase();
      if (type.includes('manual')) uniqueRetailersMap[uId].manualCount += 1;
      else if (type.includes('correction') || type.includes('already')) uniqueRetailersMap[uId].correctionCount += 1;
      else uniqueRetailersMap[uId].ekycCount += 1;

      const st = app.status || 'Submitted';
      if (uniqueRetailersMap[uId].statuses[st] !== undefined) {
        uniqueRetailersMap[uId].statuses[st] += 1;
      } else {
        uniqueRetailersMap[uId].statuses[st] = 1;
      }

      if (st.toLowerCase() === 'submitted') submittedCount++;
      else if (st.toLowerCase() === 'in progress') inProgressCount++;
      else if (st.toLowerCase() === 'approved') approvedCount++;
      else if (st.toLowerCase() === 'completed') completedCount++;
      else if (st.toLowerCase() === 'rejected') rejectedCount++;
    });

    const retailerList = Object.values(uniqueRetailersMap);

    res.json({
      success: true,
      totalApplications,
      uniqueRetailersCount: retailerList.length,
      statusCounts: {
        Submitted: submittedCount,
        InProgress: inProgressCount,
        Approved: approvedCount,
        Completed: completedCount,
        Rejected: rejectedCount
      },
      retailers: retailerList,
      applications
    });
  } catch (error) {
    console.error('Error fetching PAN stats:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET all PAN applications for Admin
router.get('/all', async (req, res) => {
  try {
    const applications = await PanCardApplication.find().sort({ createdAt: -1 }).lean();
    const appIds = applications.map(a => a._id);
    const etdsList = await EtdsTransaction.find({ applicationId: { $in: appIds } }).select('applicationId tid providerAcknowledgementNumber').lean();
    const etdsMap = new Map();
    etdsList.forEach(e => {
      if (e.applicationId) etdsMap.set(e.applicationId.toString(), e);
    });

    const enriched = applications.map(app => {
      const etds = etdsMap.get(app._id.toString());
      const tid = app.tid || etds?.tid || app.details?.tid || '';
      const nsdlAckNo = app.nsdlAckNo || etds?.providerAcknowledgementNumber || app.nsdlReceiptNumber || app.details?.NsdlAckNo || app.details?.nsdlAckNo || '';
      return {
        ...app,
        tid,
        nsdlAckNo
      };
    });

    res.json({ success: true, applications: enriched });
  } catch (error) {
    console.error('Error fetching all PAN applications:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT update status, remarks and receipt of a PAN application (Admin)
router.put('/status/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, adminRemarks, receiptUrl, nsdlReceiptNumber, nsdlAckNo, tid, actorRole, isRefundNeeded } = req.body;

    const application = await PanCardApplication.findById(id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    if (status) application.status = status;
    if (adminRemarks !== undefined) application.adminRemarks = adminRemarks;
    if (nsdlReceiptNumber !== undefined) {
      application.nsdlReceiptNumber = nsdlReceiptNumber;
      if (!application.nsdlAckNo && nsdlReceiptNumber) {
        application.nsdlAckNo = nsdlReceiptNumber;
      }
    }
    if (nsdlAckNo !== undefined) application.nsdlAckNo = nsdlAckNo;
    if (tid !== undefined) application.tid = tid;

    let refundMsg = '';
    // Auto-refund fee to retailer wallet if status is set to Rejected and not previously refunded
    if (status === 'Rejected' && !application.isRefunded && (isRefundNeeded !== false)) {
      const user = await User.findOne({ userId: { $regex: new RegExp(`^${application.userId}$`, 'i') } });
      if (user) {
        const refundAmt = application.feeAmount || 107;
        const balanceBefore = user.walletBalance;
        user.walletBalance += refundAmt;
        await user.save();

        const refundTx = new WalletTransaction({
          userId: user.userId,
          transactionType: 'Credit',
          amount: refundAmt,
          balanceBefore,
          balanceAfter: user.walletBalance,
          description: `Refund for Rejected PAN Application (${application.ackNumber})`,
          referenceNumber: `REF-${application.ackNumber}`,
          status: 'Success'
        });
        await refundTx.save();

        application.isRefunded = true;
        application.refundAmount = refundAmt;
        refundMsg = ` Fee ₹${refundAmt} refunded to retailer wallet (${user.userId}).`;
      }
    }

    if (receiptUrl) {
      let finalReceipt = receiptUrl;
      if (receiptUrl.startsWith('data:')) {
        finalReceipt = await uploadPanAsset(receiptUrl, 'mb_mitra/pan-receipts', `${application.ackNumber}_approved_receipt`);
      }
      application.receiptUrl = finalReceipt;
    }

    await application.save();

    if (String(actorRole || '').toLowerCase() === 'retailer') {
      emitNotificationSafely(notifyAdmin(req.app.get('io'), {
        type: 'pan_application_status_updated_by_retailer',
        title: 'Retailer updated PAN application',
        message: `${application.userId} updated PAN application ${application.ackNumber} to ${application.status}.`,
        data: { applicationId: application._id, userId: application.userId, status: application.status, adminRemarks: application.adminRemarks, nsdlReceiptNumber: application.nsdlReceiptNumber }
      }));
    } else {
      emitNotificationSafely(notifyRetailer(req.app.get('io'), application.userId, {
        type: 'pan_application_status_updated',
        title: 'PAN application updated',
        message: `Your PAN application ${application.ackNumber} status is '${application.status}'${application.isRefunded ? ' (Fee Refunded to Wallet)' : ''}${application.receiptUrl ? ' and approved receipt is available.' : '.'}`,
        data: { applicationId: application._id, status: application.status, adminRemarks: application.adminRemarks, receiptUrl: application.receiptUrl, nsdlReceiptNumber: application.nsdlReceiptNumber, isRefunded: application.isRefunded }
      }));
    }

    res.json({
      success: true,
      message: `PAN Application status updated to '${application.status}' successfully!${refundMsg}`,
      application
    });
  } catch (error) {
    console.error('Error updating PAN application status:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE a PAN application (Retailer / Admin)
// Once Approved/Completed by Admin, Retailer cannot delete or remove!
router.delete('/application/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const role = (req.query.role || req.body.role || '').toLowerCase();
    const userId = req.query.userId || req.body.userId || '';

    const application = await PanCardApplication.findById(id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    const currentStatus = (application.status || 'Submitted').toLowerCase();
    const isApprovedOrCompleted = currentStatus === 'approved' || currentStatus === 'completed' || currentStatus === 'success';

    // Retailer CANNOT delete if approved/completed by admin!
    if (role !== 'admin' && isApprovedOrCompleted) {
      return res.status(403).json({
        success: false,
        message: 'This PAN application has already been completed successfully and cannot be deleted or removed.'
      });
    }

    await PanCardApplication.findByIdAndDelete(id);

    res.json({
      success: true,
      message: 'PAN Application deleted successfully.'
    });
  } catch (error) {
    console.error('Error deleting PAN application:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST upload approved receipt PDF/Image for a PAN application (Admin)
router.post('/upload-receipt/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { receiptUrl, nsdlReceiptNumber } = req.body;

    if (!receiptUrl) {
      return res.status(400).json({ success: false, message: 'Receipt data/URL is required.' });
    }

    const application = await PanCardApplication.findById(id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    let finalReceipt = receiptUrl;
    if (receiptUrl.startsWith('data:')) {
      finalReceipt = await uploadPanAsset(receiptUrl, 'mb_mitra/pan-receipts', `${application.ackNumber}_approved_receipt`);
    }
    application.receiptUrl = finalReceipt;
    application.status = 'Approved';
    if (nsdlReceiptNumber !== undefined) {
      application.nsdlReceiptNumber = nsdlReceiptNumber;
      if (!application.nsdlAckNo && nsdlReceiptNumber) {
        application.nsdlAckNo = nsdlReceiptNumber;
      }
    }
    if (req.body.nsdlAckNo !== undefined) application.nsdlAckNo = req.body.nsdlAckNo;
    if (req.body.tid !== undefined) application.tid = req.body.tid;
    await application.save();

    emitNotificationSafely(notifyRetailer(req.app.get('io'), application.userId, {
      type: 'pan_approved_receipt_uploaded',
      title: '📄 Approved PAN Application Receipt Uploaded!',
      message: `Admin uploaded approved receipt for PAN application ${application.ackNumber}.`,
      data: { applicationId: application._id, ackNumber: application.ackNumber, receiptUrl: finalReceipt, nsdlReceiptNumber: application.nsdlReceiptNumber }
    }));

    res.json({
      success: true,
      message: 'Approved PAN Application Receipt uploaded and sent to retailer successfully!',
      application
    });
  } catch (error) {
    console.error('Error uploading approved PAN receipt:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT update full details of a PAN application (Admin Direct Editing)
router.put('/update-application/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      applicantName,
      fatherName,
      dob,
      gender,
      mobileNumber,
      email,
      aadhaarNumber,
      panNumber,
      details
    } = req.body;

    const application = await PanCardApplication.findById(id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    if (applicantName !== undefined) application.applicantName = applicantName;
    if (fatherName !== undefined) application.fatherName = fatherName;
    if (dob !== undefined) application.dob = dob;
    if (gender !== undefined) application.gender = gender;
    if (mobileNumber !== undefined) application.mobileNumber = mobileNumber;
    if (email !== undefined) application.email = email;
    if (aadhaarNumber !== undefined) application.aadhaarNumber = aadhaarNumber;
    if (panNumber !== undefined) application.panNumber = panNumber;
    if (req.body.nsdlAckNo !== undefined) application.nsdlAckNo = req.body.nsdlAckNo;
    if (req.body.tid !== undefined) application.tid = req.body.tid;
    if (req.body.nsdlReceiptNumber !== undefined) application.nsdlReceiptNumber = req.body.nsdlReceiptNumber;

    if (details && typeof details === 'object') {
      if (details.photoUrl) application.photoUrl = details.photoUrl;
      if (details.signatureUrl) application.signatureUrl = details.signatureUrl;
      application.details = { ...(application.details || {}), ...details };
      application.markModified('details');
    }

    await application.save();

    emitNotificationSafely(notifyRetailer(req.app.get('io'), application.userId, {
      type: 'pan_application_details_updated',
      title: 'PAN application details changed',
      message: `An admin updated the details of PAN application ${application.ackNumber}.`,
      data: { applicationId: application._id, ackNumber: application.ackNumber }
    }));

    res.json({
      success: true,
      message: 'PAN Application details updated successfully!',
      application
    });
  } catch (error) {
    console.error('Error updating PAN application details:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET the latest PAN application, including Cloudinary document URLs.
router.get('/application/:id', authorizePanApplication, async (req, res) => {
  try {
    const applicationWithHostedDocuments = await migrateLegacyPanDocuments(req.panApplication);
    res.json({ success: true, application: applicationWithHostedDocuments });
  } catch (error) {
    console.error('Error fetching PAN application:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Serve a PAN document inline with a browser-compatible content type.
router.get('/application/:id/document/:documentKey', authorizePanApplication, async (req, res) => {
  try {
    const application = req.panApplication;
    const details = application.details && typeof application.details === 'object'
      ? application.details
      : {};
    let documentUrl = '';
    if (req.params.documentKey === 'photo') {
      documentUrl = application.photoUrl || details.photoUrl;
    } else if (req.params.documentKey === 'signature') {
      documentUrl = application.signatureUrl || details.signatureUrl;
    } else if (req.params.documentKey === 'receipt') {
      documentUrl = application.receiptUrl || '';
    } else {
      const document = application.additionalDocuments.id(req.params.documentKey);
      documentUrl = document?.dataUrl || '';
    }

    if (!documentUrl) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    if (documentUrl.startsWith('data:')) {
      const match = documentUrl.match(/^data:([^;]+);base64,(.*)$/s);
      if (!match) return res.status(400).json({ success: false, message: 'Invalid document data.' });
      res.set('Content-Type', match[1]);
      res.set('Content-Disposition', 'inline');
      return res.send(Buffer.from(match[2], 'base64'));
    }

    if (documentUrl.startsWith('r2://')) {
      const key = documentUrl.slice(5);
      const r2Obj = await getObjectFromR2(key);
      const chunks = [];
      for await (const chunk of r2Obj.body) {
        chunks.push(chunk);
      }
      res.set('Content-Type', r2Obj.contentType || 'application/octet-stream');
      res.set('Content-Disposition', 'inline');
      return res.send(Buffer.concat(chunks));
    }

    const cloudinaryResponse = await fetch(documentUrl);
    if (!cloudinaryResponse.ok) {
      return res.status(502).json({ success: false, message: 'Unable to fetch document from Cloudinary.' });
    }

    const lowerDocumentUrl = documentUrl.toLowerCase();
    const responseContentType = cloudinaryResponse.headers.get('content-type') || '';
    const isPdf = lowerDocumentUrl.includes('.pdf') || lowerDocumentUrl.includes('/raw/');
    const contentType = isPdf
      ? 'application/pdf'
      : (responseContentType || 'image/jpeg');
    const documentBuffer = Buffer.from(await cloudinaryResponse.arrayBuffer());
    res.set('Content-Type', contentType);
    res.set('Content-Disposition', 'inline');
    return res.send(documentBuffer);
  } catch (error) {
    console.error('Error serving PAN document:', error);
    res.status(500).json({ success: false, message: error.message || 'Unable to load document.' });
  }
});

// Add a follow-up document to an existing application. This does not create a
// new application or deduct from the retailer's wallet.
router.put('/:id/documents', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, name, document } = req.body;

    if (!userId || !document || typeof document !== 'string') {
      return res.status(400).json({ success: false, message: 'A document and retailer ID are required.' });
    }

    if (!document.startsWith('data:')) {
      return res.status(400).json({ success: false, message: 'Please upload a valid PDF or image file.' });
    }

    const application = await PanCardApplication.findById(id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'PAN application not found.' });
    }

    if (application.userId.toLowerCase() !== String(userId).toLowerCase()) {
      return res.status(403).json({ success: false, message: 'You can only add documents to your own applications.' });
    }

    const documentUrl = await uploadPanAsset(
      document,
      'mb_mitra/pan-applications/additional-documents',
      `${application.ackNumber}_${Date.now()}`
    );

    application.additionalDocuments = Array.isArray(application.additionalDocuments)
      ? application.additionalDocuments
      : [];
    application.additionalDocuments.push({
      name: (name || 'Additional document').trim().slice(0, 100),
      dataUrl: documentUrl,
      uploadedBy: application.userId
    });
    await application.save();

    res.json({ success: true, message: 'Document added to the application.', application });
  } catch (error) {
    console.error('Error adding PAN application document:', error);
    res.status(500).json({ success: false, message: error.message || 'Unable to add document.' });
  }
});

// POST /api/pancard/mpan-lookup — find an existing PAN using Aadhaar via mpan.in
router.post('/mpan-lookup', async (req, res) => {
  try {
    const { aadhaarNumber, userId, tabFee } = req.body;

    if (!aadhaarNumber || !/^\d{12}$/.test(String(aadhaarNumber).trim())) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 12-digit Aadhaar number.' });
    }

    // Trim the key — .env values can have trailing whitespace
    const apiKey = (process.env.PAN_API || '').trim();
    if (!apiKey) {
      return res.status(500).json({ success: false, message: 'PAN API key not configured on server.' });
    }

    // Fetch user and check wallet balance
    const userDoc = await User.findOne({ userId });
    if (!userDoc) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Use the fee sent from the frontend (tab fee ₹107), fall back to 107
    const fee = (tabFee && !isNaN(Number(tabFee))) ? Number(tabFee) : 107;
    const currentBalance = parseFloat(userDoc.walletBalance || 0);
    if (currentBalance < fee) {
      return res.status(400).json({
        success: false,
        message: `Insufficient wallet balance. Required ₹${fee}, available ₹${currentBalance.toFixed(2)}.`
      });
    }

    // Call mpan.in API — api_key + aadhaar
    const aadhaarClean = String(aadhaarNumber).trim();
    const payload = JSON.stringify({ api_key: apiKey, aadhaar: aadhaarClean });

    const apiResponse = await new Promise((resolve, reject) => {
      const options = {
        hostname: 'mpan.in',
        path: '/api/pan.php',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        }
      };
      const apiReq = https.request(options, (apiRes) => {
        let data = '';
        apiRes.on('data', (chunk) => { data += chunk; });
        apiRes.on('end', () => {
          try {
            resolve({ statusCode: apiRes.statusCode, body: JSON.parse(data) });
          } catch (e) {
            reject(new Error(`PAN API returned an invalid response (HTTP ${apiRes.statusCode || 'unknown'}).`));
          }
        });
      });
      apiReq.on('error', reject);
      apiReq.setTimeout(15000, () => { apiReq.destroy(); reject(new Error('PAN API request timed out')); });
      apiReq.write(payload);
      apiReq.end();
    });

    const apiResult = apiResponse.body && typeof apiResponse.body === 'object' && !Array.isArray(apiResponse.body)
      ? apiResponse.body
      : {};
    const providerMessage = [apiResult.message, apiResult.error, apiResult.detail, apiResult.error_description, apiResult.msg]
      .find(value => typeof value === 'string' && value.trim());
    const pan = typeof apiResult.pan === 'string' ? apiResult.pan.trim() : '';
    const lookupSucceeded = apiResult.ok === true || String(apiResult.status || '').toLowerCase() === 'ok';

    if (apiResponse.statusCode < 200 || apiResponse.statusCode >= 300) {
      console.error(`mpan.in lookup returned HTTP ${apiResponse.statusCode}.`);
      return res.status(502).json({
        success: false,
        message: providerMessage
          ? providerMessage.trim().slice(0, 300)
          : `PAN provider returned HTTP ${apiResponse.statusCode}. Please check the API key and try again.`
      });
    }

    // mpan.in returns { ok: true, pan: "ABCDE1234F", cost: 6.00, balance: 99.50 }
    if (!lookupSucceeded || !pan) {
      return res.status(400).json({
        success: false,
        message: providerMessage
          ? providerMessage.trim().slice(0, 300)
          : 'The PAN provider did not return a PAN for this Aadhaar. Verify the Aadhaar number and API account, then try again.'
      });
    }

    // Deduct tab fee from retailer wallet
    userDoc.walletBalance = parseFloat((currentBalance - fee).toFixed(2));
    await userDoc.save();

    // Record wallet transaction
    await WalletTransaction.create({
      userId: userDoc.userId,
      transactionType: 'Debit',
      amount: fee,
      description: 'Find My PAN by Aadhaar',
      balanceBefore: currentBalance,
      balanceAfter: userDoc.walletBalance,
      referenceNumber: `MPAN-${Date.now()}`,
      status: 'Success'
    });

    return res.json({
      success: true,
      pan,
      feeDeducted: fee,
      newBalance: userDoc.walletBalance,
      message: `PAN found: ${pan}`
    });

  } catch (error) {
    console.error('mpan-lookup error:', error);
    return res.status(500).json({ success: false, message: error.message || 'PAN lookup failed. Please try again.' });
  }
});

// GET applications history for user
router.get('/applications/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const applications = await PanCardApplication.find({
      userId: { $regex: new RegExp(`^${userId}$`, 'i') }
    }).sort({ createdAt: -1 }).lean();

    const appIds = applications.map(a => a._id);
    const etdsList = await EtdsTransaction.find({ applicationId: { $in: appIds } }).select('applicationId tid providerAcknowledgementNumber').lean();
    const etdsMap = new Map();
    etdsList.forEach(e => {
      if (e.applicationId) etdsMap.set(e.applicationId.toString(), e);
    });

    const enriched = applications.map(app => {
      const etds = etdsMap.get(app._id.toString());
      const tid = app.tid || etds?.tid || app.details?.tid || '';
      const nsdlAckNo = app.nsdlAckNo || etds?.providerAcknowledgementNumber || app.nsdlReceiptNumber || app.details?.NsdlAckNo || app.details?.nsdlAckNo || '';
      return {
        ...app,
        tid,
        nsdlAckNo
      };
    });

    res.json({ success: true, applications: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/pancard/reduce-file (Photo & PDF Reducer)
router.post('/reduce-file', (req, res, next) => {
  reducerUpload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'File upload error.' });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded for reduction.' });
  }

  const inputPath = req.file.path;
  const ext = path.extname(req.file.originalname).toLowerCase();
  const isPdf = ext === '.pdf';
  const outExt = isPdf ? '.pdf' : '.jpg';
  const outputPath = path.join(
    REDUCER_TEMP_DIR,
    `out_${Date.now()}_${Math.random().toString(36).substring(2, 8)}${outExt}`
  );

  const pythonBin = getPythonExecutable();
  const scriptPath = path.join(__dirname, '..', 'utils', 'panCardFileReducer.py');

  const pyProcess = spawn(pythonBin, [scriptPath, inputPath, outputPath, 'auto']);
  let stdoutData = '';
  let stderrData = '';

  pyProcess.stdout.on('data', chunk => { stdoutData += chunk.toString(); });
  pyProcess.stderr.on('data', chunk => { stderrData += chunk.toString(); });

  pyProcess.on('close', code => {
    // Clean up uploaded input file
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (e) {}

    let parsed = null;
    try {
      parsed = JSON.parse(stdoutData.trim());
    } catch (e) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (err) {}
      console.error('File reducer error:', stderrData || stdoutData);
      return res.status(500).json({
        success: false,
        message: stderrData || 'File reduction process encountered an unexpected error.'
      });
    }

    if (!parsed || !parsed.success) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (err) {}
      return res.status(400).json({
        success: false,
        message: parsed?.error || 'Unable to compress file to the required size limit.'
      });
    }

    // Read compressed file into Base64 Data URL for instant download & preview
    try {
      const fileBytes = fs.readFileSync(outputPath);
      const mimeType = parsed.fileType === 'pdf' ? 'application/pdf' : 'image/jpeg';
      const base64Str = fileBytes.toString('base64');
      const dataUrl = `data:${mimeType};base64,${base64Str}`;

      // Clean up output file
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (err) {}

      return res.json({
        success: true,
        fileType: parsed.fileType,
        format: parsed.format,
        originalSize: parsed.originalSize,
        compressedSize: parsed.compressedSize,
        sizeReduced: parsed.sizeReduced,
        reductionPercent: parsed.reductionPercent,
        maxAllowed: parsed.maxAllowed,
        pageCount: parsed.pageCount,
        dimensions: parsed.dimensions,
        message: parsed.message,
        dataUrl,
        downloadName: isPdf
          ? `compressed_${path.basename(req.file.originalname, ext)}.pdf`
          : `compressed_${path.basename(req.file.originalname, ext)}.jpg`
      });
    } catch (readErr) {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (err) {}
      return res.status(500).json({
        success: false,
        message: 'Could not read compressed output file.'
      });
    }
  });
});

module.exports = router;
