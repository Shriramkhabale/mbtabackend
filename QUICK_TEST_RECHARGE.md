# ⚡ Quick Test Guide - Recharge Menu

**Estimated Time**: 10 minutes  
**Status**: Ready to test

---

## ✅ Pre-Test Checklist

- [ ] Backend running: `npm start` (port 5000)
- [ ] Frontend running: `npm start` (port 3000)
- [ ] MongoDB connected
- [ ] Initialization script run: `node scripts/initializeRechargeMenu.js` ✅ (Already done)
- [ ] A1TOPUP_MODE=sandbox in .env ✅ (Already configured)
- [ ] Admin account available for testing
- [ ] Retailer account available for testing

---

## 🔄 Test Flow (5 Minutes)

### Part 1: Admin Grants Recharge (2 min)

1. **Login to Admin Panel**
   ```
   URL: http://localhost:3000/admin-panel
   Username: (admin credentials)
   Password: (admin password)
   ```

2. **Navigate to User Management**
   ```
   Click: Users Management in sidebar
   OR
   Search for a retailer user
   Example: MBTAR00001 (Retailer Name)
   ```

3. **Find Recharge Services in Permissions**
   ```
   Scroll down in "Permissions" section
   Look for: "Recharge Services" (📱 icon)
   Description: "Mobile, DTH, postpaid, electricity, gas, FASTag, gift cards"
   ```

4. **Grant Recharge Access**
   ```
   ☐ Check the "Recharge Services" checkbox
   ☐ This auto-checks 11 sub-permissions:
     - recharge.view
     - recharge.mobilePrepaid
     - recharge.dth
     - recharge.postpaid
     - recharge.electricity
     - recharge.gas
     - recharge.fastag
     - recharge.giftcard
     - recharge.history
     - recharge.complaint
     - recharge.dispute
   
   ☑ Click "Save Services Access" or "Save Changes"
   ✓ See success notification: "Services saved successfully" or similar
   ```

---

### Part 2: Retailer Sees & Uses Recharge (3 min)

5. **Logout from Admin**
   ```
   Click Logout button
   OR press Ctrl+L
   ```

6. **Login as Retailer**
   ```
   URL: http://localhost:3000/login
   Username: (retailer account that received permission)
   Password: (retailer password)
   ```

7. **Check Sidebar for Recharge Menu**
   ```
   Dashboard loads
   Look at sidebar menu
   
   Expected to see:
   ├─ Offline Work
   ├─ Pan Card Services
   ├─ Tools & Utilities
   ├─ **Recharge Services** ← NEW! (should be here)
   ├─ CRM Suite
   └─ Wallet & Fund Management
   ```

8. **Click Recharge Menu**
   ```
   Click: "Recharge Services" or "Recharge" in sidebar
   URL changes to: http://localhost:3000/recharge
   Page loads with tabs
   ```

9. **Verify Recharge Page**
   ```
   Top tabs visible:
   📱 Mobile Prepaid  |  📺 DTH Recharge  |  💳 Postpaid Bills
   ⚡ Electricity Bills  |  🔥 Gas Bills  |  🛣️ FASTag Recharge
   🎁 Gift Cards  |  📜 Recharge History
   
   Top right shows:
   "Wallet Balance: ₹1000" (or current balance)
   
   Form fields visible:
   - Mobile/Subscriber Number *
   - Select Operator *
   - Circle Code (for mobile prepaid)
   - Recharge Amount (₹) *
   - [Submit Recharge] button
   ```

---

## 🧪 Test Cases (5 Minutes)

### Test 1: Valid Recharge Submission ✓

**Steps**:
```
1. Select tab: "Mobile Prepaid"
2. Fill form:
   - Mobile Number: 9876543210
   - Operator: Reliance Jio (RC)
   - Circle Code: Pan India (0)
   - Amount: 100
3. Click "Submit Recharge"
```

**Expected Result**:
```
✓ Success notification appears
✓ Form clears
✓ Wallet balance updates (shows ₹900 instead of ₹1000)
✓ No errors in browser console
```

---

### Test 2: Validation - Missing Fields ✗

**Steps**:
```
1. Leave "Mobile Number" blank
2. Click "Submit Recharge"
```

**Expected Result**:
```
✓ Error notification: "Missing Details - Please fill all required fields"
✓ Form does NOT submit
✓ Wallet balance unchanged
```

---

### Test 3: Validation - Invalid Amount ✗

**Steps**:
```
1. Fill all fields
2. Amount: 5 (less than ₹10)
3. Click "Submit Recharge"
```

**Expected Result**:
```
✓ Error notification: "Invalid Amount - Minimum recharge amount is ₹10"
✓ Form does NOT submit
✓ Wallet balance unchanged
```

---

### Test 4: Validation - Insufficient Balance ✗

**Steps**:
```
1. Fill all fields
2. Amount: 999999 (more than wallet balance)
3. Click "Submit Recharge"
```

**Expected Result**:
```
✓ Error notification: "Insufficient Balance - Your wallet balance is insufficient"
✓ Form does NOT submit
✓ Wallet balance unchanged
```

---

### Test 5: Check History ✓

**Steps**:
```
1. Click "Recharge History" tab
```

**Expected Result**:
```
✓ Table appears with columns:
  - Date & Time
  - Number
  - Amount
  - Operator
  - Status
  - Transaction ID

✓ Shows all previous transactions (from Test 1)
✓ Shows correct status: Initiated/Pending/Success/Failed
```

---

### Test 6: Permission Restriction ✓

**Steps**:
1. Admin revokes recharge access
2. Retailer tries accessing `/recharge` directly
   ```
   URL: http://localhost:3000/recharge
   ```

**Expected Result**:
```
✓ Access Restricted notice appears
✓ Message: "You do not have permission to access Recharge Services"
✓ Button to go back to dashboard
✓ Recharge menu disappears from sidebar
```

---

## 🐛 If Something Goes Wrong

### Recharge Menu Not in Sidebar

**Check**:
```bash
# 1. Database has entry
mongo
use mbmitra
db.sidbarmenus.findOne({ label: 'Recharge' })

# Should return:
{
  "_id": ObjectId(...),
  "label": "Recharge",
  "url": "/recharge",
  "isActive": true,
  "order": 11
}

# 2. If not found, run:
cd backend
node scripts/initializeRechargeMenu.js

# 3. Restart frontend
cd ../frontend
npm start
```

### Recharge Form Not Working

**Check**:
```bash
# 1. Browser console (F12) for errors
# 2. Network tab for failed API calls
# 3. Backend logs for errors

# 4. Test backend directly:
curl -X POST http://localhost:5000/api/a1topup/recharge \
  -H "Content-Type: application/json" \
  -d '{
    "number": "9876543210",
    "amount": 100,
    "operatorcode": "RC",
    "circlecode": "0"
  }'

# Should return transaction details or error message
```

### Access Restricted When Should Have Access

**Check**:
```bash
# 1. Database user permissions
mongo
use mbmitra
db.users.findOne({ userId: "MBTAR00001" }).permissions

# Should include:
"rechargeModule",
"recharge.view",
"recharge.mobilePrepaid",
...

# 2. If missing, admin re-grant:
curl -X POST http://localhost:5000/api/admin/grant-service/recharge \
  -H "Content-Type: application/json" \
  -d '{ "retailerId": "MBTAR00001" }'

# 3. Retailer refresh page
```

### Wallet Balance Shows 0

**Check**:
```bash
# 1. Database has wallet entry
mongo
use mbmitra
db.wallets.findOne({ userId: "MBTAR00001" })

# 2. Check wallet permissions
db.users.findOne({ userId: "MBTAR00001" }).permissions

# Should include:
"walletModule",
"wallet.balance",
"wallet.history"

# 3. If missing, admin grant wallet permissions
```

---

## 📊 Expected Behavior Summary

| Action | Expected Result |
|--------|-----------------|
| Admin grants recharge | Retailer sees menu next refresh |
| Retailer clicks recharge | Page loads at `/recharge` |
| Valid form submission | Success, wallet debits, history updates |
| Invalid amount (< ₹10) | Error notification, no change |
| Insufficient balance | Error notification, no change |
| Check history tab | Shows all transactions |
| Admin revokes recharge | Menu disappears, access denied |
| Access without permission | "Access Restricted" notice |

---

## ✅ Sign-Off Checklist

After completing all tests:

- [ ] Admin can grant recharge to retailers
- [ ] Retailer sees recharge menu after grant
- [ ] Recharge form works with valid data
- [ ] Form validates inputs correctly
- [ ] History tab shows transactions
- [ ] Wallet balance updates after recharge
- [ ] Access control works (restricted without permission)
- [ ] Browser console has no errors
- [ ] All 7 categories accessible (tabs work)
- [ ] Circle code dropdown works (for mobile prepaid)

---

## 📈 Next Steps After Testing

1. **Sandbox Testing Complete** ✓
2. **LiveAPI Setup** (Optional)
   - Get A1Topup live API token
   - Set A1TOPUP_MODE=live in .env
   - Set A1TOPUP_API_TOKEN in .env
3. **Production Deployment**
   - Deploy backend & frontend
   - Run initialization script
   - Test with real users
4. **Monitoring**
   - Track transaction success rate
   - Monitor failed recharges
   - Log all recharge activities

---

**Testing Start Time**: [START TIME]  
**Testing End Time**: [END TIME]  
**Tester Name**: [YOUR NAME]  
**Result**: ✅ PASS / ❌ FAIL  

---

**Need Help?** Check RECHARGE_MENU_COMPLETE.md or contact development team.

