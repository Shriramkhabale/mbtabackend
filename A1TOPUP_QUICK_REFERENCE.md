# A1Topup Integration - Quick Reference Card

## 🚀 Quick Start

### 1. Environment Setup
```bash
# Add to .env
A1TOPUP_MODE=sandbox
A1TOPUP_API_TOKEN=YOUR_TOKEN
A1TOPUP_SANDBOX_BASE_URL=https://business.a1topup.com/sandbox
A1TOPUP_LIVE_BASE_URL=https://business.a1topup.com/recharge
```

### 2. Start Server
```bash
npm start
```

### 3. Test Recharge
```bash
curl -X POST http://localhost:5000/api/a1topup/recharge \
  -H "Authorization: Bearer TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"number":"9876543210","amount":100,"operatorcode":"RC","circlecode":"0"}'
```

---

## 📊 Database

**New Collection**: `a1topuptransactions`

**Key Fields**:
- `mbOrderId`: Our transaction ID (unique)
- `a1topupTxId`: Provider transaction ID
- `status`: Initiated|Pending|Success|Failed
- `walletDebited`: Wallet transaction flag
- `refundProcessed`: Refund status flag

**Transactions Logged in**: `wallettransactions` (Debit + Credit)

---

## 🔗 10 API Endpoints

### Public
1. **GET** `/api/a1topup/operators` - List operators
2. **GET/POST** `/api/a1topup/callback` - Receive callbacks

### Customer (Auth Required)
3. **POST** `/api/a1topup/recharge` - Submit recharge
4. **GET** `/api/a1topup/status/:orderid` - Check status
5. **GET** `/api/a1topup/history` - Transaction history
6. **POST** `/api/a1topup/complaint` - Raise complaint
7. **POST** `/api/a1topup/dispute/raise` - Raise dispute
8. **GET** `/api/a1topup/dispute/status/:orderid` - Check dispute

### Admin (Auth + Admin Role)
9. **GET** `/api/a1topup/balance` - Provider balance

---

## 👥 Permissions (In User Model)

```
rechargeModule
├─ recharge.view
├─ recharge.mobilePrepaid
├─ recharge.dth
├─ recharge.postpaid
├─ recharge.electricity
├─ recharge.gas
├─ recharge.fastag
├─ recharge.giftcard
├─ recharge.history
├─ recharge.complaint
└─ recharge.dispute
```

---

## 📱 Sample Operators

| Code | Name | Type |
|------|------|------|
| RC | Reliance Jio | Prepaid |
| A | Airtel | Prepaid |
| V | Vodafone | Prepaid |
| I | Idea | Prepaid |
| BR | BSNL | Prepaid |
| DTV | Dish TV | DTH |
| TTV | Tata Sky | DTH |
| MSEDC | Maharashtra Power | Electricity |

**Full list**: `GET /api/a1topup/operators`

---

## 🧪 Sandbox Test Numbers

| Number End | Result | Delay |
|-----------|--------|-------|
| 0-6 | Success | Immediate |
| 7 | Pending → Fail | ~1 min |
| 8 | Pending → Success | ~1 min |
| 9 | Failure | Immediate |

**Example**: `9876543210` = Immediate Success

---

## 💰 Transaction Flow

```
User Recharge Request
    ↓
Check Wallet Balance
    ↓ (Insufficient?) → Reject
    ↓
Debit Wallet
    ↓
Create Transaction (Initiated)
    ↓
Call A1Topup API
    ├─ Success? → Status=Success ✓
    ├─ Pending? → Status=Pending (wait for callback)
    └─ Failure? → Status=Failed + REFUND
        ↓
      Credit Wallet Back
```

---

## 🔄 Callback Processing

```
A1Topup Callback Received
    ↓
Verify Transaction Exists
    ↓
Check Provider Status
    ├─ Success → Update Status (keep wallet debited)
    ├─ Failure → Update Status + REFUND
    └─ Invalid? → Log but return 200 OK
    ↓
Return HTTP 200 (always)
```

---

## 📋 Request/Response Examples

### Submit Recharge
**Request**:
```json
{
  "number": "9876543210",
  "amount": 100,
  "operatorcode": "RC",
  "circlecode": "0"
}
```

**Success Response**:
```json
{
  "success": true,
  "status": "Success",
  "orderid": "MBT1702989456789"
}
```

---

### Check Status
**Request**:
```
GET /api/a1topup/status/MBT1702989456789
```

**Response**:
```json
{
  "success": true,
  "transaction": {
    "orderid": "MBT1702989456789",
    "status": "Success",
    "amount": 100,
    "operator": "Reliance Jio"
  }
}
```

---

## 🔐 Security Checklist

✅ Token in env (never logged)  
✅ Bearer token auth  
✅ Permission-based access  
✅ Idempotent callbacks  
✅ Atomic wallet ops  
✅ Unique order IDs  
✅ Request timeout: 10s  
✅ Audit trail: all logged  

---

## 🛠️ Troubleshooting

| Problem | Solution |
|---------|----------|
| "No token" | Add `A1TOPUP_API_TOKEN` to .env |
| "Insufficient balance" | Top-up wallet via PaySprint |
| "Invalid operator" | Check `/api/a1topup/operators` |
| "Callback delayed" | Wait up to 1 minute in sandbox |
| "Transaction not found" | Verify orderid is correct |

---

## 📈 Monitoring

**Watch These**:
- Failed transaction rate (should be <5%)
- Callback response time (should be <1s)
- Wallet balance consistency
- API error logs

**Alert If**:
- 🔴 >10% failures in 1 hour
- 🔴 Callback not received in 2 minutes
- 🔴 Duplicate refunds
- 🟡 Provider balance <1000 INR

---

## 📚 Documentation Files

| File | Purpose |
|------|---------|
| `A1TOPUP_INTEGRATION.md` | Full API docs + examples |
| `A1TOPUP_TESTING_GUIDE.md` | 14 test cases + verification |
| `A1TOPUP_IMPLEMENTATION_SUMMARY.md` | Architecture + deployment |
| `A1TOPUP_QUICK_REFERENCE.md` | This file (quick lookup) |

---

## 🚢 Production Checklist

- [ ] All 14 tests pass
- [ ] Token updated to production
- [ ] `A1TOPUP_MODE=live`
- [ ] Callback URL set in A1Topup dashboard
- [ ] Monitoring/alerts enabled
- [ ] Team trained
- [ ] Support docs ready
- [ ] Go live!

---

## 📞 Support

**A1Topup**: https://business.a1topup.com/support  
**Docs**: https://business.a1topup.com/developer_api  
**Team**: Check implementation summary for contacts

---

**Last Updated**: December 19, 2024  
**Version**: 1.0.0  
**Status**: ✅ Ready
