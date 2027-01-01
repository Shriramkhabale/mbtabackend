const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const MarketplaceProduct = require('../models/MarketplaceProduct');
const User = require('../models/User');
const { createSessionToken } = require('../utils/sessionToken');
const marketplaceRoutes = require('./marketplaceRoutes');

test('admin product listing accepts a valid admin session token', async (t) => {
  const previousJwtKey = process.env.JWT_KEY;
  const originalFind = MarketplaceProduct.find;
  const originalUserFindOne = User.findOne;
  process.env.JWT_KEY = 'marketplace-route-test-secret';
  MarketplaceProduct.find = () => ({
    sort: () => ({
      lean: async () => [{ _id: 'product-1' }],
    }),
  });
  User.findOne = () => ({
    select: () => ({
      lean: async () => ({ userId: 'admin', role: 'admin' }),
    }),
  });

  const app = express();
  app.use('/api/marketplace', marketplaceRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  t.after(async () => {
    MarketplaceProduct.find = originalFind;
    User.findOne = originalUserFindOne;
    if (previousJwtKey === undefined) {
      delete process.env.JWT_KEY;
    } else {
      process.env.JWT_KEY = previousJwtKey;
    }
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  const token = createSessionToken({ userId: 'admin', role: 'admin' });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/marketplace/admin/products`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-user-id': 'admin',
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    data: [{ _id: 'product-1' }],
  });

  const retailerToken = createSessionToken({ userId: 'retailer-1', role: 'retailer' });
  const retailerResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/marketplace/admin/products`, {
    headers: {
      Authorization: `Bearer ${retailerToken}`,
      'x-user-id': 'admin',
    },
  });
  assert.equal(retailerResponse.status, 403);
});
