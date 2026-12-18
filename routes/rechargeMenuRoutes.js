/**
 * Recharge Menu Management Routes
 * Admin endpoints to manage recharge menu visibility and configuration
 */

const express = require('express');
const router = express.Router();
const SidebarMenu = require('../models/SidebarMenu');
const TopTab = require('../models/TopTab');
const User = require('../models/User');

// Middleware to verify admin
const verifyAdmin = async (req, res, next) => {
    try {
        const userId = req.user?.userId || req.headers['x-user-id'];
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }
        
        const user = await User.findOne({ userId });
        if (!user || user.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Admin access required' });
        }
        
        req.admin = user;
        next();
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

/**
 * GET /api/recharge-menu
 * Get all recharge menu items (public - for display)
 */
router.get('/', async (req, res) => {
    try {
        const topTab = await TopTab.findOne({ label: 'Recharge' });
        const sidebarItems = await SidebarMenu.find({ 
            $or: [
                { url: /^\/recharge/ },
                { label: { $regex: /recharge/i } }
            ]
        }).sort({ order: 1 });
        
        res.json({
            success: true,
            topTab,
            sidebarItems
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * POST /api/recharge-menu/enable
 * Enable recharge menu for all retailers
 */
router.post('/enable', verifyAdmin, async (req, res) => {
    try {
        // Update TopTab
        const topTab = await TopTab.findOneAndUpdate(
            { label: 'Recharge' },
            { 
                label: 'Recharge',
                url: '/recharge',
                order: 20
            },
            { upsert: true, new: true }
        );
        
        // Update all recharge sidebar items
        const result = await SidebarMenu.updateMany(
            { 
                $or: [
                    { url: /^\/recharge/ },
                    { label: { $regex: /recharge/i } }
                ]
            },
            { isActive: true, dynamicActive: true },
            { upsert: false }
        );
        
        res.json({
            success: true,
            message: 'Recharge menu enabled',
            updated: result.modifiedCount
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * POST /api/recharge-menu/disable
 * Disable recharge menu for all retailers
 */
router.post('/disable', verifyAdmin, async (req, res) => {
    try {
        // Update all recharge sidebar items
        const result = await SidebarMenu.updateMany(
            { 
                $or: [
                    { url: /^\/recharge/ },
                    { label: { $regex: /recharge/i } }
                ]
            },
            { isActive: false },
            { upsert: false }
        );
        
        res.json({
            success: true,
            message: 'Recharge menu disabled',
            updated: result.modifiedCount
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * PUT /api/recharge-menu/item/:id
 * Update specific recharge menu item
 */
router.put('/item/:id', verifyAdmin, async (req, res) => {
    try {
        const { label, url, isActive, order } = req.body;
        
        const updated = await SidebarMenu.findByIdAndUpdate(
            req.params.id,
            {
                ...(label && { label }),
                ...(url && { url }),
                ...(isActive !== undefined && { isActive }),
                ...(order !== undefined && { order })
            },
            { new: true }
        );
        
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Menu item not found' });
        }
        
        res.json({
            success: true,
            message: 'Menu item updated',
            item: updated
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * POST /api/recharge-menu/reorder
 * Reorder recharge menu items
 */
router.post('/reorder', verifyAdmin, async (req, res) => {
    try {
        const { orderedIds } = req.body;
        
        if (!Array.isArray(orderedIds)) {
            return res.status(400).json({ success: false, message: 'orderedIds must be an array' });
        }
        
        for (let i = 0; i < orderedIds.length; i++) {
            await SidebarMenu.findByIdAndUpdate(orderedIds[i], { order: i });
        }
        
        res.json({
            success: true,
            message: 'Menu items reordered'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * GET /api/recharge-menu/status
 * Get recharge menu status
 */
router.get('/status', verifyAdmin, async (req, res) => {
    try {
        const topTab = await TopTab.findOne({ label: 'Recharge' });
        const sidebarItems = await SidebarMenu.find({ 
            $or: [
                { url: /^\/recharge/ },
                { label: { $regex: /recharge/i } }
            ]
        }).sort({ order: 1 });
        
        const isEnabled = sidebarItems.some(item => item.isActive);
        
        res.json({
            success: true,
            status: {
                isEnabled,
                topTabExists: !!topTab,
                menuItemsCount: sidebarItems.length,
                menuItems: sidebarItems.map(item => ({
                    _id: item._id,
                    label: item.label,
                    url: item.url,
                    isActive: item.isActive,
                    order: item.order
                }))
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

/**
 * POST /api/recharge-menu/reset
 * Reset recharge menu to default configuration
 */
router.post('/reset', verifyAdmin, async (req, res) => {
    try {
        // Delete all recharge menu items
        await SidebarMenu.deleteMany({
            $or: [
                { url: /^\/recharge/ },
                { label: { $regex: /recharge/i } }
            ]
        });
        
        // Create default menu structure
        const defaultMenus = [
            { label: 'Recharge Services', url: '/recharge', order: 1, isActive: true },
            { label: 'Mobile Recharge', url: '/recharge/mobile', order: 2, isActive: true },
            { label: 'DTH Recharge', url: '/recharge/dth', order: 3, isActive: true },
            { label: 'Postpaid Bills', url: '/recharge/postpaid', order: 4, isActive: true },
            { label: 'Electricity Bills', url: '/recharge/electricity', order: 5, isActive: true },
            { label: 'Gas Bills', url: '/recharge/gas', order: 6, isActive: true },
            { label: 'FASTag', url: '/recharge/fastag', order: 7, isActive: true },
            { label: 'Gift Cards', url: '/recharge/giftcard', order: 8, isActive: true },
            { label: 'Recharge History', url: '/recharge/history', order: 9, isActive: true },
        ];
        
        for (const menu of defaultMenus) {
            await SidebarMenu.create({
                label: menu.label,
                url: menu.url,
                order: menu.order,
                isActive: menu.isActive,
                dynamicActive: true
            });
        }
        
        // Create TopTab
        await TopTab.findOneAndUpdate(
            { label: 'Recharge' },
            { 
                label: 'Recharge',
                url: '/recharge',
                order: 20
            },
            { upsert: true }
        );
        
        res.json({
            success: true,
            message: 'Recharge menu reset to default configuration',
            itemsCreated: defaultMenus.length
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
