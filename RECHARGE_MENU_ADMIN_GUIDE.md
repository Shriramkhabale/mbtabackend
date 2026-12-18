# Recharge Menu - Admin Configuration Guide

**Purpose**: Enable/disable recharge menu for retailers through admin panel  
**Status**: ✅ Complete  
**Version**: 1.0.0  

---

## 📋 Overview

The recharge menu provides retailers with access to:
- Mobile prepaid recharge
- DTH recharge
- Postpaid bill payments
- Electricity bill payments
- Gas bill payments
- FASTag recharge
- Gift card recharge
- Transaction history

This guide explains how to manage the recharge menu from the admin panel.

---

## 🚀 Initial Setup

### Step 1: Run Menu Initialization Script
```bash
node scripts/initializeRechargeMenu.js
```

This creates:
- ✅ Recharge TopTab (top navigation)
- ✅ Recharge SidebarMenu (main menu)
- ✅ 8 sub-menu items for each service type

**Output**:
```
✨ Recharge menu initialization complete!

Menu structure:
  Recharge (Main Menu)
  ├── Mobile Recharge
  ├── DTH Recharge
  ├── Postpaid Bills
  ├── Electricity Bills
  ├── Gas Bills
  ├── FASTag
  ├── Gift Cards
  └── Recharge History
```

### Step 2: Verify in Admin Panel
1. Login as admin
2. Navigate to admin dashboard
3. Look for "Recharge" in:
   - **Top tabs** (horizontal navigation)
   - **Sidebar menu** (left navigation)

---

## 🔧 Admin API Endpoints

### 1. Get Recharge Menu
**GET** `/api/recharge-menu`

**Purpose**: Fetch all recharge menu items (public endpoint)

**Response**:
```json
{
  "success": true,
  "topTab": {
    "_id": "...",
    "label": "Recharge",
    "url": "/recharge",
    "order": 20
  },
  "sidebarItems": [
    {
      "_id": "...",
      "label": "Recharge Services",
      "url": "/recharge",
      "isActive": true,
      "order": 1
    },
    {
      "_id": "...",
      "label": "Mobile Recharge",
      "url": "/recharge/mobile",
      "isActive": true,
      "order": 2
    }
    // ... more items
  ]
}
```

---

### 2. Enable Recharge Menu
**POST** `/api/recharge-menu/enable`

**Purpose**: Activate recharge menu for all retailers  
**Auth**: Admin only

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/recharge-menu/enable \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json"
```

**Response**:
```json
{
  "success": true,
  "message": "Recharge menu enabled",
  "updated": 9
}
```

---

### 3. Disable Recharge Menu
**POST** `/api/recharge-menu/disable`

**Purpose**: Deactivate recharge menu for all retailers  
**Auth**: Admin only

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/recharge-menu/disable \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json"
```

**Response**:
```json
{
  "success": true,
  "message": "Recharge menu disabled",
  "updated": 9
}
```

---

### 4. Update Menu Item
**PUT** `/api/recharge-menu/item/:id`

**Purpose**: Modify individual menu item  
**Auth**: Admin only

**Request Body**:
```json
{
  "label": "Mobile Prepaid Recharge",
  "url": "/recharge/mobile-prepaid",
  "isActive": true,
  "order": 2
}
```

**cURL Example**:
```bash
curl -X PUT http://localhost:5000/api/recharge-menu/item/ITEM_ID \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "label": "Mobile Prepaid",
    "isActive": true,
    "order": 2
  }'
```

**Response**:
```json
{
  "success": true,
  "message": "Menu item updated",
  "item": {
    "_id": "...",
    "label": "Mobile Prepaid",
    "url": "/recharge/mobile",
    "isActive": true,
    "order": 2
  }
}
```

---

### 5. Reorder Menu Items
**POST** `/api/recharge-menu/reorder`

**Purpose**: Change menu item order/sequence  
**Auth**: Admin only

**Request Body**:
```json
{
  "orderedIds": [
    "id_of_item_1",
    "id_of_item_2",
    "id_of_item_3"
  ]
}
```

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/recharge-menu/reorder \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "orderedIds": ["item1", "item2", "item3"]
  }'
```

**Response**:
```json
{
  "success": true,
  "message": "Menu items reordered"
}
```

---

### 6. Get Menu Status
**GET** `/api/recharge-menu/status`

**Purpose**: Check if menu is enabled/disabled  
**Auth**: Admin only

**cURL Example**:
```bash
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"
```

**Response**:
```json
{
  "success": true,
  "status": {
    "isEnabled": true,
    "topTabExists": true,
    "menuItemsCount": 9,
    "menuItems": [
      {
        "_id": "...",
        "label": "Recharge Services",
        "url": "/recharge",
        "isActive": true,
        "order": 1
      }
      // ... more items
    ]
  }
}
```

---

### 7. Reset to Default
**POST** `/api/recharge-menu/reset`

**Purpose**: Restore default recharge menu structure  
**Auth**: Admin only

**cURL Example**:
```bash
curl -X POST http://localhost:5000/api/recharge-menu/reset \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json"
```

**Response**:
```json
{
  "success": true,
  "message": "Recharge menu reset to default configuration",
  "itemsCreated": 9
}
```

---

## 📊 Menu Structure

### Default Menu Hierarchy
```
Recharge (TopTab + SidebarMenu)
├── Recharge Services (Main)
├── Mobile Recharge
├── DTH Recharge
├── Postpaid Bills
├── Electricity Bills
├── Gas Bills
├── FASTag
├── Gift Cards
└── Recharge History
```

### Database Storage
```
TopTab Collection:
  {
    _id: ObjectId,
    label: "Recharge",
    url: "/recharge",
    order: 20
  }

SidebarMenu Collection:
  [
    { label: "Recharge Services", url: "/recharge", isActive: true, order: 1 },
    { label: "Mobile Recharge", url: "/recharge/mobile", isActive: true, order: 2 },
    ... more items
  ]
```

---

## 👥 Admin Interface Integration

### For Frontend UI (React/Vue)

**Fetch Menu Items**:
```javascript
// Get menu
const response = await fetch('/api/recharge-menu');
const { topTab, sidebarItems } = await response.json();

// Display in UI
renderMenuItems(sidebarItems);
```

**Enable Menu**:
```javascript
const response = await fetch('/api/recharge-menu/enable', {
  method: 'POST',
  headers: { 'Authorization': `Bearer ${token}` }
});
const result = await response.json();
console.log(`Menu updated: ${result.updated} items`);
```

**Disable Menu**:
```javascript
const response = await fetch('/api/recharge-menu/disable', {
  method: 'POST',
  headers: { 'Authorization': `Bearer ${token}` }
});
```

**Update Item**:
```javascript
const response = await fetch(`/api/recharge-menu/item/${itemId}`, {
  method: 'PUT',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    label: 'New Label',
    isActive: true,
    order: 2
  })
});
```

---

## 🎯 Common Admin Tasks

### Task 1: Enable Recharge for All Retailers
```bash
# 1. API call
curl -X POST http://localhost:5000/api/recharge-menu/enable \
  -H "Authorization: Bearer ADMIN_TOKEN"

# 2. Check status
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"

# Expected: isEnabled: true
```

### Task 2: Disable Specific Menu Item
```bash
# 1. Get menu status to find item ID
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"

# 2. Disable that item
curl -X PUT http://localhost:5000/api/recharge-menu/item/ITEM_ID \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"isActive": false}'
```

### Task 3: Change Menu Order
```bash
# 1. Get current items
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"

# 2. Reorder (put Mobile Recharge first)
curl -X POST http://localhost:5000/api/recharge-menu/reorder \
  -H "Authorization: Bearer ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"orderedIds": ["mobile_id", "dth_id", "postpaid_id", ...]}'
```

### Task 4: Hide and Show Menu Seasonally
```bash
# Disable during maintenance
curl -X POST http://localhost:5000/api/recharge-menu/disable \
  -H "Authorization: Bearer ADMIN_TOKEN"

# Re-enable after maintenance
curl -X POST http://localhost:5000/api/recharge-menu/enable \
  -H "Authorization: Bearer ADMIN_TOKEN"
```

---

## 🔐 Permissions & Security

### Required Permissions
```javascript
// In User model - Admin role check
if (user.role !== 'admin') {
  return 403 error
}
```

### Who Can Access?
- ✅ Admins: Full access
- ❌ Retailers: Read-only (view menu)
- ❌ Employees: Read-only (view menu)
- ❌ Customers: Read-only (view menu)

### Security Features
- ✅ Bearer token authentication required
- ✅ Admin role verification
- ✅ Input validation
- ✅ Error logging

---

## 📱 Retailer Experience

### What Retailers See

**When Enabled**:
```
Dashboard
├── Top Navigation
│   ├── Dashboard
│   ├── PAN Card
│   ├── Tools
│   ├── Offline Work
│   └── [Recharge] ← NEW
├── Sidebar Menu
│   ├── Recharge Services
│   ├── ├── Mobile Recharge
│   ├── ├── DTH Recharge
│   ├── ├── Postpaid Bills
│   ├── ├── Electricity Bills
│   ├── ├── Gas Bills
│   ├── ├── FASTag
│   ├── ├── Gift Cards
│   ├── └── Recharge History
```

**When Disabled**:
```
Dashboard
├── Top Navigation
│   ├── Dashboard
│   ├── PAN Card
│   ├── Tools
│   └── Offline Work
├── Sidebar Menu
│   ├── Dashboard
│   ├── Offline Work
│   └── ... (no Recharge)
```

---

## 🧪 Testing Menu Management

### Test 1: Enable Menu
```bash
curl -X POST http://localhost:5000/api/recharge-menu/enable \
  -H "Authorization: Bearer ADMIN_TOKEN"
# Expected: { "success": true, "updated": 9 }
```

### Test 2: Verify Status
```bash
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"
# Expected: { "isEnabled": true, "menuItemsCount": 9 }
```

### Test 3: Get Public View
```bash
curl -X GET http://localhost:5000/api/recharge-menu
# Expected: 9 menu items with correct structure
```

### Test 4: Disable Menu
```bash
curl -X POST http://localhost:5000/api/recharge-menu/disable \
  -H "Authorization: Bearer ADMIN_TOKEN"
# Expected: { "success": true, "updated": 9 }
```

### Test 5: Verify Disabled
```bash
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"
# Expected: { "isEnabled": false }
```

---

## 🐛 Troubleshooting

### Menu Not Showing
**Problem**: Recharge menu not visible to retailers  
**Solution**: 
1. Run initialization script: `node scripts/initializeRechargeMenu.js`
2. Enable menu: `POST /api/recharge-menu/enable`
3. Clear browser cache
4. Refresh page

### Items Not Updating
**Problem**: Menu changes not reflecting immediately  
**Solution**:
1. Check browser cache (F5 hard refresh)
2. Verify items are `isActive: true`
3. Check database: `db.sidebarmenus.find({ url: /recharge/ })`

### Permission Denied
**Problem**: Getting 403 error when managing menu  
**Solution**:
1. Verify user is admin: `db.users.find({ role: 'admin' })`
2. Check Authorization header: `Bearer VALID_JWT_TOKEN`
3. Ensure token is not expired

### Items Out of Order
**Problem**: Menu items displaying in wrong sequence  
**Solution**:
1. Check order values: `db.sidebarmenus.find({ url: /recharge/ }).sort({ order: 1 })`
2. Reorder: `POST /api/recharge-menu/reorder` with correct array

---

## 📈 Monitoring

### Check Menu Status Regularly
```bash
# Monitor menu health
curl -X GET http://localhost:5000/api/recharge-menu/status \
  -H "Authorization: Bearer ADMIN_TOKEN"
```

**Healthy Status**:
```json
{
  "isEnabled": true,
  "topTabExists": true,
  "menuItemsCount": 9,
  "menuItems": [...]
}
```

---

## 📚 Reference

**Files Created**:
- `scripts/initializeRechargeMenu.js` - Menu initialization
- `routes/rechargeMenuRoutes.js` - Admin API endpoints
- `RECHARGE_MENU_ADMIN_GUIDE.md` - This guide

**Modified Files**:
- `index.js` - Registered routes

**Database Collections**:
- `toptabs` - Top navigation items
- `sidebarmenus` - Sidebar menu items

---

## 🎉 Summary

✅ **Initialization**: One-time script setup  
✅ **Admin Control**: 7 API endpoints for management  
✅ **Easy Enable/Disable**: Single API calls  
✅ **Flexible Configuration**: Customize menu items  
✅ **Secure**: Admin-only access  
✅ **Transparent**: Check status anytime  

---

**Version**: 1.0.0  
**Last Updated**: December 19, 2024  
**Status**: ✅ Ready for Production  
