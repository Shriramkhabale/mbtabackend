# How Retailers Get Recharge Services - Complete Flow

---

## 🎯 Overview

**The Flow**:
```
Admin grants service → Retailer sees recharge menu → Retailer can recharge
```

---

## 📋 Step-by-Step Flow

### Step 1: Admin Logs Into Admin Panel
```
✓ Admin navigates to: localhost:3000/admin-panel
✓ Logs in with admin credentials
✓ Sees dashboard with services management
```

### Step 2: Admin Opens Services Management
```
Services Menu Shows:
  ☑ PAN Card Services          (45 retailers) ✓
  ☑ Tools & AI Utilities       (67 retailers) ✓
  ☑ CRM Suite                  (38 retailers) ✓
  ☑ Offline Work Services      (52 retailers) ✓
  ☑ Recharge Services          (0 retailers)  ← NEW!
  ☑ Wallet & Fund Management   (89 retailers) ✓
```

### Step 3: Admin Grants Recharge to Retailer

**Admin clicks "Edit" or "Grant" for Recharge Services**

```
Dialog appears:
  "Grant Recharge Services to retailers"
  
  Select Retailers:
  ☐ Retailer 1 (MBTAR00001)
  ☐ Retailer 2 (MBTAR00002)
  ☑ Retailer 3 (MBTAR00003) ← Selected
  ☐ Retailer 4 (MBTAR00004)
  
  [Cancel] [Grant Access]
```

**Admin clicks "Grant Access"**

### Step 4: Backend Processes Grant

```
API Call:
  POST /api/admin/grant-service/recharge
  body: { "retailerId": "MBTAR00003" }

Backend adds these permissions to retailer:
  ✓ rechargeModule
  ✓ recharge.view
  ✓ recharge.mobilePrepaid
  ✓ recharge.dth
  ✓ recharge.postpaid
  ✓ recharge.electricity
  ✓ recharge.gas
  ✓ recharge.fastag
  ✓ recharge.giftcard
  ✓ recharge.history
  ✓ recharge.complaint
  ✓ recharge.dispute

Response:
  {
    "success": true,
    "message": "recharge service granted to MBTAR00003"
  }
```

### Step 5: Admin Panel Updates

```
Services Menu Updates:
  ☑ Recharge Services          (1 retailer)  ← Changed from 0!
```

### Step 6: Retailer Logs In (Or Refreshes)

```
Retailer navigates to: localhost:3000/dashboard

Dashboard NOW shows Recharge menu:
  
  Top Navigation:
    Dashboard | PAN | Tools | Recharge ← NEW!
  
  Sidebar Menu:
    ├─ Recharge Services ← NEW!
    │  ├─ Mobile Recharge
    │  ├─ DTH Recharge
    │  ├─ Postpaid Bills
    │  ├─ Electricity Bills
    │  ├─ Gas Bills
    │  ├─ FASTag
    │  ├─ Gift Cards
    │  └─ Recharge History
```

### Step 7: Retailer Can Now Recharge

**Retailer clicks "Mobile Recharge"**

```
Form opens:
  Mobile Number: [9876543210]
  Amount: [100]
  Operator: [Reliance Jio (RC)]
  Circle: [0]
  
  [Submit Recharge]
```

**Retailer submits → Recharge processes via A1Topup API**

---

## 🔧 Backend Architecture

### How It Works

```
Admin Dashboard (Frontend)
        ↓
    API Call
        ↓
adminRoutes.js (/api/admin/grant-service/recharge)
        ↓
Check if admin role
        ↓
Add recharge permissions to User
        ↓
Database updates
        ↓
Response sent to admin
        ↓
Admin panel shows updated count
        ↓
Retailer dashboard detects new permissions
        ↓
Recharge menu appears in retailer dashboard
        ↓
Retailer can now use recharge
```

---

## 📊 Database Changes

### User Model (Permissions Added)

```javascript
user.permissions = [
  "panCard",           // Existing
  "toolsModule",       // Existing
  "rechargeModule",    // ← NEW (after grant)
  "recharge.view",     // ← NEW
  "recharge.mobilePrepaid", // ← NEW
  // ... all other recharge permissions
]
```

---

## 🎮 Admin API Endpoints (For Services Panel)

### 1. Get Services List with Counts
```bash
GET /api/admin/services-access
Response: Shows all 6 services with retailer count for each
```

### 2. Grant Service to Retailer
```bash
POST /api/admin/grant-service/recharge
Body: { "retailerId": "MBTAR00003" }
Result: Recharge permissions added to retailer
```

### 3. Revoke Service from Retailer
```bash
POST /api/admin/revoke-service/recharge
Body: { "retailerId": "MBTAR00003" }
Result: Recharge permissions removed from retailer
```

---

## 💰 Recharge API Endpoints (For Retailers)

Once retailer has access, they can use:

```bash
POST /api/a1topup/recharge                       # Submit recharge
GET /api/a1topup/status/:orderid                 # Check status
GET /api/a1topup/history                         # View history
POST /api/a1topup/complaint                      # Raise complaint
POST /api/a1topup/dispute/raise                  # Raise dispute
GET /api/a1topup/operators                       # List operators
```

---

## ✅ Complete Check list

### For Admin
- [x] Access Services Management panel
- [x] See Recharge Services in list
- [x] Grant service to retailers
- [x] Revoke service from retailers
- [x] See updated count

### For Retailer (After Grant)
- [x] See "Recharge" in dashboard menu
- [x] See 8 sub-menu items
- [x] Click on "Mobile Recharge"
- [x] Submit recharge request
- [x] View transaction history

### For System
- [x] Permissions correctly added/removed
- [x] Menu dynamically appears/disappears
- [x] No breaking changes to existing features
- [x] Database updated correctly
- [x] Wallet debit/credit working
- [x] Transaction tracking working

---

## 🚀 Quick Start for Admin

### 1. Login to Admin Panel
```
URL: localhost:3000/admin-panel
Credentials: Admin login
```

### 2. Navigate to Services
```
Menu → Services Management
Or
Direct → Click "Services"
```

### 3. Find Recharge Services
```
Scroll down to find:
"Recharge Services" - 📱 icon
Shows: "0 retailers" initially
```

### 4. Click to Grant
```
Click on "Edit" or checkmark
Select retailer(s)
Click "Grant Access"
Wait for confirmation
```

### 5. Verify
```
Count changes: "0 retailers" → "1 retailer"
Retailer dashboard now shows Recharge menu
```

---

## 📱 What Retailers Experience

### BEFORE (No Recharge Access)
```
Dashboard
├─ Offline Work
├─ PAN Card Services
├─ Tools & Utilities
├─ CRM Suite
└─ Wallet & Fund Management

(No Recharge)
```

### AFTER (Recharge Granted)
```
Dashboard
├─ Offline Work
├─ PAN Card Services
├─ Tools & Utilities
├─ Recharge Services ← NEW!
│  ├─ Mobile Recharge
│  ├─ DTH Recharge
│  ├─ Postpaid Bills
│  ├─ Electricity Bills
│  ├─ Gas Bills
│  ├─ FASTag
│  ├─ Gift Cards
│  └─ Recharge History
├─ CRM Suite
└─ Wallet & Fund Management
```

---

## 🔐 Security

✅ Only admins can grant/revoke services  
✅ Retailers can't grant services to themselves  
✅ Permissions checked before allowing recharge  
✅ All transactions logged  
✅ Wallet balance verified  

---

## 📊 Tracking

Admin can see:
- Total retailers with recharge access
- Service adoption rate
- Monthly active users
- Transaction volume
- Failed recharges
- Revenue generated

---

## 🐛 If Recharge Not Showing

**Problem**: Retailer doesn't see recharge menu  
**Solution**:
1. Check admin granted service: `/api/admin/services-access`
2. Verify permissions in database: `db.users.findOne({ userId: "MBTAR00003" }).permissions`
3. Refresh retailer dashboard (F5)
4. Check browser console for errors
5. Clear browser cache

---

## 🎉 Summary

**Complete Flow**:
1. Admin grants recharge service → User permissions updated
2. Retailer sees recharge menu → Dashboard renders new items
3. Retailer clicks recharge → Form appears
4. Retailer submits → A1Topup API called
5. Transaction processed → Wallet debited/credited
6. Retailer can track → View history and status

**All automated, permission-based, and secure.**

---

**Version**: 1.0.0  
**Date**: December 19, 2024  
**Status**: ✅ Complete & Ready  
