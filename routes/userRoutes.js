const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { Counter, getNextRetailerUid, getNextRetailerUidWithSeq, rollbackRetailerUid } = require('../models/Counter');
const { createSessionToken, verifySessionToken } = require('../utils/sessionToken');
const { sendCustomerOtpSms } = require('../utils/customerSms');
const crypto = require('crypto');

const otpStore = new Map(); // In-memory store for OTPs
const otpExpiresAt = new Map();
const retailerLoginChallenges = new Map();

const slugifyProfilePart = (value) => String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const ensurePublicProfileSlug = (user) => {
    if (user.publicProfileSlug) return user.publicProfileSlug;
    const name = slugifyProfilePart(user.shopDisplayName || user.shopName || user.name || 'shop').slice(0, 60);
    const id = slugifyProfilePart(user.userId || user.retailerId || String(user._id)).slice(0, 40);
    user.publicProfileSlug = `${name || 'shop'}-${id}`;
    return user.publicProfileSlug;
};

const getUserSession = (req) => {
    const authHeader = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    return match ? verifySessionToken(match[1]) : null;
};

const normalizePublicProfileFields = (rawFields) => {
    let fields = rawFields;
    if (typeof fields === 'string') {
        try {
            fields = JSON.parse(fields);
        } catch {
            return { ok: false, message: 'Custom profile fields must be valid JSON.' };
        }
    }
    if (!Array.isArray(fields)) {
        return { ok: false, message: 'Custom profile fields must be a list.' };
    }
    if (fields.length > 10) {
        return { ok: false, message: 'You can add up to 10 custom profile fields.' };
    }

    const normalized = [];
    const names = new Set();
    for (const field of fields) {
        if (!field || typeof field !== 'object' || Array.isArray(field) ||
            typeof field.name !== 'string' || typeof field.value !== 'string') {
            return { ok: false, message: 'Each custom field must have a text name and value.' };
        }
        const name = field.name.trim();
        const value = field.value.trim();
        if (!name && !value) continue;
        if (!name || !value) {
            return { ok: false, message: 'Each custom field needs both a name and a value.' };
        }
        if (name.length > 50 || value.length > 250) {
            return { ok: false, message: 'Custom field names are limited to 50 characters and values to 250 characters.' };
        }
        const normalizedName = name.toLowerCase();
        if (names.has(normalizedName)) {
            return { ok: false, message: 'Custom field names must be unique.' };
        }
        names.add(normalizedName);
        normalized.push({ name, value });
    }
    return { ok: true, value: normalized };
};

// GET request: Fetch all users
router.get('/', async (req, res) => {
    try {
        const users = await User.find();
        res.status(200).json(users);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// GET request: Next available Retailer UID
router.get('/next-uid', async (req, res) => {
    try {
        const usersWithUids = await User.find({
            $or: [
                { userId: /^MBTAR\d+$/i },
                { retailerId: /^MBTAR\d+$/i }
            ]
        }).select('userId retailerId');
        let maxRetailerSeq = 10100;
        for (const u of usersWithUids) {
            const idToCheck = (u.retailerId && /^MBTAR\d+$/i.test(u.retailerId)) ? u.retailerId : u.userId;
            const match = idToCheck && idToCheck.match(/^MBTAR0*(\d+)$/i);
            if (match) {
                const num = parseInt(match[1], 10);
                if (num > maxRetailerSeq) {
                    maxRetailerSeq = num;
                }
            }
        }
        const nextNum = maxRetailerSeq + 1;
        const nextUid = `MBTAR${String(nextNum).padStart(9, '0')}`;
        res.status(200).json({ success: true, nextUid });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET request: Get a single user by userId, mobile, or retailerId
router.get('/:userId', async (req, res) => {
    try {
        const queryTerm = (req.params.userId || '').toString().trim();
        if (!queryTerm) return res.status(400).json({ message: 'User identifier is required' });

        const escapedQuery = queryTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const cleanMobile = queryTerm.replace(/^\+91/, '').replace(/^0/, '');

        const orConditions = [
            { userId: { $regex: new RegExp(`^${escapedQuery}$`, 'i') } },
            { retailerId: { $regex: new RegExp(`^${escapedQuery}$`, 'i') } },
            { mobile: queryTerm }
        ];

        if (cleanMobile && cleanMobile !== queryTerm) {
            orConditions.push({ mobile: cleanMobile });
        }

        const user = await User.findOne({ $or: orConditions });
        if (!user) {
            // Check if queryTerm is an Employee UID or mobile
            const Employee = require('../models/Employee');
            const employee = await Employee.findOne({
                $or: [
                    { employeeUid: { $regex: new RegExp(`^${escapedQuery}$`, 'i') } },
                    { mobileNumber: queryTerm },
                    { mobileNumber: cleanMobile }
                ]
            });

            if (employee) {
                const parentRetailer = await User.findOne({
                    $or: [{ userId: employee.retailerId }, { retailerId: employee.retailerId }]
                });

                const { sanitizeEmployeePermissions } = require('../utils/employeePermissions');
                const effectivePermissions = sanitizeEmployeePermissions(employee.permissions || [], parentRetailer);

                const employeeUser = {
                    _id: employee._id,
                    userId: employee.employeeUid,
                    employeeUid: employee.employeeUid,
                    name: employee.fullName,
                    fullName: employee.fullName,
                    mobile: employee.mobileNumber,
                    email: employee.email,
                    role: 'employee',
                    retailerId: employee.retailerId,
                    permissions: effectivePermissions,
                    designation: employee.designation,
                    department: employee.department,
                    parentShopName: parentRetailer ? parentRetailer.shopName : '',
                    walletBalance: parentRetailer ? parentRetailer.walletBalance : 0,
                    status: employee.status
                };

                return res.status(200).json(employeeUser);
            }

            return res.status(404).json({ message: 'User not found' });
        }
        res.status(200).json(user);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST request: Create a new user (for testing/registration/admin)
router.post('/', async (req, res) => {
    const { userId, name, shopName, businessAddress, email, password, mobile, role, status, walletBalance } = req.body;

    const cleanMobile = mobile ? mobile.trim() : '';
    const cleanEmail = email ? email.trim().toLowerCase() : '';
    let cleanUserId = (userId || '').trim();
    let generatedRetailerId = (req.body.retailerId || '').trim();
    let allocatedSeq = null;

    try {
        // Pre-check duplicate mobile if provided
        if (cleanMobile) {
            const existingMobile = await User.findOne({ mobile: cleanMobile });
            if (existingMobile) {
                return res.status(400).json({ message: 'This Mobile Number is already registered.' });
            }
        }

        // Pre-check duplicate email if provided
        if (cleanEmail) {
            const existingEmail = await User.findOne({ email: cleanEmail });
            if (existingEmail) {
                return res.status(400).json({ message: 'This Email is already registered.' });
            }
        }

        // Pre-check duplicate userId if provided
        if (cleanUserId) {
            const existingUser = await User.findOne({
                $or: [
                    { userId: { $regex: new RegExp('^' + cleanUserId + '$', 'i') } },
                    { retailerId: { $regex: new RegExp('^' + cleanUserId + '$', 'i') } }
                ]
            });
            if (existingUser) {
                return res.status(400).json({ message: 'User ID is already taken. Please choose another.' });
            }
        }

        const userRole = role || 'retailer';
        if (userRole === 'retailer') {
            // Always auto-generate sequential Retailer UID (starts at MBTAR000010101 in ALL CAPITAL LETTERS)
            const counterRes = await getNextRetailerUidWithSeq(10101);
            cleanUserId = counterRes.uid.toUpperCase();
            generatedRetailerId = counterRes.uid.toUpperCase();
            allocatedSeq = counterRes.seq;
        } else {
            if (!cleanUserId) {
                cleanUserId = 'user_' + Math.floor(100000 + Math.random() * 900000);
            }
            if (!generatedRetailerId) {
                generatedRetailerId = cleanUserId;
            }
        }

        const newUser = new User({ 
            userId: cleanUserId, 
            retailerId: generatedRetailerId, 
            name: (name || '').trim(),
            shopName: (shopName || '').trim(),
            businessAddress: (businessAddress || '').trim(),
            email: cleanEmail || undefined, 
            password: password || '123456', 
            mobile: cleanMobile || undefined, 
            role: role || 'retailer',
            status: status || 'Approved',
            walletBalance: parseFloat(walletBalance) || 0.00,
            ...(Array.isArray(req.body.permissions) && req.body.permissions.length > 0 ? { permissions: req.body.permissions } : {})
        });
        await newUser.save();
        allocatedSeq = null; // Successfully saved
        res.status(201).json(newUser);
    } catch (error) {
        if (allocatedSeq) {
            await rollbackRetailerUid(allocatedSeq);
        }
        if (error.code === 11000) {
            if (error.keyPattern && error.keyPattern.userId) {
                return res.status(400).json({ message: 'User ID is already taken. Please choose another.' });
            }
            if (error.keyPattern && error.keyPattern.mobile) {
                return res.status(400).json({ message: 'This Mobile Number is already registered.' });
            }
            if (error.keyPattern && error.keyPattern.email) {
                return res.status(400).json({ message: 'This Email is already registered.' });
            }
        }
        res.status(400).json({ message: error.message });
    }
});

// POST request: Login
router.post('/login', async (req, res) => {
    const { userId, password } = req.body;

    try {
        // Find user by userId, mobile, or retailerId (case-insensitive and trimmed)
        const searchQuery = (userId || '').trim();
        const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const cleanMobile = searchQuery.replace(/^\+91/, '').replace(/^0/, '');

        const orConditions = [
            { userId: { $regex: new RegExp('^' + escapedQuery + '$', 'i') } },
            { retailerId: { $regex: new RegExp('^' + escapedQuery + '$', 'i') } },
            { mobile: searchQuery }
        ];

        if (cleanMobile && cleanMobile !== searchQuery) {
            orConditions.push({ mobile: cleanMobile });
        }

        const user = await User.findOne({ $or: orConditions });
        
        // If user not found, check Employee accounts or admin fallback
        if (!user) {
            // Check if login identifier belongs to an Employee (Section 6: Independent Employee Login)
            try {
                const Employee = require('../models/Employee');
                const employee = await Employee.findOne({
                    $or: [
                        { employeeUid: { $regex: new RegExp('^' + escapedQuery + '$', 'i') } },
                        { mobileNumber: searchQuery },
                        { mobileNumber: cleanMobile }
                    ]
                });

                if (employee) {
                    if (employee.password !== password) {
                        return res.status(401).json({ message: 'Invalid Employee UID / Mobile or Password' });
                    }
                    if (employee.status === 'Inactive' || employee.loginEnabled === false) {
                        return res.status(403).json({ message: 'Your employee account is deactivated by the retailer.' });
                    }

                    // Check parent retailer
                    const parentRetailer = await User.findOne({
                        $or: [{ userId: employee.retailerId }, { retailerId: employee.retailerId }]
                    });

                    if (parentRetailer && parentRetailer.status === 'Rejected') {
                        return res.status(403).json({ message: 'Parent retailer account is suspended.' });
                    }

                    const { sanitizeEmployeePermissions } = require('../utils/employeePermissions');
                    const effectivePermissions = sanitizeEmployeePermissions(employee.permissions, parentRetailer);

                    employee.lastLoginAt = new Date();
                    await employee.save();

                    const { logEmployeeActivity } = require('../models/EmployeeActivity');
                    await logEmployeeActivity({
                        employeeUid: employee.employeeUid,
                        employeeName: employee.fullName,
                        retailerId: employee.retailerId,
                        serviceName: 'Authentication',
                        moduleName: 'Employee Login',
                        action: 'Employee Login via Main Form',
                        status: 'Success'
                    });

                    const employeeUser = {
                        _id: employee._id,
                        userId: employee.employeeUid,
                        employeeUid: employee.employeeUid,
                        name: employee.fullName,
                        fullName: employee.fullName,
                        mobile: employee.mobileNumber,
                        email: employee.email,
                        role: 'employee',
                        retailerId: employee.retailerId,
                        permissions: effectivePermissions,
                        designation: employee.designation,
                        department: employee.department,
                        parentShopName: parentRetailer ? parentRetailer.shopName : '',
                        walletBalance: parentRetailer ? parentRetailer.walletBalance : 0
                    };

                    return res.status(200).json({
                        message: 'Employee login successful',
                        user: employeeUser
                    });
                }
            } catch (empErr) {
                console.error('Error during employee login fallback:', empErr);
            }

            if (userId === 'admin' && password === 'Admin@1234') {
                const adminUser = new User({ userId: 'admin', email: 'admin@mbmitra.com', password: 'Admin@1234' });
                await adminUser.save();
                return res.status(200).json({ message: 'Admin auto-created and logged in successfully', user: adminUser });
            }
            return res.status(401).json({ message: 'Invalid User ID or Password' });
        }

        // Check password (in a real app, this should use bcrypt to compare hashed passwords)
        if (user.password !== password) {
            return res.status(401).json({ message: 'Invalid User ID or Password' });
        }

        // Check Approval Status (Admins are always approved)
        if (user.role !== 'admin') {
            if (user.status === 'Pending') {
                return res.status(403).json({ 
                    message: 'Your account is pending admin approval. You can login once approved by admin.' 
                });
            }
            if (user.status === 'Rejected') {
                return res.status(403).json({ 
                    message: 'Your account registration has been rejected by the administrator.' 
                });
            }
        }

        if (user.role === 'retailer' && user.mobile) {
            const mobile = user.mobile.trim().replace(/^\+91/, '').replace(/^0/, '');
            retailerLoginChallenges.set(mobile, {
                userId: user.userId,
                expiresAt: Date.now() + 10 * 60 * 1000
            });
        }

        res.status(200).json({ message: 'Login successful', user });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});
// POST request: Admin verify credentials (Email & Password)
router.post('/admin-verify', async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
        return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    try {
        const query = email.trim().toLowerCase();

        // Strictly validate mbtravels08@gmail.com and 123456
        if (query === 'mbtravels08@gmail.com' && password === '123456') {
            const adminToken = createSessionToken({ userId: 'admin', role: 'admin' });
            return res.status(200).json({
                success: true,
                message: 'Admin credentials verified. Proceed to 2FA.',
                token: adminToken,
                sessionToken: adminToken,
                user: {
                    email: 'mbtravels08@gmail.com',
                    userId: 'admin',
                    role: 'admin',
                    mobile: '8095484660'
                }
            });
        }

        return res.status(401).json({ success: false, message: 'Invalid Admin Email or Password' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// DELETE request: Delete a user
router.delete('/:id', async (req, res) => {
    try {
        const user = await User.findByIdAndDelete(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        // If a retailer with auto-generated UID was deleted, synchronize counter with remaining retailers
        if ((user.userId && /^MBTAR\d+$/i.test(user.userId)) || (user.retailerId && /^MBTAR\d+$/i.test(user.retailerId))) {
            const remaining = await User.find({
                $or: [
                    { userId: /^MBTAR\d+$/i },
                    { retailerId: /^MBTAR\d+$/i }
                ]
            }).select('userId retailerId');
            let maxSeq = 10100;
            for (const u of remaining) {
                const idToCheck = (u.retailerId && /^MBTAR\d+$/i.test(u.retailerId)) ? u.retailerId : u.userId;
                const match = idToCheck && idToCheck.match(/^MBTAR0*(\d+)$/i);
                if (match) {
                    const num = parseInt(match[1], 10);
                    if (num > maxSeq) maxSeq = num;
                }
            }
            await Counter.findByIdAndUpdate('retailer_uid', { seq: maxSeq }, { upsert: true });
        }

        res.status(200).json({ message: 'User deleted' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST request: Send OTP for 2FA
router.post('/send-otp', async (req, res) => {
    const mobile = String(req.body?.mobile || '').trim();
    
    if (!/^\d{10}$/.test(mobile)) {
        return res.status(400).json({ success: false, message: 'Enter valid 10-digit number' });
    }

    const serverOtp = String(crypto.randomInt(100000, 1000000));
    try {
        const developmentMode = process.env.NODE_ENV !== 'production'
            && process.env.OTP_DEV_MODE === 'true';
        if (!developmentMode) {
            const smsResult = await sendCustomerOtpSms(mobile, serverOtp);
            if (!smsResult.success) {
                console.error('[LOGIN OTP] SMS delivery failed:', {
                    code: smsResult.code || 'UNKNOWN',
                    diagnostic: smsResult.diagnostic || 'No provider diagnostic available.',
                    nodeEnv: process.env.NODE_ENV || 'unset',
                    otpDevMode: process.env.OTP_DEV_MODE || 'unset'
                });
                return res.status(502).json({
                    success: false,
                    message: smsResult.code === 'NOT_CONFIGURED'
                        ? 'OTP SMS is not configured. Contact support.'
                        : 'Unable to send OTP by SMS. Please try again later.',
                    ...(process.env.NODE_ENV !== 'production' && smsResult.diagnostic
                        ? { diagnostic: smsResult.diagnostic }
                        : {})
                });
            }
        }

        otpStore.set(mobile, serverOtp);
        otpExpiresAt.set(mobile, Date.now() + 10 * 60 * 1000);
        res.status(200).json({
            success: true,
            message: developmentMode
                ? 'Development OTP generated. SMS was not sent.'
                : 'OTP sent successfully via SMS',
            ...(developmentMode ? { developmentOtp: serverOtp } : {})
        });
    } catch (error) {
        console.error("SMS API Error:", error);
        otpStore.delete(mobile);
        otpExpiresAt.delete(mobile);
        res.status(502).json({
            success: false,
            message: 'Unable to send OTP by SMS. Please try again later.'
        });
    }
});

// POST request: Verify OTP
router.post('/verify-otp', async (req, res) => {
    const { mobile, otp } = req.body;

    const storedOtp = otpStore.get(mobile);
    if (storedOtp && otpExpiresAt.get(mobile) > Date.now() && storedOtp === otp) {
        otpStore.delete(mobile); // clear after use
        otpExpiresAt.delete(mobile);
        let user = null;
        try {
            const queryMobile = (mobile || '').trim();
            const cleanMobile = queryMobile.replace(/^\+91/, '').replace(/^0/, '');
            user = await User.findOne({ $or: [{ mobile: queryMobile }, { mobile: cleanMobile }] });
            if (!user) {
                const Employee = require('../models/Employee');
                const employee = await Employee.findOne({
                    $or: [{ mobileNumber: queryMobile }, { mobileNumber: cleanMobile }]
                });
                if (employee) {
                    const parentRetailer = await User.findOne({
                        $or: [{ userId: employee.retailerId }, { retailerId: employee.retailerId }]
                    });
                    const { sanitizeEmployeePermissions } = require('../utils/employeePermissions');
                    const effectivePermissions = sanitizeEmployeePermissions(employee.permissions || [], parentRetailer);

                    user = {
                        _id: employee._id,
                        userId: employee.employeeUid,
                        employeeUid: employee.employeeUid,
                        name: employee.fullName,
                        fullName: employee.fullName,
                        mobile: employee.mobileNumber,
                        email: employee.email,
                        role: 'employee',
                        retailerId: employee.retailerId,
                        permissions: effectivePermissions,
                        designation: employee.designation,
                        department: employee.department,
                        parentShopName: parentRetailer ? parentRetailer.shopName : '',
                        walletBalance: parentRetailer ? parentRetailer.walletBalance : 0,
                        status: employee.status
                    };
                }
            }
        } catch (error) {
            console.error('Error loading user after OTP verification:', error.message);
            return res.status(500).json({ success: false, message: 'Could not complete login.' });
        }
        const response = { success: true, message: 'OTP Verified successfully!', user };
        const cleanMobile = (mobile || '').trim().replace(/^\+91/, '').replace(/^0/, '');
        const loginChallenge = retailerLoginChallenges.get(cleanMobile);
        if (loginChallenge && loginChallenge.expiresAt <= Date.now()) {
            retailerLoginChallenges.delete(cleanMobile);
        }
        // Issue a session token for approved retailers or active employees
        if (user && ((user.role === 'retailer' && user.status === 'Approved') || (user.role === 'employee' && user.status === 'Active'))) {
            try {
                response.sessionToken = createSessionToken(user);
                retailerLoginChallenges.delete(cleanMobile);
            } catch (error) {
                console.error('Could not create session token:', error.message);
                return res.status(500).json({ success: false, message: 'Could not complete login.' });
            }
        }
        return res.status(200).json(response);
    }
    
    return res.status(400).json({ success: false, message: 'Invalid OTP! Please try again.' });
});

// POST request: Reset Password
router.post('/reset-password', async (req, res) => {
    const { mobile, otp, newPassword } = req.body;
    
    const storedOtp = otpStore.get(mobile);
    if (!storedOtp || otpExpiresAt.get(mobile) <= Date.now() || storedOtp !== otp) {
        return res.status(400).json({ message: 'Invalid or expired OTP!' });
    }
    
    try {
        const user = await User.findOne({ mobile });
        if (!user) {
            return res.status(404).json({ message: 'User not found with this mobile number' });
        }
        
        user.password = newPassword;
        await user.save();
        
        otpStore.delete(mobile); // clear after successful reset
        otpExpiresAt.delete(mobile);
        res.status(200).json({ message: 'Password reset successfully!' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST request: Activate Account / Set Password
router.post('/activate', async (req, res) => {
    const { userId, mobile, password } = req.body;
    
    try {
        const user = await User.findOne({ 
            mobile: (mobile || '').trim() 
        });
        if (!user) {
            return res.status(404).json({ message: 'Account not found for this Mobile number. Please contact admin.' });
        }
        
        if (userId && userId.trim() !== '') {
            user.userId = userId.trim();
        }
        user.password = password;
        await user.save();
        
        res.status(200).json({ message: 'Account activated! Password and User ID set successfully.' });
    } catch (error) {
        if (error.code === 11000 && error.keyPattern && error.keyPattern.userId) {
            return res.status(400).json({ message: 'This User ID is already taken. Please choose another one.' });
        }
        res.status(500).json({ message: error.message });
    }
});

// POST request: Self-registration for new users (Pending Approval)
router.post('/register', async (req, res) => {
    const { userId, fullName, name, mobile, password, email, shopName, businessAddress } = req.body;

    const personName = (fullName || name || '').trim();
    const cleanMobile = (mobile || '').trim();
    const cleanEmail = email && email.trim() ? email.trim().toLowerCase() : '';

    if (!cleanMobile || cleanMobile.length !== 10) {
        return res.status(400).json({ message: 'Please enter a valid 10-digit mobile number.' });
    }
    if (!password || password.length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters.' });
    }

    let allocatedSeq = null;

    try {
        // 1. Pre-check: Duplicate Mobile (DO NOT increment counter if mobile is duplicate)
        const existingMobile = await User.findOne({ mobile: cleanMobile });
        if (existingMobile) {
            return res.status(400).json({ message: 'This Mobile Number is already registered. Please login or reset password.' });
        }

        // 2. Pre-check: Duplicate Email (DO NOT increment counter if email is duplicate)
        if (cleanEmail) {
            const existingEmail = await User.findOne({ email: cleanEmail });
            if (existingEmail) {
                return res.status(400).json({ message: 'This Email is already registered. Please login or use a different email.' });
            }
        }

        // Always generate sequential Retailer UID starting at MBTAR000010101 in ALL CAPITAL LETTERS
        const counterRes = await getNextRetailerUidWithSeq(10101);
        let cleanUserId = counterRes.uid.toUpperCase();
        allocatedSeq = counterRes.seq;
        const generatedRetailerId = cleanUserId;
        const finalEmail = cleanEmail || `${cleanUserId.toLowerCase()}@user.mbmitra.com`;

        const newUser = new User({
            userId: cleanUserId,
            retailerId: generatedRetailerId,
            name: personName,
            shopName: shopName ? shopName.trim() : '',
            businessAddress: businessAddress ? businessAddress.trim() : '',
            mobile: cleanMobile,
            email: finalEmail,
            password: password,
            role: 'retailer',
            status: 'Pending' // Explicitly set to Pending for admin approval
        });

        await newUser.save();
        allocatedSeq = null; // Successfully committed, do not rollback!

        res.status(201).json({
            success: true,
            message: 'Registration request submitted successfully! Your account is pending admin approval.',
            user: {
                userId: newUser.userId,
                name: newUser.name,
                mobile: newUser.mobile,
                retailerId: newUser.retailerId,
                status: newUser.status
            }
        });
    } catch (error) {
        console.error('Registration error:', error);

        // If UID was allocated from sequence but registration failed, immediately roll back so no numbers are wasted!
        if (allocatedSeq) {
            await rollbackRetailerUid(allocatedSeq);
        }

        if (error.code === 11000) {
            if (error.keyPattern && error.keyPattern.userId) {
                return res.status(400).json({ message: 'This User ID is already taken. Please choose another.' });
            }
            if (error.keyPattern && error.keyPattern.mobile) {
                return res.status(400).json({ message: 'This Mobile Number is already registered.' });
            }
            if (error.keyPattern && error.keyPattern.email) {
                return res.status(400).json({ message: 'This Email is already registered.' });
            }
        }
        res.status(500).json({ message: error.message || 'Server error during registration' });
    }
});

// PUT request: Update user status (Approve / Reject / Pending)
router.put('/:id/status', async (req, res) => {
    const { status } = req.body;
    if (!['Approved', 'Rejected', 'Pending'].includes(status)) {
        return res.status(400).json({ message: 'Invalid status. Must be Approved, Rejected, or Pending.' });
    }

    try {
        const user = await User.findByIdAndUpdate(
            req.params.id,
            { status },
            { new: true }
        );
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        res.status(200).json({
            success: true,
            message: `User account has been ${status.toLowerCase()} successfully.`,
            user
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// PUT request: Update user service access permissions
router.put('/:id/permissions', async (req, res) => {
    const { permissions } = req.body;
    try {
        const idParam = (req.params.id || '').toString().trim();
        let user = null;
        if (idParam && idParam.match(/^[0-9a-fA-F]{24}$/)) {
            user = await User.findById(idParam);
        }
        if (!user && idParam) {
            user = await User.findOne({
                $or: [
                    { userId: { $regex: new RegExp(`^${idParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
                    { retailerId: { $regex: new RegExp(`^${idParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } }
                ]
            });
        }
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        const updatedPermissions = Array.isArray(permissions) ? permissions : [];
        const updatedUser = await User.findByIdAndUpdate(
            user._id,
            { $set: { permissions: updatedPermissions } },
            { new: true, runValidators: false }
        );
        res.status(200).json({
            success: true,
            message: 'User service permissions updated successfully.',
            user: updatedUser
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// PUT request: Update full user profile details (Admin edit)
router.put('/:id', async (req, res, next) => {
    if (req.params.id === 'profile') return next();
    const { name, shopName, businessAddress, email, mobile, role, status, password, walletBalance, retailerId, permissions } = req.body || {};

    try {
        const idParam = (req.params.id || '').toString().trim();
        let user = null;
        if (idParam && idParam.match(/^[0-9a-fA-F]{24}$/)) {
            user = await User.findById(idParam);
        }
        if (!user && idParam) {
            user = await User.findOne({
                $or: [
                    { userId: { $regex: new RegExp(`^${idParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
                    { retailerId: { $regex: new RegExp(`^${idParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } }
                ]
            });
        }
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        if (name !== undefined) user.name = (name || '').trim();
        if (shopName !== undefined) user.shopName = (shopName || '').trim();
        if (businessAddress !== undefined) user.businessAddress = (businessAddress || '').trim();
        if (email !== undefined) user.email = email ? email.trim() : undefined;
        if (mobile !== undefined) user.mobile = mobile ? mobile.trim() : undefined;
        if (role !== undefined) user.role = role;
        if (status !== undefined) user.status = status;
        if (retailerId !== undefined && retailerId.trim()) user.retailerId = retailerId.trim();
        if (password && password.trim() !== '') {
            user.password = password.trim();
        }
        if (walletBalance !== undefined && !isNaN(walletBalance)) {
            user.walletBalance = parseFloat(walletBalance);
        }
        if (permissions !== undefined && Array.isArray(permissions)) {
            user.permissions = permissions;
        }

        await user.save();

        res.status(200).json({
            success: true,
            message: 'User profile updated successfully.',
            user
        });
    } catch (error) {
        if (error.code === 11000) {
            if (error.keyPattern && error.keyPattern.mobile) {
                return res.status(400).json({ message: 'This Mobile Number is already in use by another user.' });
            }
            if (error.keyPattern && error.keyPattern.retailerId) {
                return res.status(400).json({ message: 'This Retailer ID is already assigned.' });
            }
        }
        res.status(500).json({ message: error.message });
    }
});

/**
 * PATCH /api/users/:userId/paysprint-onboard
 * Admin: Manually mark a user as PaySprint onboarded (bypasses PaySprint Onboarding API)
 * Use while waiting for PaySprint support to activate the Onboarding API
 */
router.patch('/:userId/paysprint-onboard', async (req, res) => {
    const { onboarded } = req.body; // true or false
    try {
        const user = await User.findOne({
            $or: [
                { userId: { $regex: new RegExp('^' + req.params.userId + '$', 'i') } },
                { _id: req.params.userId.match(/^[a-f\d]{24}$/i) ? req.params.userId : null }
            ]
        });
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        user.isPaySprintOnboarded = onboarded !== false; // defaults to true
        await user.save();

        console.log(`[Admin] User ${user.userId} isPaySprintOnboarded set to ${user.isPaySprintOnboarded}`);
        res.json({
            success: true,
            message: `User ${user.userId} PaySprint status set to ${user.isPaySprintOnboarded ? 'ONBOARDED ✅' : 'NOT onboarded'}`,
            user: { userId: user.userId, isPaySprintOnboarded: user.isPaySprintOnboarded }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// Profile Access OTP: Send OTP to logged-in retailer's registered mobile
const profileOtpAttempts = new Map();
const profileOtpCooldown = new Map();

router.post('/profile/send-otp', async (req, res) => {
    try {
        const userId = (req.body?.userId || req.headers['x-user-id'] || '').trim();
        if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized.' });

        const user = await User.findOne({ userId }).lean();
        if (!user || !user.mobile) {
            return res.status(404).json({ success: false, message: 'Registered mobile number not found.' });
        }

        const now = Date.now();
        const lastSent = profileOtpCooldown.get(userId) || 0;
        if (now - lastSent < 60000) {
            const waitSec = Math.ceil((60000 - (now - lastSent)) / 1000);
            return res.status(429).json({ success: false, message: `Please wait ${waitSec}s before resending OTP.` });
        }

        const otp = String(crypto.randomInt(100000, 1000000));

        const mobileStr = String(user.mobile).trim();
        const cleanMobile = mobileStr.replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, '');
        const maskedMobile = mobileStr.length >= 4
            ? `${'*'.repeat(Math.max(0, mobileStr.length - 4))}${mobileStr.slice(-4)}`
            : '****';

        const developmentMode = process.env.NODE_ENV !== 'production'
            && process.env.OTP_DEV_MODE === 'true';
        if (!developmentMode) {
            const smsResult = await sendCustomerOtpSms(cleanMobile, otp);
            if (!smsResult.success) {
                console.error('[PROFILE OTP] SMS delivery failed:', smsResult.error);
                return res.status(502).json({
                    success: false,
                    message: smsResult.code === 'NOT_CONFIGURED'
                        ? 'Profile OTP SMS is not configured. Contact support.'
                        : 'Unable to send OTP by SMS. Please try again later.'
                });
            }
        }

        const sentAt = Date.now();
        otpStore.set(`profile:${userId}`, otp);
        otpExpiresAt.set(`profile:${userId}`, sentAt + 5 * 60 * 1000);
        profileOtpAttempts.set(`profile:${userId}`, 0);
        profileOtpCooldown.set(userId, sentAt);

        console.log(`[PROFILE OTP] ${developmentMode ? 'Generated in development mode' : 'Sent via SMS'} for ${userId}`);
        return res.json({
            success: true,
            message: developmentMode
                ? 'Development OTP generated. SMS was not sent.'
                : `OTP sent to registered mobile ${maskedMobile}`,
            maskedMobile,
            expiresInSeconds: 300,
            ...(developmentMode ? { developmentOtp: otp } : {}),
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to send OTP.' });
    }
});

// Profile Access Password: Check if retailer has set an independent profile password
router.get('/profile/password-status/:userId', async (req, res) => {
    try {
        const userId = String(req.params.userId || '').trim();
        if (!userId) return res.status(400).json({ success: false, hasProfilePassword: false });
        const user = await User.findOne({ userId }).select('profilePassword').lean();
        return res.json({ success: true, hasProfilePassword: Boolean(user && user.profilePassword) });
    } catch (error) {
        return res.status(500).json({ success: false, hasProfilePassword: false });
    }
});

// Profile Access Password: Verify independent profile password and return profile
router.post('/profile/verify-password', async (req, res) => {
    try {
        const userId = (req.body?.userId || req.headers['x-user-id'] || '').trim();
        const password = String(req.body?.password || '');
        if (!userId || !password) {
            return res.status(400).json({ success: false, message: 'User ID and password are required.' });
        }

        const user = await User.findOne({ userId });
        if (!user) return res.status(404).json({ success: false, message: 'Retailer not found.' });

        if (!user.profilePassword) {
            return res.status(400).json({ success: false, message: 'Profile password not set yet. Please click Set Password.' });
        }

        if (user.profilePassword !== password) {
            return res.status(401).json({ success: false, message: 'Incorrect profile password. Please try again.' });
        }

        const publicProfileSlug = ensurePublicProfileSlug(user);
        if (user.isModified('publicProfileSlug')) await user.save();

        const maskTail = (val) => {
            const s = String(val || '').trim();
            if (!s) return 'Not Available';
            return s.length > 4 ? `${'*'.repeat(s.length - 4)}${s.slice(-4)}` : '****';
        };

        return res.json({
            success: true,
            profile: {
                retailerDetails: {
                    retailerId: user.userId,
                    fullName: user.name || 'Not Available',
                    profileImage: user.retailerProfileImage || '',
                    agencyName: user.shopDisplayName || user.shopName || user.name || 'Not Available',
                    registeredMobile: user.mobile || 'Not Available',
                    registeredEmail: user.email || 'Not Available',
                    registeredAddress: user.businessAddress || 'Not Available',
                    agentCategory: user.userType || 'Retailer',
                    registrationDate: user.createdAt || null,
                },
                shopProfile: {
                    shopDisplayName: user.shopDisplayName || user.shopName || '',
                    businessCategory: user.businessCategory || user.userType || '',
                    shopAddress: user.shopAddress || user.businessAddress || '',
                    city: user.city || '',
                    state: user.state || '',
                    pincode: user.pincode || '',
                    shopPhone: user.shopPhone || '',
                    shopLogo: user.shopLogo || '',
                    businessDescription: user.businessDescription || '',
                    socialLinks: {
                        whatsapp: user.socialLinks?.whatsapp || '',
                        facebook: user.socialLinks?.facebook || '',
                        instagram: user.socialLinks?.instagram || '',
                    },
                    publicProfileSlug,
                    publicProfileFields: user.publicProfileFields || [],
                },
                businessGst: {
                    companyName: user.shopDisplayName || user.shopName || user.name || 'Not Available',
                    panNumber: maskTail(user.panNumber),
                    shopAddress: user.shopAddress || user.businessAddress || 'Not Available',
                },
                kycVerification: {
                    accountStatus: user.status || 'Pending',
                    paySprintOnboarded: user.paySprintOnboarded ? 'Verified / Onboarded' : 'Pending',
                },
                bankDetails: {
                    accountHolderName: user.accountHolderName || user.name || 'Not Available',
                    bankName: user.bankName || 'Not Available',
                    accountNumber: maskTail(user.accountNumber),
                    ifsc: user.ifscCode || 'Not Available',
                },
                profileOptions: {
                    walletBalance: Number(user.walletBalance || 0),
                    permissions: user.permissions || {},
                },
            },
        });
    } catch (error) {
        console.error('Error verifying profile password:', error);
        return res.status(500).json({ success: false, message: 'Server error while verifying password.' });
    }
});

// Profile Access Password: Set or reset independent profile password (requires OTP)
router.post('/profile/reset-password', async (req, res) => {
    try {
        const userId = (req.body?.userId || req.headers['x-user-id'] || '').trim();
        const otp = String(req.body?.otp || '').trim();
        const newPassword = String(req.body?.newPassword || '').trim();
        if (!userId || !otp || !newPassword) {
            return res.status(400).json({ success: false, message: 'User ID, OTP, and new password are required.' });
        }

        const key = `profile:${userId}`;
        const savedOtp = otpStore.get(key);
        const expiresAt = otpExpiresAt.get(key) || 0;

        if (!savedOtp || Date.now() > expiresAt) {
            otpStore.delete(key);
            otpExpiresAt.delete(key);
            return res.status(400).json({ success: false, message: 'OTP expired or not requested. Please request a new OTP.' });
        }

        const attempts = (profileOtpAttempts.get(key) || 0) + 1;
        if (attempts > 5) {
            otpStore.delete(key);
            otpExpiresAt.delete(key);
            return res.status(429).json({ success: false, message: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
        }
        profileOtpAttempts.set(key, attempts);

        if (savedOtp !== otp) {
            return res.status(400).json({ success: false, message: 'Invalid OTP. Please try again.' });
        }

        otpStore.delete(key);
        otpExpiresAt.delete(key);
        profileOtpAttempts.delete(key);

        const user = await User.findOneAndUpdate(
            { userId },
            { $set: { profilePassword: newPassword } },
            { new: true }
        );
        if (!user) return res.status(404).json({ success: false, message: 'Retailer not found.' });

        return res.json({ success: true, message: 'Profile password saved successfully.' });
    } catch (error) {
        console.error('Error resetting profile password:', error);
        return res.status(500).json({ success: false, message: 'Server error while saving profile password.' });
    }
});

// Profile Access OTP: Verify OTP and return view-only profile
router.post('/profile/verify-otp', async (req, res) => {
    try {
        const userId = (req.body?.userId || req.headers['x-user-id'] || '').trim();
        const otp = String(req.body?.otp || '').trim();
        if (!userId || !otp) {
            return res.status(400).json({ success: false, message: 'User ID and OTP are required.' });
        }

        const key = `profile:${userId}`;
        const savedOtp = otpStore.get(key);
        const expiresAt = otpExpiresAt.get(key) || 0;

        if (!savedOtp || Date.now() > expiresAt) {
            otpStore.delete(key);
            otpExpiresAt.delete(key);
            return res.status(400).json({ success: false, message: 'OTP expired or not requested. Please request a new OTP.' });
        }

        const attempts = (profileOtpAttempts.get(key) || 0) + 1;
        if (attempts > 5) {
            otpStore.delete(key);
            otpExpiresAt.delete(key);
            return res.status(429).json({ success: false, message: 'Maximum OTP attempts exceeded. Please request a new OTP.' });
        }
        profileOtpAttempts.set(key, attempts);

        if (savedOtp !== otp) {
            return res.status(400).json({ success: false, message: 'Invalid OTP. Please try again.' });
        }

        otpStore.delete(key);
        otpExpiresAt.delete(key);
        profileOtpAttempts.delete(key);

        const user = await User.findOne({ userId }).select('-password').lean();
        if (!user) return res.status(404).json({ success: false, message: 'Retailer not found.' });

        const maskTail = (val) => {
            const s = String(val || '').trim();
            if (!s) return 'Not Available';
            return s.length > 4 ? `${'*'.repeat(s.length - 4)}${s.slice(-4)}` : '****';
        };

        return res.json({
            success: true,
            profile: {
                retailerDetails: {
                    agentCategory: user.role || 'retailer',
                    agencyName: user.shopName || 'Not Available',
                    agencyCode: user.userId || 'Not Available',
                    retailerId: user.retailerId || user.userId || 'Not Available',
                    fullName: user.name || 'Not Available',
                    registeredMobile: user.mobile || 'Not Available',
                    email: user.email || 'Not Available',
                    registeredAddress: user.businessAddress || 'Not Available',
                    registrationDate: user.createdAt || null,
                    accountStatus: user.status || 'Not Available',
                },
                businessGst: {
                    companyName: user.shopName || 'Not Available',
                    panNumber: maskTail(user.panNumber),
                    shopAddress: user.businessAddress || 'Not Available',
                },
                kycVerification: {
                    paySprintOnboarded: user.isPaySprintOnboarded ? 'Verified / Onboarded' : 'Pending',
                    accountStatus: user.status || 'Pending',
                },
                bankDetails: {
                    accountHolderName: user.name || 'Not Available',
                    accountNumber: maskTail(user.bankAccountNumber),
                    ifsc: user.ifscCode || 'Not Available',
                    bankName: user.bankName || 'Not Available',
                },
                profileOptions: {
                    walletBalance: Number(user.walletBalance || 0),
                    permissions: user.permissions || {},
                },
                shopProfile: {
                    shopLogo: user.shopLogo || '',
                    shopDisplayName: user.shopDisplayName || user.shopName || '',
                    businessCategory: user.businessCategory || '',
                    shopAddress: user.shopAddress || user.businessAddress || '',
                    city: user.city || '',
                    state: user.state || '',
                    pincode: user.pincode || '',
                },
            },
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Failed to verify OTP.' });
    }
});

const path = require('path');
const multer = require('multer');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

const profileImageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 2 },
    fileFilter: (_req, file, cb) => {
        if (['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Only JPG, PNG, and WEBP images are allowed.'));
        }
    },
});

let shopPublicR2Client = null;
const getShopPublicR2Client = () => {
    if (!shopPublicR2Client) {
        shopPublicR2Client = new S3Client({
            region: 'auto',
            endpoint: process.env.R2_PUBLIC_ENDPOINT.trim(),
            credentials: {
                accessKeyId: process.env.R2_PUBLIC_ACCESS_KEY_ID.trim(),
                secretAccessKey: process.env.R2_PUBLIC_SECRET_ACCESS_KEY.trim(),
            },
        });
    }
    return shopPublicR2Client;
};

const deleteOwnProfileAssetR2 = async (url, ownerUserId, assetDirectory) => {
    if (!url || typeof url !== 'string' || !ownerUserId) return;
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return;
    }
    if (parsed.hostname !== 'assets.mbtravels.in') return;
    const key = parsed.pathname.replace(/^\/+/, '');
    if (!key.startsWith(`mbta/${assetDirectory}/${ownerUserId}_`)) return;
    try {
        await getShopPublicR2Client().send(new DeleteObjectCommand({
            Bucket: process.env.R2_PUBLIC_BUCKET_NAME.trim(),
            Key: key,
        }));
    } catch (err) {
        console.error('Error removing old profile R2 object:', err.message);
    }
};

const deleteOwnShopLogoR2 = (url, ownerUserId) =>
    deleteOwnProfileAssetR2(url, ownerUserId, 'shop-logos');

const deleteOwnRetailerProfileImageR2 = (url, ownerUserId) =>
    deleteOwnProfileAssetR2(url, ownerUserId, 'retailer-profile-images');

const detectImageFormat = (buffer) => {
    if (buffer && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
    if (buffer && buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
        buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png';
    if (buffer && buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    return '';
};

const uploadProfileAssetR2 = async (file, userId, assetDirectory) => {
    const mimeToFormat = { 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
    if (!file || detectImageFormat(file.buffer) !== mimeToFormat[file.mimetype]) {
        throw new Error('Invalid or mismatched image file content.');
    }

    const safeName = path.basename(file.originalname || 'image').replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `mbta/${assetDirectory}/${userId}_${Date.now()}_${safeName}`;
    const bucket = process.env.R2_PUBLIC_BUCKET_NAME.trim();
    const baseUrl = process.env.R2_PUBLIC_BASE_URL.trim().replace(/\/+$/, '');
    await getShopPublicR2Client().send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype || 'image/jpeg',
    }));
    return `${baseUrl}/${key}`;
};

router.put('/profile', (req, res) => {
    const authHeader = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    const session = match && verifySessionToken(match[1]);
    if (!session || !session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized. Valid session token required.' });
    }

    profileImageUpload.fields([
        { name: 'shopLogo', maxCount: 1 },
        { name: 'retailerProfileImage', maxCount: 1 },
    ])(req, res, async (uploadErr) => {
        if (uploadErr) {
            return res.status(400).json({ success: false, message: uploadErr.message || 'Invalid image upload.' });
        }

        const uploadedAssets = [];
        try {
            const user = await User.findOne({ userId: session.userId });
            if (!user) {
                return res.status(404).json({ success: false, message: 'Retailer not found.' });
            }

            const oldLogoUrl = user.shopLogo || '';
            const oldRetailerProfileImageUrl = user.retailerProfileImage || '';
            const shopLogoFile = req.files?.shopLogo?.[0];
            const retailerProfileImageFile = req.files?.retailerProfileImage?.[0];
            const cleanStr = (v, maxLen = 160) => (typeof v === 'string' ? v.trim().slice(0, maxLen) : undefined);

            const shopDisplayName = cleanStr(req.body?.shopDisplayName, 120);
            const businessCategory = cleanStr(req.body?.businessCategory, 80);
            const shopAddress = cleanStr(req.body?.shopAddress, 250);
            const city = cleanStr(req.body?.city, 80);
            const state = cleanStr(req.body?.state, 80);
            const pincode = cleanStr(req.body?.pincode, 12);
            const shopPhone = cleanStr(req.body?.shopPhone, 15);
            const sharingFieldsProvided = ['businessDescription', 'whatsapp', 'facebook', 'instagram', 'publicProfileFields']
                .some((field) => Object.prototype.hasOwnProperty.call(req.body || {}, field));
            let businessDescription = user.businessDescription || '';
            let socialLinks = user.socialLinks || {};
            let publicProfileFields = user.publicProfileFields || [];

            if (sharingFieldsProvided) {
                businessDescription = cleanStr(req.body?.businessDescription ?? user.businessDescription ?? '', 500);
                const waCheck = normalizeWhatsAppLink(req.body?.whatsapp ?? user.socialLinks?.whatsapp);
                if (!waCheck.ok) return res.status(400).json({ success: false, message: waCheck.message });
                const fbCheck = validateHttpsSocialUrl(req.body?.facebook ?? user.socialLinks?.facebook, 'Facebook URL');
                if (!fbCheck.ok) return res.status(400).json({ success: false, message: fbCheck.message });
                const igCheck = validateHttpsSocialUrl(req.body?.instagram ?? user.socialLinks?.instagram, 'Instagram URL');
                if (!igCheck.ok) return res.status(400).json({ success: false, message: igCheck.message });

                socialLinks = {
                    whatsapp: waCheck.value,
                    facebook: fbCheck.value,
                    instagram: igCheck.value,
                };
                if (Object.prototype.hasOwnProperty.call(req.body || {}, 'publicProfileFields')) {
                    const fieldsCheck = normalizePublicProfileFields(req.body.publicProfileFields);
                    if (!fieldsCheck.ok) return res.status(400).json({ success: false, message: fieldsCheck.message });
                    publicProfileFields = fieldsCheck.value;
                }
                user.businessDescription = businessDescription;
                user.socialLinks = socialLinks;
                user.publicProfileFields = publicProfileFields;
            }

            if (pincode !== undefined && pincode !== '' && !/^\d{6}$/.test(pincode)) {
                return res.status(400).json({ success: false, message: 'Pincode must be a valid 6-digit number.' });
            }
            if (shopPhone !== undefined && shopPhone !== '' && !/^\d{10}$/.test(shopPhone)) {
                return res.status(400).json({ success: false, message: 'Shop Contact Phone must be a valid 10-digit number.' });
            }

            if (shopDisplayName !== undefined) user.shopDisplayName = shopDisplayName;
            if (businessCategory !== undefined) user.businessCategory = businessCategory;
            if (shopAddress !== undefined) user.shopAddress = shopAddress;
            if (city !== undefined) user.city = city;
            if (state !== undefined) user.state = state;
            if (pincode !== undefined) user.pincode = pincode;
            if (shopPhone !== undefined) user.shopPhone = shopPhone;
            const publicProfileSlug = ensurePublicProfileSlug(user);

            if (shopLogoFile && detectImageFormat(shopLogoFile.buffer) !== ({ 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' })[shopLogoFile.mimetype]) {
                return res.status(400).json({ success: false, message: 'Invalid or mismatched shop logo image content.' });
            }
            if (retailerProfileImageFile && detectImageFormat(retailerProfileImageFile.buffer) !== ({ 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' })[retailerProfileImageFile.mimetype]) {
                return res.status(400).json({ success: false, message: 'Invalid or mismatched retailer profile image content.' });
            }

            if (shopLogoFile) {
                user.shopLogo = await uploadProfileAssetR2(shopLogoFile, user.userId, 'shop-logos');
                uploadedAssets.push({ url: user.shopLogo, remove: deleteOwnShopLogoR2 });
            } else if (req.body?.removeShopLogo === 'true' || req.body?.removeShopLogo === true) {
                user.shopLogo = '';
            }
            if (retailerProfileImageFile) {
                user.retailerProfileImage = await uploadProfileAssetR2(retailerProfileImageFile, user.userId, 'retailer-profile-images');
                uploadedAssets.push({ url: user.retailerProfileImage, remove: deleteOwnRetailerProfileImageR2 });
            } else if (req.body?.removeRetailerProfileImage === 'true' || req.body?.removeRetailerProfileImage === true) {
                user.retailerProfileImage = '';
            }

            await User.updateOne(
                { _id: user._id },
                {
                    $set: {
                        shopDisplayName: user.shopDisplayName,
                        businessCategory: user.businessCategory,
                        shopAddress: user.shopAddress,
                        city: user.city,
                        state: user.state,
                        pincode: user.pincode,
                        shopPhone: user.shopPhone,
                        shopLogo: user.shopLogo,
                        retailerProfileImage: user.retailerProfileImage,
                        publicProfileSlug,
                        ...(sharingFieldsProvided ? {
                            businessDescription,
                            socialLinks,
                            publicProfileFields,
                        } : {}),
                    },
                }
            );

            if (oldLogoUrl && oldLogoUrl !== user.shopLogo) {
                try {
                    await deleteOwnShopLogoR2(oldLogoUrl, user.userId);
                } catch (delErr) {
                    console.warn('Non-fatal old shop logo delete error:', delErr.message);
                }
            }
            if (oldRetailerProfileImageUrl && oldRetailerProfileImageUrl !== user.retailerProfileImage) {
                try {
                    await deleteOwnRetailerProfileImageR2(oldRetailerProfileImageUrl, user.userId);
                } catch (delErr) {
                    console.warn('Non-fatal old retailer profile image delete error:', delErr.message);
                }
            }

            return res.json({
                success: true,
                message: 'Profile updated successfully.',
                retailerProfileImage: user.retailerProfileImage || '',
                shopProfile: {
                    shopLogo: user.shopLogo || '',
                    shopDisplayName: user.shopDisplayName || user.shopName || '',
                    businessCategory: user.businessCategory || '',
                    shopAddress: user.shopAddress || user.businessAddress || '',
                    city: user.city || '',
                    state: user.state || '',
                    pincode: user.pincode || '',
                    shopPhone: user.shopPhone || '',
                    businessDescription: user.businessDescription || '',
                    socialLinks: {
                        whatsapp: user.socialLinks?.whatsapp || '',
                        facebook: user.socialLinks?.facebook || '',
                        instagram: user.socialLinks?.instagram || '',
                    },
                    publicProfileSlug,
                    publicProfileFields: user.publicProfileFields || [],
                },
            });
        } catch (error) {
            console.error('PUT /api/users/profile error:', error);
            for (const uploadedAsset of uploadedAssets) {
                await uploadedAsset.remove(uploadedAsset.url, session.userId);
            }
            return res.status(500).json({ success: false, message: error.message || 'Failed to update profile.' });
        }
    });
});

// Helper: normalize and validate WhatsApp link or phone number
const normalizeWhatsAppLink = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    const digitsOnly = val.replace(/[\s+\-()]/g, '');
    if (/^\d{10,15}$/.test(digitsOnly)) {
        const normalized = digitsOnly.length === 10 ? `91${digitsOnly}` : digitsOnly;
        return { ok: true, value: `https://wa.me/${normalized}` };
    }
    try {
        const parsed = new URL(val);
        if (parsed.protocol === 'https:' && (parsed.hostname === 'wa.me' || parsed.hostname === 'api.whatsapp.com')) {
            return { ok: true, value: parsed.toString() };
        }
    } catch {
        // invalid URL
    }
    return { ok: false, message: 'Enter a valid 10-digit WhatsApp number or https://wa.me/... link.' };
};

// Helper: validate HTTPS-only social URL
const validateHttpsSocialUrl = (raw, label) => {
    const val = String(raw || '').trim();
    if (!val) return { ok: true, value: '' };
    try {
        const parsed = new URL(val);
        if (parsed.protocol === 'https:') {
            return { ok: true, value: parsed.toString() };
        }
    } catch {
        // invalid URL
    }
    return { ok: false, message: `${label} must be a valid https:// URL.` };
};

// PUT /api/users/profile/sharing — Update retailer's own public profile sharing settings
router.put('/profile/sharing', async (req, res) => {
    try {
        const session = await getUserSession(req);
        if (!session || !session.userId) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }

        const user = await User.findOne({ userId: session.userId });
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }

        const businessDescription = String(req.body?.businessDescription || '').trim().slice(0, 500);
        const waCheck = normalizeWhatsAppLink(req.body?.whatsapp);
        if (!waCheck.ok) return res.status(400).json({ success: false, message: waCheck.message });

        const fbCheck = validateHttpsSocialUrl(req.body?.facebook, 'Facebook URL');
        if (!fbCheck.ok) return res.status(400).json({ success: false, message: fbCheck.message });

        const igCheck = validateHttpsSocialUrl(req.body?.instagram, 'Instagram URL');
        if (!igCheck.ok) return res.status(400).json({ success: false, message: igCheck.message });

        user.businessDescription = businessDescription;
        user.socialLinks = {
            whatsapp: waCheck.value,
            facebook: fbCheck.value,
            instagram: igCheck.value,
        };
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'publicProfileFields')) {
            const fieldsCheck = normalizePublicProfileFields(req.body.publicProfileFields);
            if (!fieldsCheck.ok) return res.status(400).json({ success: false, message: fieldsCheck.message });
            user.publicProfileFields = fieldsCheck.value;
        }
        const publicProfileSlug = ensurePublicProfileSlug(user);
        await user.save();

        return res.json({
            success: true,
            message: 'Profile sharing settings saved successfully.',
            sharing: {
                businessDescription: user.businessDescription,
                socialLinks: user.socialLinks,
                publicProfileSlug,
                publicProfileFields: user.publicProfileFields || [],
            },
        });
    } catch (error) {
        console.error('PUT /api/users/profile/sharing error:', error);
        return res.status(500).json({ success: false, message: 'Failed to save profile sharing settings.' });
    }
});

// GET /api/users/public-profile/:retailerId — Public-safe digital business card data
const buildPublicRetailerProfile = (user) => ({
    retailerId: user.userId,
    publicProfileSlug: user.publicProfileSlug || '',
    shopDisplayName: user.shopDisplayName || user.shopName || user.name || 'MB Mitra Retailer',
    businessCategory: user.businessCategory || user.userType || 'Retailer',
    businessDescription: user.businessDescription || '',
    shopLogo: user.shopLogo || '',
    shopAddress: user.shopAddress || user.businessAddress || '',
    shopPhone: user.shopPhone || '',
    city: user.city || '',
    state: user.state || '',
    pincode: user.pincode || '',
    publicProfileFields: (user.publicProfileFields || []).map((field) => ({
        name: field.name,
        value: field.value,
    })),
    socialLinks: {
        whatsapp: user.socialLinks?.whatsapp || '',
        facebook: user.socialLinks?.facebook || '',
        instagram: user.socialLinks?.instagram || '',
    },
});

router.get('/public-profile/slug/:slug', async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
            return res.status(400).json({ success: false, message: 'Invalid shop profile link.' });
        }

        const user = await User.findOne({ publicProfileSlug: slug })
            .select('userId retailerId shopDisplayName shopName name businessCategory userType businessDescription shopLogo shopAddress shopPhone city state pincode socialLinks publicProfileFields publicProfileSlug');
        if (!user) {
            return res.status(404).json({ success: false, message: 'Retailer profile not found.' });
        }

        return res.json({ success: true, publicProfile: buildPublicRetailerProfile(user) });
    } catch (error) {
        console.error('GET /api/users/public-profile/slug/:slug error:', error);
        return res.status(500).json({ success: false, message: 'Failed to load public profile.' });
    }
});

router.get('/public-profile/:retailerId', async (req, res) => {
    try {
        const rawId = String(req.params.retailerId || '').trim();
        if (!rawId) {
            return res.status(400).json({ success: false, message: 'Retailer ID is required.' });
        }

        const user = await User.findOne({
            $or: [
                { userId: rawId },
                { retailerId: rawId },
            ],
        }).select('userId retailerId shopDisplayName shopName name businessCategory userType businessDescription shopLogo shopAddress shopPhone city state pincode socialLinks publicProfileFields publicProfileSlug status');

        if (!user) {
            return res.status(404).json({ success: false, message: 'Retailer profile not found.' });
        }

        if (!user.publicProfileSlug) {
            ensurePublicProfileSlug(user);
            await user.save();
        }
        return res.json({ success: true, publicProfile: buildPublicRetailerProfile(user) });
    } catch (error) {
        console.error('GET /api/users/public-profile/:retailerId error:', error);
        return res.status(500).json({ success: false, message: 'Failed to load public profile.' });
    }
});

module.exports = router;
