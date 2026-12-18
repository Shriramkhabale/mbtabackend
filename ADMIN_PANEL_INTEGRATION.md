# Admin Panel Integration - Recharge Menu Control

**How to Add Recharge Menu Management to Your Admin Panel**

---

## 🎯 Goal

Add a UI section in the admin dashboard where admins can:
1. ✅ Enable/Disable recharge menu for all retailers
2. ✅ Customize menu items
3. ✅ Reorder menu items
4. ✅ Check if menu is active
5. ✅ Reset to default

---

## 📋 Admin Panel UI Section

### Location
Add this section to: **Admin Dashboard → Services Management** or **Admin Dashboard → Feature Control**

### UI Layout
```
┌────────────────────────────────────────────────────────┐
│  RECHARGE SERVICES MANAGEMENT                          │
├────────────────────────────────────────────────────────┤
│                                                        │
│  Status: [ENABLED ✓] / [DISABLED ✗]                  │
│                                                        │
│  [Enable]  [Disable]  [Reset]                        │
│                                                        │
│  Menu Items:                                          │
│  ┌────────────────────────────────────────────────┐  │
│  │ 1. ✓ Recharge Services        [Edit] [Del]   │  │
│  │ 2. ✓ Mobile Recharge          [Edit] [Del]   │  │
│  │ 3. ✓ DTH Recharge             [Edit] [Del]   │  │
│  │ 4. ✓ Postpaid Bills           [Edit] [Del]   │  │
│  │ 5. ✓ Electricity Bills        [Edit] [Del]   │  │
│  │ 6. ✓ Gas Bills                [Edit] [Del]   │  │
│  │ 7. ✓ FASTag                   [Edit] [Del]   │  │
│  │ 8. ✓ Gift Cards               [Edit] [Del]   │  │
│  │ 9. ✓ Recharge History         [Edit] [Del]   │  │
│  └────────────────────────────────────────────────┘  │
│                                                        │
│  [↑ Move Up]  [↓ Move Down]  [Save Order]            │
│                                                        │
└────────────────────────────────────────────────────────┘
```

---

## 🔧 Frontend Implementation (React/Vue)

### React Component Example

```javascript
import React, { useState, useEffect } from 'react';
import axios from 'axios';

export default function RechargeMenuManagement() {
  const [isEnabled, setIsEnabled] = useState(false);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const token = localStorage.getItem('adminToken');

  // Fetch current status
  useEffect(() => {
    fetchStatus();
  }, []);

  const fetchStatus = async () => {
    try {
      const response = await axios.get('/api/recharge-menu/status', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setIsEnabled(response.data.status.isEnabled);
      setMenuItems(response.data.status.menuItems);
      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch menu status:', error);
      setLoading(false);
    }
  };

  // Enable menu
  const handleEnable = async () => {
    try {
      await axios.post('/api/recharge-menu/enable', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setIsEnabled(true);
      alert('Recharge menu enabled for all retailers');
    } catch (error) {
      alert('Failed to enable menu: ' + error.message);
    }
  };

  // Disable menu
  const handleDisable = async () => {
    try {
      await axios.post('/api/recharge-menu/disable', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setIsEnabled(false);
      alert('Recharge menu disabled for all retailers');
    } catch (error) {
      alert('Failed to disable menu: ' + error.message);
    }
  };

  // Reset to default
  const handleReset = async () => {
    if (window.confirm('Reset to default? This will restore all menu items.')) {
      try {
        await axios.post('/api/recharge-menu/reset', {}, {
          headers: { Authorization: `Bearer ${token}` }
        });
        fetchStatus();
        alert('Menu reset to default');
      } catch (error) {
        alert('Failed to reset menu: ' + error.message);
      }
    }
  };

  // Update menu item
  const handleUpdateItem = async (itemId, updatedData) => {
    try {
      await axios.put(`/api/recharge-menu/item/${itemId}`, updatedData, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchStatus();
      alert('Menu item updated');
    } catch (error) {
      alert('Failed to update item: ' + error.message);
    }
  };

  if (loading) return <div>Loading...</div>;

  return (
    <div className="recharge-menu-management">
      <h2>Recharge Services Management</h2>

      {/* Status Section */}
      <div className="status-section">
        <p>
          Status: <strong>{isEnabled ? '✓ ENABLED' : '✗ DISABLED'}</strong>
        </p>
        <div className="button-group">
          <button onClick={handleEnable} disabled={isEnabled} className="btn btn-success">
            Enable
          </button>
          <button onClick={handleDisable} disabled={!isEnabled} className="btn btn-danger">
            Disable
          </button>
          <button onClick={handleReset} className="btn btn-secondary">
            Reset to Default
          </button>
        </div>
      </div>

      {/* Menu Items List */}
      <div className="menu-items-section">
        <h3>Menu Items ({menuItems.length})</h3>
        <table className="menu-table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Label</th>
              <th>URL</th>
              <th>Active</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {menuItems.map((item, index) => (
              <tr key={item._id}>
                <td>{item.order}</td>
                <td>{item.label}</td>
                <td>{item.url}</td>
                <td>{item.isActive ? '✓' : '✗'}</td>
                <td>
                  <button
                    onClick={() =>
                      handleUpdateItem(item._id, {
                        isActive: !item.isActive
                      })
                    }
                    className="btn btn-sm btn-info"
                  >
                    {item.isActive ? 'Disable' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
```

### Vue Component Example

```vue
<template>
  <div class="recharge-menu-management">
    <h2>Recharge Services Management</h2>

    <!-- Status -->
    <div class="status-section">
      <p>
        Status: <strong>{{ isEnabled ? '✓ ENABLED' : '✗ DISABLED' }}</strong>
      </p>
      <div class="button-group">
        <button @click="handleEnable" :disabled="isEnabled" class="btn btn-success">
          Enable
        </button>
        <button @click="handleDisable" :disabled="!isEnabled" class="btn btn-danger">
          Disable
        </button>
        <button @click="handleReset" class="btn btn-secondary">
          Reset to Default
        </button>
      </div>
    </div>

    <!-- Menu Items -->
    <div class="menu-items-section">
      <h3>Menu Items ({{ menuItems.length }})</h3>
      <table class="menu-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Label</th>
            <th>URL</th>
            <th>Active</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in menuItems" :key="item._id">
            <td>{{ item.order }}</td>
            <td>{{ item.label }}</td>
            <td>{{ item.url }}</td>
            <td>{{ item.isActive ? '✓' : '✗' }}</td>
            <td>
              <button
                @click="toggleItem(item._id, !item.isActive)"
                class="btn btn-sm btn-info"
              >
                {{ item.isActive ? 'Disable' : 'Enable' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script>
export default {
  data() {
    return {
      isEnabled: false,
      menuItems: [],
      loading: true
    };
  },

  mounted() {
    this.fetchStatus();
  },

  methods: {
    async fetchStatus() {
      try {
        const response = await this.$axios.get('/api/recharge-menu/status', {
          headers: { Authorization: `Bearer ${this.$store.state.adminToken}` }
        });
        this.isEnabled = response.data.status.isEnabled;
        this.menuItems = response.data.status.menuItems;
      } catch (error) {
        this.$notify.error('Failed to fetch menu status');
      } finally {
        this.loading = false;
      }
    },

    async handleEnable() {
      try {
        await this.$axios.post('/api/recharge-menu/enable', {}, {
          headers: { Authorization: `Bearer ${this.$store.state.adminToken}` }
        });
        this.isEnabled = true;
        this.$notify.success('Recharge menu enabled');
      } catch (error) {
        this.$notify.error('Failed to enable menu');
      }
    },

    async handleDisable() {
      try {
        await this.$axios.post('/api/recharge-menu/disable', {}, {
          headers: { Authorization: `Bearer ${this.$store.state.adminToken}` }
        });
        this.isEnabled = false;
        this.$notify.success('Recharge menu disabled');
      } catch (error) {
        this.$notify.error('Failed to disable menu');
      }
    },

    async handleReset() {
      if (!confirm('Reset to default? This will restore all menu items.')) return;
      try {
        await this.$axios.post('/api/recharge-menu/reset', {}, {
          headers: { Authorization: `Bearer ${this.$store.state.adminToken}` }
        });
        this.fetchStatus();
        this.$notify.success('Menu reset to default');
      } catch (error) {
        this.$notify.error('Failed to reset menu');
      }
    },

    async toggleItem(itemId, newState) {
      try {
        await this.$axios.put(`/api/recharge-menu/item/${itemId}`, {
          isActive: newState
        }, {
          headers: { Authorization: `Bearer ${this.$store.state.adminToken}` }
        });
        this.fetchStatus();
      } catch (error) {
        this.$notify.error('Failed to update item');
      }
    }
  }
};
</script>

<style scoped>
.recharge-menu-management {
  padding: 20px;
}

.status-section {
  margin: 20px 0;
  padding: 15px;
  background: #f5f5f5;
  border-radius: 5px;
}

.button-group {
  margin-top: 10px;
}

.button-group button {
  margin-right: 10px;
  padding: 8px 15px;
}

.menu-table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 20px;
}

.menu-table th,
.menu-table td {
  border: 1px solid #ddd;
  padding: 10px;
  text-align: left;
}

.menu-table th {
  background: #f0f0f0;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}
</style>
```

---

## 🚀 Integration Steps

### Step 1: Add Menu to Admin Routes
Add this to your admin dashboard routes:
```javascript
// In admin dashboard router/navigation
{
  path: '/admin/services',
  name: 'Services Management',
  component: RechargeMenuManagement,
  meta: { requiresAdmin: true }
}
```

### Step 2: Update Admin Navigation
Add link to main admin menu:
```html
<nav class="admin-nav">
  <a href="/admin/dashboard">Dashboard</a>
  <a href="/admin/users">Users</a>
  <a href="/admin/services">Services Management</a> <!-- NEW -->
  <a href="/admin/reports">Reports</a>
</nav>
```

### Step 3: Display Menu Status
Show current status on admin dashboard:
```javascript
// In dashboard component
const response = await axios.get('/api/recharge-menu/status');
if (response.data.status.isEnabled) {
  // Show: "Recharge is ACTIVE for retailers"
} else {
  // Show: "Recharge is DISABLED (enable to show retailers)"
}
```

---

## 📱 Mobile/Responsive Design

```css
@media (max-width: 768px) {
  .menu-table {
    font-size: 12px;
  }
  
  .menu-table th,
  .menu-table td {
    padding: 8px;
  }
  
  .button-group button {
    display: block;
    width: 100%;
    margin: 5px 0;
  }
}
```

---

## 🎯 Admin Actions & Flows

### Flow 1: Enable Recharge for Retailers
```
Admin clicks "Enable"
  ↓
API: POST /api/recharge-menu/enable
  ↓
All menu items → isActive: true
  ↓
Retailers see "Recharge" in dashboard
  ↓
Retailers can access recharge services
```

### Flow 2: Disable Recharge
```
Admin clicks "Disable"
  ↓
API: POST /api/recharge-menu/disable
  ↓
All menu items → isActive: false
  ↓
Retailers NO LONGER see "Recharge"
  ↓
Access denied if retailer tries direct URL
```

### Flow 3: Customize Menu Item
```
Admin clicks "Edit" on item
  ↓
Dialog opens with options:
  - Change label
  - Change order
  - Enable/Disable
  ↓
Admin saves changes
  ↓
API: PUT /api/recharge-menu/item/:id
  ↓
Menu updates immediately
```

---

## 🔐 Security Checklist

- ✅ Verify admin role before allowing access
- ✅ Use Bearer token authentication
- ✅ Check token expiration
- ✅ Log all admin actions
- ✅ Validate all inputs
- ✅ Show confirmation dialogs for destructive actions
- ✅ Handle API errors gracefully

---

## 📊 Data Representation

### Status Object
```javascript
{
  isEnabled: true,
  topTabExists: true,
  menuItemsCount: 9,
  menuItems: [
    {
      _id: "...",
      label: "Recharge Services",
      url: "/recharge",
      isActive: true,
      order: 1
    },
    // ... more items
  ]
}
```

---

## 🎨 Styling Suggestions

```css
/* Status Badge */
.status-badge {
  display: inline-block;
  padding: 5px 10px;
  border-radius: 3px;
  font-weight: bold;
}

.status-badge.enabled {
  background: #d4edda;
  color: #155724;
}

.status-badge.disabled {
  background: #f8d7da;
  color: #721c24;
}

/* Action Buttons */
.btn-success { background: #28a745; }
.btn-danger { background: #dc3545; }
.btn-secondary { background: #6c757d; }
.btn-info { background: #17a2b8; }
```

---

## ✅ Testing the Integration

1. **Enable Menu**: Click enable, verify retailers see recharge
2. **Disable Menu**: Click disable, verify retailers can't see recharge
3. **Reset**: Click reset, verify all items restored
4. **Custom Order**: Change order, verify displayed correctly
5. **Individual Toggle**: Enable/disable single item, verify works

---

## 📞 Support

**Complete Documentation**: `RECHARGE_MENU_ADMIN_GUIDE.md`  
**Quick Start**: `RECHARGE_MENU_SETUP.md`  
**Backend API**: `/api/recharge-menu`  

---

**Version**: 1.0.0  
**Status**: ✅ Ready for Implementation  
