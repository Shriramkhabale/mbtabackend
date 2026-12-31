const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const http = require('http');
const cors = require('cors');
const connectDB = require('./db');
const { router: etdsRoutes, validateLiveEtdsConfig } = require('./routes/etdsRoutes');

try {
    validateLiveEtdsConfig();
} catch (error) {
    console.error(error.message);
    process.exit(1);
}

const app = express();
const httpServer = http.createServer(app);
const initializeSocket = require('./socket');
const io = initializeSocket(httpServer);
app.set('io', io);

// Connect to Database
const startJobsScheduler = require('./services/jobsScheduler');
connectDB().then(() => startJobsScheduler(io));

// Routes
const userRoutes = require('./routes/userRoutes');
const actionCardRoutes = require('./routes/actionCardRoutes');
const topTabRoutes = require('./routes/topTabRoutes');
const sidebarMenuRoutes = require('./routes/sidebarMenuRoutes');
const bannerRoutes = require('./routes/bannerRoutes');
const newsImageRoutes = require('./routes/newsImageRoutes');
const upiRoutes = require('./routes/upiRoutes');
const paymentRequisitionRoutes = require('./routes/paymentRequisitionRoutes');
const walletTransactionRoutes = require('./routes/walletTransactionRoutes');
const directPaymentRoutes = require('./routes/directPaymentRoutes');
const qrPaymentRoutes = require('./routes/qrPaymentRoutes');
const payoutRoutes = require('./routes/payoutRoutes');
const panCardRoutes = require('./routes/panCardRoutes');
const panServiceCardRoutes = require('./routes/panServiceCardRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const staffRoutes = require('./routes/staffRoutes');
const siteSettingsRoutes = require('./routes/siteSettingsRoutes');
const paysprintOnboardRoutes = require('./routes/paysprintOnboardRoutes');
const quickLinkRoutes = require('./routes/quickLinkRoutes');
const pdfFormRoutes = require('./routes/pdfFormRoutes');
const adminRoutes = require('./routes/adminRoutes');
const offlineWorkRoutes = require('./routes/offlineWorkRoutes');
const toolRoutes = require('./routes/toolRoutes');
const pdfToolsRoutes = require('./routes/pdfToolsRoutes');
const crmRoutes = require('./routes/crmRoutes');
const { router: statusApiRoutes } = require('./routes/statusApiRoutes');
const supportTicketRoutes = require('./routes/supportTicketRoutes');
const a1topupRoutes = require('./routes/a1topupRoutes');
const rechargeMenuRoutes = require('./routes/rechargeMenuRoutes');
const jobUpdatesRoutes = require('./routes/jobUpdatesRoutes');
const mbMitraJobsRoutes = require('./routes/mbMitraJobsRoutes');

// ETDS callback is public and intentionally registered before global CORS/body parsing.
app.use('/api/etds', etdsRoutes);

// Middleware
app.use(cors());
// Image tools submit base64 data URLs; a 20 MB image expands to roughly 27 MB in JSON.
app.use(express.json({ limit: '32mb' }));
// Restrict direct unauthenticated public access to temporary documents
app.use('/uploads/temp', (req, res) => {
    res.status(403).json({
        success: false,
        message: 'Direct public access to temporary documents is restricted for privacy. Please use the authenticated download route.'
    });
});

// Serve uploaded public assets statically (banners, logos, avatars)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// API Routes
app.use('/api/users', userRoutes);
app.use('/api/action-cards', actionCardRoutes);
app.use('/api/top-tabs', topTabRoutes);
app.use('/api/sidebar-menus', sidebarMenuRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/news-images', newsImageRoutes);
app.use('/api/upi-config', upiRoutes);
app.use('/api/payment-requisitions', paymentRequisitionRoutes);
app.use('/api/wallet-transactions', walletTransactionRoutes);
app.use('/api/direct-payment', directPaymentRoutes);
app.use('/api/qr-payment', qrPaymentRoutes);
app.use('/api/payout', payoutRoutes);
app.use('/api/pancard', panCardRoutes);
app.use('/api/pancard/service-cards', panServiceCardRoutes);
app.use('/api/offline-work', offlineWorkRoutes);
app.use('/api/notifications', notificationRoutes);
    app.use('/api/staff', staffRoutes);
app.use('/api/site-settings', siteSettingsRoutes);
app.use('/api/paysprint/onboard', paysprintOnboardRoutes);
app.use('/api/quick-links', quickLinkRoutes);
app.use('/api/pdf-forms', pdfFormRoutes);
app.use('/api/tools', toolRoutes);
app.use('/api/pdf-tools', pdfToolsRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/status-api', statusApiRoutes);
app.use('/api/support-tickets', supportTicketRoutes);
app.use('/api/feedback', require('./routes/feedbackRoutes'));
app.use('/api/training', require('./routes/trainingRoutes'));
app.use('/api/slides-banners', require('./routes/slideBannerRoutes'));
app.use('/api/referrals', require('./routes/referralRoutes'));
app.use('/api/group-bookings', require('./routes/groupBookingRoutes'));
app.use('/api/holiday-packages', require('./routes/holidayPackageRoutes'));
app.use('/api/marketplace', require('./routes/marketplaceRoutes'));
app.use('/api/files', require('./routes/fileStorageRoutes'));
app.use('/api/admin', adminRoutes);

// A1Topup Recharge Routes
app.use('/api/a1topup', a1topupRoutes);

// Recharge Menu Routes (Admin)
app.use('/api/recharge-menu', rechargeMenuRoutes);
app.use('/api/job-updates', jobUpdatesRoutes);
app.use('/api/mb-mitra-jobs', mbMitraJobsRoutes);

// Direct PaySprint Live Webhook Callback Endpoint
const { handlePaySprintCallback } = require('./routes/directPaymentRoutes');
const { handlePayoutCallback } = require('./routes/payoutRoutes');
app.post('/UpiCollectionCallback.aspx', handlePaySprintCallback);
app.get('/UpiCollectionCallback.aspx', handlePaySprintCallback);
app.post('/api/direct-payment/callback', handlePaySprintCallback);
app.get('/api/direct-payment/callback', handlePaySprintCallback);
app.post('/api/payout/callback', handlePayoutCallback);
app.get('/api/payout/callback', handlePayoutCallback);

// Basic Route
app.get('/', (req, res) => {
    res.send('API is running...');
});

app.use((err, req, res, next) => {
    console.error('GLOBAL ERROR:', err);
    res.status(500).json({ error: err.message, stack: err.stack });
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception thrown:', err);
});

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`); // ready
});
