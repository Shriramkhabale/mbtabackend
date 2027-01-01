const mongoose = require('mongoose');

const DEFAULT_TASK_CATEGORIES = [
  'Aadhaar',
  'PAN',
  'Passport',
  'Voter ID',
  'Documentation',
  'Customer Follow-up',
  'Billing / Accounting',
  'Banking & Settlements',
  'Government Applications',
  'Utility & Bill Payments',
  'Office Administration',
  'Client Verification',
  'Technical Support',
  'General'
];

const DEFAULT_TASK_STATUSES = [
  { value: 'Not Started', label: 'Not Started', color: '#64748b', bg: '#f1f5f9', icon: '⚪' },
  { value: 'In Progress', label: 'In Progress', color: '#2563eb', bg: '#eff6ff', icon: '🔄' },
  { value: 'Pending', label: 'Pending', color: '#f59e0b', bg: '#fffbeb', icon: '⏳' },
  { value: 'Sent to Vendor', label: 'Sent to Vendor', color: '#7c3aed', bg: '#f5f3ff', icon: '📤' },
  { value: 'Sent to Govt Portal', label: 'Sent to Govt Portal', color: '#0284c7', bg: '#f0f9ff', icon: '🏛️' },
  { value: 'Received', label: 'Received', color: '#0d9488', bg: '#f0fdfa', icon: '📥' },
  { value: 'Post/Courier', label: 'Post/Courier', color: '#ea580c', bg: '#fff7ed', icon: '📮' },
  { value: 'Completed', label: 'Completed', color: '#10b981', bg: '#ecfdf5', icon: '✅' },
  { value: 'Cancelled', label: 'Cancelled', color: '#94a3b8', bg: '#f8fafc', icon: '❌' }
];

const DEFAULT_DYNAMIC_FIELDS_BY_CATEGORY = {
  Aadhaar: [
    { key: 'acknowledgmentNo', label: 'Enrolment / EID No', type: 'text', placeholder: '28-digit EID or SRN', required: false },
    { key: 'dob', label: 'Date of Birth', type: 'date', placeholder: '', required: false },
    { key: 'applicantMobile', label: 'Applicant Mobile', type: 'text', placeholder: '10-digit mobile', required: false }
  ],
  PAN: [
    { key: 'acknowledgmentNo', label: 'Acknowledgment No', type: 'text', placeholder: '15-digit NSDL/UTI Ack No', required: false },
    { key: 'dob', label: 'Date of Birth', type: 'date', placeholder: '', required: false },
    { key: 'panNumber', label: 'PAN No (if Correction)', type: 'text', placeholder: 'ABCDE1234F', required: false }
  ],
  Passport: [
    { key: 'acknowledgmentNo', label: 'ARN / File No', type: 'text', placeholder: 'File / Application Ref No', required: false },
    { key: 'dob', label: 'Date of Birth', type: 'date', placeholder: '', required: false },
    { key: 'appointmentDate', label: 'Appointment Date', type: 'date', placeholder: '', required: false }
  ],
  'Voter ID': [
    { key: 'acknowledgmentNo', label: 'Reference / Form No', type: 'text', placeholder: 'EPIC / Form Reference ID', required: false },
    { key: 'dob', label: 'Date of Birth', type: 'date', placeholder: '', required: false },
    { key: 'applicantMobile', label: 'Applicant Mobile', type: 'text', placeholder: '10-digit mobile', required: false }
  ]
};

const statusItemSchema = new mongoose.Schema({
  value: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  color: { type: String, default: '#64748b', trim: true },
  bg: { type: String, default: '#f1f5f9', trim: true },
  icon: { type: String, default: '📌', trim: true }
}, { _id: false });

const taskConfigSchema = new mongoose.Schema({
  retailerId: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  categories: {
    type: [String],
    default: () => [...DEFAULT_TASK_CATEGORIES]
  },
  statuses: {
    type: [statusItemSchema],
    default: () => DEFAULT_TASK_STATUSES.map(s => ({ ...s }))
  },
  // Map of { [categoryName]: Array<{ key, label, type, placeholder, required, options }> }
  dynamicFieldsByCategory: {
    type: mongoose.Schema.Types.Mixed,
    default: () => ({ ...DEFAULT_DYNAMIC_FIELDS_BY_CATEGORY })
  }
}, {
  timestamps: true
});

const TaskConfig = mongoose.models.TaskConfig || mongoose.model('TaskConfig', taskConfigSchema);

module.exports = {
  TaskConfig,
  DEFAULT_TASK_CATEGORIES,
  DEFAULT_TASK_STATUSES,
  DEFAULT_DYNAMIC_FIELDS_BY_CATEGORY
};
