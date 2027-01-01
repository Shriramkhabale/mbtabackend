const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { S3Client } = require('@aws-sdk/client-s3');
const User = require('../models/User');
const { createSessionToken } = require('../utils/sessionToken');
const userRoutes = require('../routes/userRoutes');

const validPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  return app;
}

test('PUT /api/users/profile security & validation', async (t) => {
  const originalJwtKey = process.env.JWT_KEY;
  process.env.JWT_KEY = 'test-session-secret';
  process.env.R2_PUBLIC_ENDPOINT = 'https://example.r2.cloudflarestorage.com';
  process.env.R2_PUBLIC_ACCESS_KEY_ID = 'test-key';
  process.env.R2_PUBLIC_SECRET_ACCESS_KEY = 'test-secret';
  process.env.R2_PUBLIC_BUCKET_NAME = 'mbta-public-assets';
  process.env.R2_PUBLIC_BASE_URL = 'https://assets.mbtravels.in';

  const origFindOne = User.findOne;
  const origUpdateOne = User.updateOne;
  const origS3Send = S3Client.prototype.send;

  const s3Calls = [];
  let failDatabaseUpdate = false;
  S3Client.prototype.send = async (cmd) => {
    s3Calls.push({ name: cmd.constructor.name, input: cmd.input });
    return {};
  };
  User.updateOne = async () => {
    if (failDatabaseUpdate) throw new Error('DB failure');
    return { acknowledged: true, modifiedCount: 1 };
  };

  let mockUser = null;
  User.findOne = async (query) => {
    if (mockUser && query.userId === mockUser.userId) return mockUser;
    return null;
  };

  const app = buildApp();
  let server;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}/api/users/profile`;
  const token = createSessionToken({ userId: 'MBTAR001', role: 'retailer' });

  t.after(() => {
    User.findOne = origFindOne;
    User.updateOne = origUpdateOne;
    S3Client.prototype.send = origS3Send;
    if (originalJwtKey === undefined) delete process.env.JWT_KEY;
    else process.env.JWT_KEY = originalJwtKey;
    server.close();
  });

  // 1. Missing auth -> 401
  const r1 = await fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r1.status, 401);

  // 2. Invalid token -> 401
  const r2 = await fetch(base, { method: 'PUT', headers: { Authorization: 'Bearer invalid.token.here' } });
  assert.equal(r2.status, 401);

  // 3. Valid update + body cannot override userId + protected fields ignored
  mockUser = {
    userId: 'MBTAR001',
    panNumber: 'ABCDE1234F',
    walletBalance: 500,
    shopLogo: 'https://res.cloudinary.com/demo/image/upload/old.png',
    retailerProfileImage: 'https://res.cloudinary.com/demo/image/upload/old-profile.png',
    async save() { return this; },
  };
  const fd3 = new FormData();
  fd3.append('userId', 'OTHER_USER');
  fd3.append('panNumber', 'ZZZZZ9999Z');
  fd3.append('walletBalance', '999999');
  fd3.append('shopDisplayName', 'My New Shop');
  fd3.append('pincode', '416416');
  const r3 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd3 });
  assert.equal(r3.status, 200);
  assert.equal(mockUser.shopDisplayName, 'My New Shop');
  assert.equal(mockUser.pincode, '416416');
  assert.equal(mockUser.panNumber, 'ABCDE1234F');
  assert.equal(mockUser.walletBalance, 500);

  // 4. Invalid pincode -> 400
  const fd4 = new FormData();
  fd4.append('pincode', '123');
  const r4 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd4 });
  assert.equal(r4.status, 400);

  // 5. Invalid image content / MIME mismatch -> 400 (no R2 upload)
  const beforeS3 = s3Calls.length;
  const fd5 = new FormData();
  fd5.append('shopLogo', new Blob([Buffer.from('not-an-image')], { type: 'image/png' }), 'fake.png');
  const r5 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd5 });
  assert.equal(r5.status, 400);
  assert.equal(s3Calls.length, beforeS3);

  // 6. Valid PNG upload + legacy Cloudinary logo is never deleted
  const fd6 = new FormData();
  fd6.append('shopLogo', new Blob([validPng], { type: 'image/png' }), 'logo.png');
  fd6.append('retailerProfileImage', new Blob([validPng], { type: 'image/png' }), 'retailer-profile.png');
  const r6 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd6 });
  assert.equal(r6.status, 200);
  const uploadedImages = s3Calls.filter((c) => c.name === 'PutObjectCommand');
  assert.equal(uploadedImages.length, 2);
  assert.notEqual(uploadedImages[0].input.Key, uploadedImages[1].input.Key);
  assert.equal(uploadedImages.some((c) => c.input.Key.startsWith('mbta/shop-logos/')), true);
  assert.equal(uploadedImages.some((c) => c.input.Key.startsWith('mbta/retailer-profile-images/')), true);
  const updatedProfile = await r6.json();
  assert.notEqual(updatedProfile.shopProfile.shopLogo, updatedProfile.retailerProfileImage);
  assert.equal(s3Calls.filter((c) => c.name === 'DeleteObjectCommand').length, 0);

  // 7. Updating the retailer photo alone removes only the previous retailer photo
  const fd7 = new FormData();
  fd7.append('retailerProfileImage', new Blob([validPng], { type: 'image/png' }), 'new-retailer-profile.png');
  const r7 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd7 });
  assert.equal(r7.status, 200);
  const removedProfileAssets = s3Calls.filter((c) => c.name === 'DeleteObjectCommand');
  assert.equal(removedProfileAssets.length, 1);
  assert.equal(removedProfileAssets[0].input.Key.startsWith('mbta/retailer-profile-images/'), true);

  // 8. Failed DB update cleans up newly uploaded R2 object
  failDatabaseUpdate = true;
  const deletesBeforeFailure = s3Calls.filter((c) => c.name === 'DeleteObjectCommand').length;
  const fd8 = new FormData();
  fd8.append('shopLogo', new Blob([validPng], { type: 'image/png' }), 'fail.png');
  const r8 = await fetch(base, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fd8 });
  assert.equal(r8.status, 500);
  assert.equal(s3Calls.filter((c) => c.name === 'DeleteObjectCommand').length, deletesBeforeFailure + 1);
});

