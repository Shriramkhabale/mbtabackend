const mongoose = require('mongoose');

const a1topupTransactionSchema = new mongoose.Schema({
    // MB Mitra Internal
    userId: { 
        type: String, 
        required: true, 
        index: true 
    },
    retailerId: { 
        type: String, 
        index: true 
    },
    mbOrderId: { 
        type: String, 
        required: true, 
        unique: true,
        index: true 
    },
    providerMode: {
        type: String,
        enum: ['sandbox', 'live'],
        default: 'sandbox',
        required: true
    },

    // Customer & Service Details
    mobileNumber: { 
        type: String, 
        required: true 
    },
    amount: { 
        type: Number, 
        required: true,
        min: 10
    },
    operatorCode: { 
        type: String, 
        required: true 
    },
    operatorName: { 
        type: String 
    },
    circleCode: { 
        type: String, 
        required: true 
    },
    circleName: { 
        type: String 
    },
    serviceType: {
        type: String,
        enum: ['prepaid', 'dth', 'postpaid', 'electricity', 'gas', 'fastag', 'giftcard'],
        required: true
    },

    // A1Topup Provider IDs
    a1topupTxId: { 
        type: String, 
        index: true 
    },
    a1topupOpId: { 
        type: String 
    },

    // Transaction Status
    status: {
        type: String,
        enum: ['Initiated', 'Pending', 'Success', 'Failed'],
        default: 'Initiated',
        index: true
    },
    
    // Wallet & Refund Tracking
    walletDebited: {
        type: Boolean,
        default: false
    },
    refundProcessed: {
        type: Boolean,
        default: false
    },
    refundTransactionId: {
        type: String
    },
    walletBalanceBefore: {
        type: Number
    },
    walletBalanceAfter: {
        type: Number
    },

    // Provider Responses
    a1topupInitialResponse: {
        type: mongoose.Schema.Types.Mixed
    },
    a1topupStatusResponse: {
        type: mongoose.Schema.Types.Mixed
    },
    callbackData: {
        type: mongoose.Schema.Types.Mixed
    },

    // Complaint & Dispute
    complaintRaised: {
        type: Boolean,
        default: false
    },
    complaintMessage: String,
    complaintResponse: mongoose.Schema.Types.Mixed,
    
    disputeRaised: {
        type: Boolean,
        default: false
    },
    disputeRemark: String,
    disputeStatus: {
        type: String,
        enum: ['open', 'refunded', 'not_accepted', 'rejected', 'none'],
        default: 'none'
    },
    disputeResponse: mongoose.Schema.Types.Mixed,

    // Audit Trail
    failureReason: String,
    reconciliationRequired: {
        type: Boolean,
        default: false
    },
    reconciliationReason: String,
    lastStatusCheck: Date,
    callbackReceivedAt: Date,
    
}, { 
    timestamps: true,
    indexes: [
        { userId: 1, createdAt: -1 },
        { retailerId: 1, createdAt: -1 },
        { status: 1, updatedAt: -1 },
        { mobileNumber: 1 },
        { a1topupTxId: 1 }
    ]
});

// Create model
const A1TopupTransaction = mongoose.model('A1TopupTransaction', a1topupTransactionSchema);

module.exports = A1TopupTransaction;
