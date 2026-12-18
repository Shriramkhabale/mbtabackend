/**
 * Initialize Recharge Menu in SidebarMenu Collection
 * 
 * This script ensures the "Recharge" sidebar menu item exists in the database.
 * Run once during deployment or when the menu is missing.
 * 
 * Usage: node scripts/initializeRechargeMenu.js
 */

require('dotenv').config();
const mongoose = require('mongoose');

// Connect to MongoDB
const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✓ Connected to MongoDB');
  } catch (error) {
    console.error('✗ MongoDB connection failed:', error.message);
    process.exit(1);
  }
};

// Define SidebarMenu schema inline (same as model)
const sidebarMenuSchema = new mongoose.Schema({
  label: { type: String, default: '' },
  url: { type: String, default: '' },
  isActive: { type: Boolean, default: false },
  dynamicActive: { type: Boolean, default: true },
  order: { type: Number, default: 0 }
});

const SidebarMenu = mongoose.model('SidebarMenu', sidebarMenuSchema);

// Initialize Recharge Menu
const initializeRechargeMenu = async () => {
  try {
    console.log('\n🔄 Checking Recharge menu in database...\n');

    // Check if Recharge menu already exists
    const existing = await SidebarMenu.findOne({ 
      $or: [
        { url: '/recharge' },
        { label: { $regex: /^recharge$/i } }
      ]
    });

    if (existing) {
      console.log('✓ Recharge menu already exists:');
      console.log(`  - Label: ${existing.label}`);
      console.log(`  - URL: ${existing.url}`);
      console.log(`  - Active: ${existing.isActive}`);
      console.log(`  - Order: ${existing.order}`);
      return;
    }

    // Get the highest order number to place recharge after other menus
    const highest = await SidebarMenu.findOne().sort({ order: -1 });
    const nextOrder = (highest?.order || 0) + 1;

    // Create Recharge menu item
    const rechargeMenu = new SidebarMenu({
      label: 'Recharge',
      url: '/recharge',
      isActive: true,
      dynamicActive: true,
      order: nextOrder
    });

    await rechargeMenu.save();

    console.log('✓ Recharge menu created successfully:');
    console.log(`  - Label: ${rechargeMenu.label}`);
    console.log(`  - URL: ${rechargeMenu.url}`);
    console.log(`  - Active: ${rechargeMenu.isActive}`);
    console.log(`  - Order: ${rechargeMenu.order}`);
    console.log(`  - ID: ${rechargeMenu._id}`);

    // Show all menu items
    console.log('\n📋 All Sidebar Menu Items:\n');
    const allMenus = await SidebarMenu.find().sort({ order: 1 });
    allMenus.forEach((menu, idx) => {
      console.log(`  ${idx + 1}. ${menu.label} → ${menu.url} (Order: ${menu.order}, Active: ${menu.isActive})`);
    });

  } catch (error) {
    console.error('✗ Error:', error.message);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('\n✓ Disconnected from MongoDB\n');
  }
};

// Run the script
(async () => {
  await connectDB();
  await initializeRechargeMenu();
})();
