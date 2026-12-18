# Admin Services Panel - Recharge Services Integration

**How Retailers Get Recharge Services**

---

## 🎯 Overview

The admin panel now includes **Recharge Services** as a service that can be:
1. ✅ Granted to retailers (enable access)
2. ✅ Revoked from retailers (disable access)
3. ✅ Tracked (see how many retailers have access)

---

## 📋 Admin Panel UI

### Location: Admin Dashboard → Services Management

Your admin panel will show:

```
┌──────────────────────────────────────────┐
│  SERVICES MANAGEMENT                     │
├──────────────────────────────────────────┤
│                                          │
│  ☑ PAN Card Services          (45) ✓    │
│  ☑ Tools & AI Utilities       (67) ✓    │
│  ☑ CRM Suite                  (38) ✓    │
│  ☑ Offline Work Services      (52) ✓    │
│  ☑ Recharge Services          (0)  ✗   │ ← NEW!
│  ☑ Wallet & Fund Management   (89) ✓    │
│                                          │
│  Total Retailers: 156                    │
│                                          │
│  [Save Services Access]                  │
│                                          │
└──────────────────────────────────────────┘
```

---

## 🔧 Admin API Endpoints (3 New)

### 1. Get All Services & Access Count

**GET** `/api/admin/services-access`

**Purpose**: Fetch all services and count of retailers with access

**cURL Example**:
```bash
curl -X GET http://localhost:5000/api/admin/services-access \
  -H "Authorization: Bearer ADMIN_TOKEN"
```

**Response**:
```json
{
  "success": true,
  "services": [
    {
      "id": "panCard",
      "name": "PAN Card Services",
      "icon": "💳",
      "description": "PAN applications and processing",
      "permission": "panCard",
      "count": 45
    },
    {
      "id": "recharge",
      "name": "Recharge Services",
      "icon": "📱",
      "description": "Mobile, DTH, postpaid, electricity, gas, FASTag recharges",
      "permission": "rechargeModule",
      "count": 0
    },
    // ... more services
  ]
}
```

---

### 2. Grant Recharge Service to Retailer

**POST** `/api/admin/grant-service/recharge`

**Purpose**: Enable recharge access for a specific retailer

**Request Body**:
```json
{
  "retailerId": "MBTAR12345"
}
```

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/admin/grant-service/recharge \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"retailerId": "MBTAR12345"}'
```

**Response**:
```json
{
  "success": true,
  "message": "recharge service granted to MBTAR12345",
  "user": {
    "userId": "MBTAR12345",
    "permissions": [
      "panCard",
      "toolsModule",
      "rechargeModule",
      "recharge.view",
      "recharge.mobilePrepaid",
      "recharge.dth",
      "recharge.postpaid",
      "recharge.electricity",
      "recharge.gas",
      "recharge.fastag",
      "recharge.giftcard",
      "recharge.history",
      // ... other permissions
    ]
  }
}
```

---

### 3. Revoke Recharge Service from Retailer

**POST** `/api/admin/revoke-service/recharge`

**Purpose**: Disable recharge access for a specific retailer

**Request Body**:
```json
{
  "retailerId": "MBTAR12345"
}
```

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/admin/revoke-service/recharge \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"retailerId": "MBTAR12345"}'
```

**Response**:
```json
{
  "success": true,
  "message": "recharge service revoked from MBTAR12345",
  "user": {
    "userId": "MBTAR12345",
    "permissions": [
      "panCard",
      "toolsModule",
      // recharge permissions removed
    ]
  }
}
```

---

## 🎮 Admin Operations

### Operation 1: Enable Recharge for Specific Retailer

**Admin clicks "Enable" on Recharge Services → Select Retailer → Confirm**

```
Admin Action:
  1. Open Services Management
  2. Find "Recharge Services" - shows "0 retailers"
  3. Click checkbox or action button
  4. Select retailer(s)
  5. Click "Grant Access"
  
Backend:
  API: POST /api/admin/grant-service/recharge
  Adds these permissions to retailer:
    - rechargeModule
    - recharge.view
    - recharge.mobilePrepaid
    - recharge.dth
    - recharge.postpaid
    - recharge.electricity
    - recharge.gas
    - recharge.fastag
    - recharge.giftcard
    - recharge.history

Result:
  ✅ Retailer now sees "Recharge" in dashboard
  ✅ Retailer can access all recharge services
```

### Operation 2: Disable Recharge for Specific Retailer

**Admin clicks "Disable" → Select Retailer → Confirm**

```
Admin Action:
  1. Find "Recharge Services" - shows "X retailers"
  2. Click revoke/disable button
  3. Select retailer(s)
  4. Click "Revoke Access"

Backend:
  API: POST /api/admin/revoke-service/recharge
  Removes all recharge permissions from retailer:
    - rechargeModule
    - recharge.view
    - All sub-permissions...

Result:
  ❌ Retailer no longer sees "Recharge"
  ❌ Retailer cannot access recharge services
```

### Operation 3: Bulk Enable for All Retailers

```bash
# Get all retailers
GET /api/users?role=retailer

# Grant recharge to each
POST /api/admin/grant-service/recharge
  body: { "retailerId": "MBTAR001" }
POST /api/admin/grant-service/recharge
  body: { "retailerId": "MBTAR002" }
// ... for each retailer
```

---

## 📱 What Retailers See After Service is Granted

### Dashboard Menu (When Recharge is Enabled)

```
Top Navigation:
  Dashboard | PAN Card | Tools | Recharge ← NEW! | Wallet | Account

Sidebar Menu:
  ├─ Dashboard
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
  ├─ Wallet
  └─ Account
```

---

## 🔐 Permissions Added

When recharge service is granted to a retailer, these permissions are added:

```javascript
[
  "rechargeModule",          // Main module access
  "recharge.view",           // View recharge menu
  "recharge.mobilePrepaid",  // Can do mobile recharge
  "recharge.dth",            // Can do DTH recharge
  "recharge.postpaid",       // Can do postpaid bills
  "recharge.electricity",    // Can do electricity bills
  "recharge.gas",            // Can do gas bills
  "recharge.fastag",         // Can do FASTag recharge
  "recharge.giftcard",       // Can do gift card recharge
  "recharge.history",        // Can view transaction history
  "recharge.complaint",      // Can raise complaints
  "recharge.dispute"         // Can raise disputes
]
```

---

## 📊 Available Services (In Admin Panel)

| Service | Icon | Access Control |
|---------|------|-----------------|
| PAN Card Services | 💳 | Individual retailer grant/revoke |
| Tools & AI Utilities | ⚡ | Individual retailer grant/revoke |
| CRM Suite | 👥 | Individual retailer grant/revoke |
| Offline Work Services | 📁 | Individual retailer grant/revoke |
| **Recharge Services** | **📱** | **Individual retailer grant/revoke** |
| Wallet & Fund Management | 💰 | Individual retailer grant/revoke |

---

## 🚀 Integration Steps

### For Frontend (Admin Panel UI)

1. **Fetch services list**:
   ```javascript
   const response = await fetch('/api/admin/services-access', {
     headers: { Authorization: `Bearer ${adminToken}` }
   });
   const { services } = await response.json();
   ```

2. **Display services**:
   ```javascript
   services.forEach(service => {
     console.log(`${service.icon} ${service.name} (${service.count} retailers)`);
   });
   ```

3. **Grant service**:
   ```javascript
   const response = await fetch(`/api/admin/grant-service/${serviceName}`, {
     method: 'POST',
     headers: { Authorization: `Bearer ${adminToken}` },
     body: JSON.stringify({ retailerId: selectedRetailer })
   });
   ```

4. **Revoke service**:
   ```javascript
   const response = await fetch(`/api/admin/revoke-service/${serviceName}`, {
     method: 'POST',
     headers: { Authorization: `Bearer ${adminToken}` },
     body: JSON.stringify({ retailerId: selectedRetailer })
   });
   ```

---

## 🧪 Testing

### Test 1: Get Services List
```bash
curl -X GET http://localhost:5000/api/admin/services-access \
  -H "Authorization: Bearer ADMIN_TOKEN"
# Expected: 6 services, recharge has count: 0
```

### Test 2: Grant Recharge to Retailer
```bash
curl -X POST http://localhost:5000/api/admin/grant-service/recharge \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"retailerId":"MBTAR00001"}'
# Expected: success: true, permissions added
```

### Test 3: Verify Retailer Sees Recharge
```bash
# Login as that retailer
# Should see "Recharge" in dashboard menu
```

### Test 4: Revoke Service
```bash
curl -X POST http://localhost:5000/api/admin/revoke-service/recharge \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"retailerId":"MBTAR00001"}'
# Expected: success: true, permissions removed
```

### Test 5: Verify Retailer Can't Access
```bash
# Refresh retailer dashboard
# "Recharge" menu should disappear
```

---

## 📈 Admin Dashboard Metrics

Track recharge service adoption:
- Total retailers with recharge access
- Monthly active recharge users
- Total transactions
- Failed/successful recharge rate
- Revenue generated

---

## ✅ Verification

After integration, verify:
- [ ] Recharge appears in Services Management panel
- [ ] Shows count of retailers (initially 0)
- [ ] Can grant service to retailer
- [ ] Retailer sees recharge in dashboard after grant
- [ ] Can revoke service from retailer
- [ ] Retailer loses recharge access after revoke
- [ ] All permissions correctly added/removed
- [ ] No errors in backend logs

---

## 📞 Support

**Admin API**: 3 endpoints in `/api/admin/`  
**Services Panel**: Integrates with existing admin UI  
**Permissions**: Auto-managed via grant/revoke endpoints  

---

**Version**: 1.0.0  
**Date**: December 19, 2024  
**Status**: ✅ Ready for Integration  
