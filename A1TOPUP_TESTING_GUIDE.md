# A1Topup Integration - Complete Testing Guide

## Pre-Testing Setup

### 1. Update User Permissions
Verify User model now includes recharge permissions:
```javascript
// From User.js - should include:
'rechargeModule',
'recharge.view',
'recharge.mobilePrepaid',
'recharge.dth',
'recharge.postpaid',
'recharge.electricity',
'recharge.gas',
'recharge.fastag',
'recharge.giftcard',
'recharge.history',
'recharge.complaint',
'recharge.dispute',
```

### 2. Database Indexes
The A1TopupTransaction model includes optimized indexes:
- userId, createdAt (high query volume)
- retailerId, createdAt
- status, updatedAt
- mobileNumber
- a1topupTxId

---

## Test Case 1: Successful Recharge (Immediate)

**Scenario**: Number ending 0-6 → Immediate success in sandbox

### Steps:
1. **Submit Recharge**
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "RC",
       "circlecode": "0"
     }'
   ```

2. **Expected Response**:
   ```json
   {
     "success": true,
     "status": "Success",
     "orderid": "MBT1702989456789",
     "transaction": {
       "orderid": "MBT1702989456789",
       "status": "Success",
       "amount": 100,
       "operator": "Reliance Jio",
       "number": "9876543210"
     }
   }
   ```

3. **Verify Database**:
   ```javascript
   // Check A1TopupTransaction
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456789" })
   // Should show:
   // - status: "Success"
   // - walletDebited: true
   // - refundProcessed: false
   // - a1topupTxId: populated
   // - a1topupOpId: populated
   
   // Check WalletTransaction ledger
   db.wallettransactions.find({ referenceNumber: "MBT1702989456789" })
   // Should have one Debit entry
   ```

4. **Verify Wallet**:
   ```bash
   curl -X GET http://localhost:5000/api/users/me \
     -H "Authorization: Bearer YOUR_TOKEN"
   # walletBalance should be reduced by 100
   ```

✅ **Test Pass Criteria**:
- Transaction created in A1TopupTransaction
- Status is "Success"
- Wallet debited
- WalletTransaction ledger shows debit
- No refund processed

---

## Test Case 2: Pending Then Failure (1 Minute Delay)

**Scenario**: Number ending 7 → Pending, then callback with Failure after ~1 minute

### Steps:
1. **Submit Recharge**
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543217",
       "amount": 50,
       "operatorcode": "A",
       "circlecode": "0"
     }'
   ```

2. **Immediate Response (Pending)**:
   ```json
   {
     "success": true,
     "status": "Pending",
     "orderid": "MBT1702989456790"
   }
   ```

3. **Verify Initial State** (within 10 seconds):
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/status/MBT1702989456790 \
     -H "Authorization: Bearer YOUR_TOKEN"
   # Should show status: "Pending"
   ```

4. **Check Database** (within 10 seconds):
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456790" })
   // Should show:
   // - status: "Pending"
   // - walletDebited: true
   // - refundProcessed: false (not yet)
   // - walletBalanceBefore and walletBalanceAfter populated
   
   db.wallettransactions.find({ referenceNumber: "MBT1702989456790" })
   // Should have one Debit entry for 50
   ```

5. **Wait ~1 Minute** for sandbox callback

6. **Simulate Failure Callback** (or wait for auto-callback):
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT1702989456790&status=Failure&opid=NETWORK_ERROR&sandbox=1"
   ```

7. **Response**:
   ```json
   {
     "status": "received",
     "processed": true,
     "reason": "Callback processed"
   }
   ```

8. **Verify After Callback**:
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/status/MBT1702989456790 \
     -H "Authorization: Bearer YOUR_TOKEN"
   # Should show status: "Failed"
   ```

9. **Verify Refund Processed**:
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456790" })
   // Should show:
   // - status: "Failed"
   // - refundProcessed: true
   // - failureReason: "Callback: NETWORK_ERROR"
   
   db.wallettransactions.find({ referenceNumber: /REFUND-MBT1702989456790/ })
   // Should have one Credit entry for 50
   
   db.users.findOne({ userId: "YOUR_USER_ID" })
   // walletBalance should be restored to previous value
   ```

✅ **Test Pass Criteria**:
- Initial status is "Pending"
- Wallet debited immediately
- After callback, status changes to "Failed"
- Refund processed exactly once
- WalletTransaction shows both Debit and Credit entries
- Wallet balance restored to original

---

## Test Case 3: Pending Then Success (1 Minute Delay)

**Scenario**: Number ending 8 → Pending, then callback with Success after ~1 minute

### Steps:
1. **Submit Recharge**
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543218",
       "amount": 150,
       "operatorcode": "V",
       "circlecode": "0"
     }'
   ```

2. **Immediate Response (Pending)**:
   ```json
   {
     "success": true,
     "status": "Pending",
     "orderid": "MBT1702989456791"
   }
   ```

3. **Wait ~1 Minute** for sandbox callback

4. **Simulate Success Callback**:
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT1702989456791&status=Success&opid=BR000E5EF123&sandbox=1"
   ```

5. **Verify After Callback**:
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/status/MBT1702989456791 \
     -H "Authorization: Bearer YOUR_TOKEN"
   # Should show status: "Success"
   ```

6. **Verify Transaction**:
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456791" })
   // Should show:
   // - status: "Success"
   // - refundProcessed: false
   // - a1topupOpId: "BR000E5EF123"
   
   db.wallettransactions.find({ referenceNumber: "MBT1702989456791" })
   // Should have ONLY Debit entry (no refund)
   ```

✅ **Test Pass Criteria**:
- Initial status is "Pending"
- Wallet debited
- After callback, status changes to "Success"
- No refund triggered
- WalletTransaction shows only Debit
- Wallet balance remains reduced

---

## Test Case 4: Immediate Failure

**Scenario**: Number ending 9 → Immediate failure

### Steps:
1. **Submit Recharge**
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543219",
       "amount": 75,
       "operatorcode": "BR",
       "circlecode": "0"
     }'
   ```

2. **Expected Response (Failed)**:
   ```json
   {
     "success": false,
     "status": "Failed",
     "orderid": "MBT1702989456792",
     "message": "Provider returned failure"
   }
   ```

3. **Verify Database**:
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456792" })
   // Should show:
   // - status: "Failed"
   // - refundProcessed: true (immediate refund)
   // - walletDebited: true
   
   db.wallettransactions.find({ 
     $or: [
       { referenceNumber: "MBT1702989456792" },
       { referenceNumber: /REFUND-MBT1702989456792/ }
     ]
   })
   // Should have TWO entries: Debit + Credit
   
   db.users.findOne({ userId: "YOUR_USER_ID" })
   // walletBalance should be unchanged (debit + refund = neutral)
   ```

✅ **Test Pass Criteria**:
- Transaction status is "Failed"
- Wallet debited then refunded
- Both Debit and Credit entries in WalletTransaction
- Wallet balance unchanged
- Failure reason logged

---

## Test Case 5: Duplicate Order Prevention

**Scenario**: Attempting to reuse same orderid should fail

### Steps:
1. **First Submission** (number 9876543210):
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "RC",
       "circlecode": "0"
     }'
   # Returns: MBT1702989456793
   ```

2. **Immediate Retry** (should auto-generate new orderid):
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "RC",
       "circlecode": "0"
     }'
   # Returns: MBT1702989456794 (different from first)
   ```

3. **Verify**:
   ```javascript
   db.a1topuptransactions.find({ mobileNumber: "9876543210" })
   // Should have TWO documents with DIFFERENT mbOrderIds
   ```

✅ **Test Pass Criteria**:
- Each recharge gets unique orderid
- Duplicate prevention works
- Multiple transactions for same number allowed (different orders)

---

## Test Case 6: Insufficient Balance

**Scenario**: User tries recharge with insufficient wallet

### Setup:
```javascript
db.users.updateOne(
  { userId: "YOUR_USER_ID" },
  { $set: { walletBalance: 50 } }
)
```

### Steps:
1. **Submit Recharge** (amount > balance):
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "RC",
       "circlecode": "0"
     }'
   ```

2. **Expected Response (400)**:
   ```json
   {
     "success": false,
     "message": "Insufficient wallet balance"
   }
   ```

3. **Verify**:
   ```javascript
   db.a1topuptransactions.find({ mobileNumber: "9876543210" })
   // Should NOT create transaction with this amount
   ```

✅ **Test Pass Criteria**:
- Request rejected
- Error message clear
- No transaction created
- Wallet unchanged

---

## Test Case 7: Invalid Operator Code

### Steps:
1. **Submit Recharge** (invalid operator):
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "INVALID",
       "circlecode": "0"
     }'
   ```

2. **Expected Response (400)**:
   ```json
   {
     "success": false,
     "message": "Invalid operator code: INVALID"
   }
   ```

✅ **Test Pass Criteria**:
- Request rejected
- Error message clear
- No transaction created

---

## Test Case 8: Transaction History

### Steps:
1. **Get History** (all transactions):
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/history \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```

2. **Response**:
   ```json
   {
     "success": true,
     "count": 5,
     "transactions": [
       {
         "orderid": "MBT1702989456793",
         "status": "Success",
         "amount": 100,
         "operator": "Reliance Jio",
         "number": "9876543210",
         "serviceType": "prepaid",
         "createdAt": "2024-12-19T10:00:00Z"
       }
     ]
   }
   ```

3. **Get Filtered History** (by status):
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/history?status=Success" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```

4. **Get Filtered History** (by date range):
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/history?startDate=2024-12-19&endDate=2024-12-20" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```

✅ **Test Pass Criteria**:
- All history retrieved
- Filtering by status works
- Filtering by date works
- Sorting by createdAt DESC works

---

## Test Case 9: Complaint Workflow

### Steps:
1. **Raise Complaint**:
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/complaint \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "orderid": "MBT1702989456793",
       "message": "Customer did not receive recharge benefit"
     }'
   ```

2. **Response**:
   ```json
   {
     "success": true,
     "message": "Complaint registered"
   }
   ```

3. **Verify Database**:
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456793" })
   // Should show:
   // - complaintRaised: true
   // - complaintMessage: "Customer did not receive recharge benefit"
   // - complaintResponse: populated with provider response
   ```

✅ **Test Pass Criteria**:
- Complaint registered
- Database updated
- Provider response saved

---

## Test Case 10: Dispute Workflow

### Steps:
1. **Raise Dispute**:
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/dispute/raise \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "orderid": "MBT1702989456793",
       "remark": "Recharge benefit not received"
     }'
   ```

2. **Response**:
   ```json
   {
     "success": true,
     "message": "Dispute raised"
   }
   ```

3. **Check Dispute Status**:
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/dispute/status/MBT1702989456793 \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```

4. **Response** (may show 'open', 'refunded', 'not_accepted', 'rejected'):
   ```json
   {
     "success": true,
     "response": {
       "status": "open"
     }
   }
   ```

5. **If Dispute Resolved to 'refunded'**:
   ```javascript
   db.a1topuptransactions.findOne({ mbOrderId: "MBT1702989456793" })
   // Should show:
   // - disputeStatus: "refunded"
   // - refundProcessed: true
   
   db.wallettransactions.find({ referenceNumber: /REFUND-MBT1702989456793/ })
   // Should have Credit entry
   ```

✅ **Test Pass Criteria**:
- Dispute raised
- Status tracked
- If 'refunded', customer wallet credited exactly once

---

## Test Case 11: Permission-Based Access

### Setup:
```javascript
// Remove recharge permission from user
db.users.updateOne(
  { userId: "RESTRICTED_USER" },
  { $pull: { permissions: /recharge/ } }
)
```

### Steps:
1. **Try Recharge** (without permission):
   ```bash
   curl -X POST http://localhost:5000/api/a1topup/recharge \
     -H "Authorization: Bearer RESTRICTED_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "number": "9876543210",
       "amount": 100,
       "operatorcode": "RC",
       "circlecode": "0"
     }'
   ```

2. **Expected Response (403)**:
   ```json
   {
     "success": false,
     "message": "You do not have permission for this recharge type"
   }
   ```

✅ **Test Pass Criteria**:
- Access denied without permission
- Clear error message
- No transaction created

---

## Test Case 12: Provider Balance (Admin Only)

### Steps:
1. **Admin Balance Check**:
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/balance \
     -H "Authorization: Bearer ADMIN_TOKEN"
   ```

2. **Response**:
   ```json
   {
     "success": true,
     "balance": {
       "balance": "10000.00",
       "currency": "INR",
       "isSandbox": true
     }
   }
   ```

3. **Non-Admin Access** (should fail):
   ```bash
   curl -X GET http://localhost:5000/api/a1topup/balance \
     -H "Authorization: Bearer USER_TOKEN"
   ```

4. **Expected Response (403)**:
   ```json
   {
     "success": false,
     "message": "Only administrators can access balance information"
   }
   ```

✅ **Test Pass Criteria**:
- Admin can view balance
- Non-admin cannot access
- Sandbox balance shown as 10000.00

---

## Test Case 13: Callback Idempotency

**Scenario**: Same callback received twice → should process safely

### Steps:
1. **First Callback**:
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT1702989456790&status=Success&opid=BR000E5EF&sandbox=1"
   ```
   Response: `{ "status": "received", "processed": true }`

2. **Duplicate Callback** (immediate retry):
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT1702989456790&status=Success&opid=BR000E5EF&sandbox=1"
   ```
   Response: `{ "status": "received", "processed": true }`

3. **Verify Database**:
   ```javascript
   db.wallettransactions.find({ referenceNumber: /MBT1702989456790/ })
   // Should have ONLY ONE Debit entry
   // Not duplicated by second callback
   ```

✅ **Test Pass Criteria**:
- Both callbacks return 200
- Status updated only once
- No duplicate transactions created
- Safe for retry scenarios

---

## Test Case 14: Callback Error Handling

### Steps:
1. **Missing Parameters**:
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT1702989456790"
   # Missing status and opid
   ```

2. **Response** (still 200 but processed=false):
   ```json
   {
     "status": "received",
     "processed": false,
     "reason": "Invalid callback parameters"
   }
   ```

3. **Non-existent Transaction**:
   ```bash
   curl -X GET "http://localhost:5000/api/a1topup/callback?txid=MBT_FAKE_123&status=Success&opid=BR000E5EF"
   ```

4. **Response**:
   ```json
   {
     "status": "received",
     "processed": false,
     "reason": "Transaction not found"
   }
   ```

✅ **Test Pass Criteria**:
- Always returns HTTP 200
- Errors logged but not exposed
- Safe callback handling

---

## Final Integration Verification

### Checklist:
- [ ] All files created without errors
- [ ] All routes registered in index.js
- [ ] User permissions updated
- [ ] A1TopupTransaction model in MongoDB
- [ ] Sandbox mode active
- [ ] All 14 test cases passing
- [ ] Wallet debit/credit working
- [ ] Callback processing working
- [ ] Duplicate prevention working
- [ ] Refund mechanism working
- [ ] PaySprint integration still working
- [ ] No console errors on startup

### Verification Script:
```bash
# Check server starts
npm start

# In another terminal, test endpoints:
curl http://localhost:5000/ # Should return "API is running..."

# Test operators (public)
curl http://localhost:5000/api/a1topup/operators

# Test auth required (should fail without token)
curl http://localhost:5000/api/a1topup/history
# Should return 401 or auth error

# Test with token
curl -H "Authorization: Bearer YOUR_TOKEN" \
  http://localhost:5000/api/a1topup/history
```

---

## Deployment to Production

**After all tests pass:**

1. Update .env:
   ```
   A1TOPUP_MODE=live
   A1TOPUP_API_TOKEN=YOUR_ACTUAL_TOKEN
   ```

2. Configure A1Topup Dashboard:
   - Set callback URL to: `https://api.mbmitra.in/api/a1topup/callback`
   - Whitelist your server IP

3. Monitor First 24 Hours:
   - Check logs for errors
   - Verify callbacks arrive
   - Monitor wallet transactions
   - Check database performance

---

**Testing Date**: December 19, 2024  
**Version**: 1.0.0  
