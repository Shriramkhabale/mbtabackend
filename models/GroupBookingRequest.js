const mongoose = require('mongoose');

const groupBookingRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    retailerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    userId: {
      type: String,
      required: true,
      trim: true,
    },
    retailerName: {
      type: String,
      default: '',
      trim: true,
    },
    retailerMobile: {
      type: String,
      default: '',
      trim: true,
    },
    bookingType: {
      type: String,
      enum: ['Bus', 'Flight', 'Train'],
      required: true,
    },
    tripType: {
      type: String,
      enum: ['One Way', 'Round Trip', 'Multi-City'],
      default: 'One Way',
    },
    fromCity: {
      type: String,
      required: true,
      trim: true,
    },
    toCity: {
      type: String,
      required: true,
      trim: true,
    },
    travelDate: {
      type: String,
      required: true,
      trim: true,
    },
    returnDate: {
      type: String,
      default: '',
      trim: true,
    },
    passengers: {
      type: Number,
      required: true,
      min: 1,
    },
    contactPerson: {
      type: String,
      required: true,
      trim: true,
    },
    mobileNumber: {
      type: String,
      required: true,
      trim: true,
    },
    groupName: {
      type: String,
      default: '',
      trim: true,
    },
    requirementDetails: {
      type: String,
      default: '',
      trim: true,
    },
    attachmentPath: {
      type: String,
      default: '',
    },
    attachmentName: {
      type: String,
      default: '',
    },
    bookingFare: {
      type: Number,
      default: 0,
      min: 0,
    },
    serviceFee: {
      type: Number,
      default: 0,
      min: 0,
    },
    finalPayableAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    quotationValidity: {
      type: String,
      default: '',
      trim: true,
    },
    adminRemarks: {
      type: String,
      default: '',
      trim: true,
    },
    quotationAccepted: {
      type: Boolean,
      default: false,
    },
    paymentStatus: {
      type: String,
      enum: ['Unpaid', 'Paid'],
      default: 'Unpaid',
    },
    paymentReference: {
      type: String,
      default: '',
    },
    ticketPath: {
      type: String,
      default: '',
    },
    ticketName: {
      type: String,
      default: '',
    },
    pnrDetails: {
      type: String,
      default: '',
      trim: true,
    },
    requestStatus: {
      type: String,
      enum: ['Pending', 'In Process', 'Quoted', 'Awaiting Payment', 'Confirmed', 'Completed', 'Closed'],
      default: 'Pending',
    },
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

module.exports = mongoose.model('GroupBookingRequest', groupBookingRequestSchema);
