const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const User = require('../models/User');
const { createSessionToken } = require('../utils/sessionToken');
const userRoutes = require('../routes/userRoutes');

test('retailer can save a slugged public shop profile without exposing private account data', async (t) => {
  const originalJwtKey = process.env.JWT_KEY;
  process.env.JWT_KEY = 'test-session-secret';
  const originalFindOne = User.findOne;
  let saveCount = 0;
  const mockUser = {
    _id: 'user-document-id',
    userId: 'MBTAR001',
    retailerId: 'MBTAR001',
    profilePassword: 'profile-pass',
    name: 'Private Account Name',
    shopDisplayName: 'Bright Star Travels',
    businessCategory: 'Travel',
    businessDescription: '',
    shopLogo: 'https://assets.example/shop.png',
    retailerProfileImage: 'https://assets.example/private-profile-photo.png',
    shopAddress: 'Main Road',
    shopPhone: '9876543210',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    socialLinks: {},
    publicProfileFields: [],
    walletBalance: 98765,
    panNumber: 'ABCDE1234F',
    isModified(path) {
      return path === 'publicProfileSlug';
    },
    async save() {
      saveCount += 1;
      return this;
    },
  };

  User.findOne = (query) => {
    if (query.publicProfileSlug) {
      return { select: async () => (query.publicProfileSlug === mockUser.publicProfileSlug ? mockUser : null) };
    }
    return Promise.resolve(query.userId === mockUser.userId ? mockUser : null);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  let server;
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/users`;
  const token = createSessionToken({ userId: mockUser.userId, role: 'retailer' });

  t.after(() => {
    User.findOne = originalFindOne;
    if (originalJwtKey === undefined) delete process.env.JWT_KEY;
    else process.env.JWT_KEY = originalJwtKey;
    server.close();
  });

  const profileResponse = await fetch(`${baseUrl}/profile/verify-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: mockUser.userId, password: 'profile-pass' }),
  });
  const profileData = await profileResponse.json();
  assert.equal(profileResponse.status, 200);
  assert.equal(profileData.profile.shopProfile.publicProfileSlug, 'bright-star-travels-mbtar001');
  assert.equal(profileData.profile.retailerDetails.profileImage, mockUser.retailerProfileImage);
  assert.equal(saveCount, 1);

  const saveResponse = await fetch(`${baseUrl}/profile/sharing`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      businessDescription: 'Travel booking and document services.',
      whatsapp: '9876543210',
      facebook: 'https://facebook.com/brightstar',
      instagram: 'https://instagram.com/brightstar',
      publicProfileFields: [
        { name: 'Opening Hours', value: '9 AM - 6 PM' },
        { name: 'Languages', value: 'Marathi, Hindi' },
      ],
    }),
  });
  const saveData = await saveResponse.json();
  assert.equal(saveResponse.status, 200);
  assert.equal(saveData.sharing.publicProfileSlug, 'bright-star-travels-mbtar001');
  assert.equal(saveData.sharing.publicProfileFields.length, 2);
  assert.equal(mockUser.socialLinks.whatsapp, 'https://wa.me/919876543210');
  assert.equal(saveCount, 2);

  const publicResponse = await fetch(`${baseUrl}/public-profile/slug/${mockUser.publicProfileSlug}`);
  const publicData = await publicResponse.json();
  assert.equal(publicResponse.status, 200);
  assert.equal(publicData.publicProfile.shopDisplayName, 'Bright Star Travels');
  assert.equal(publicData.publicProfile.shopAddress, 'Main Road');
  assert.equal(publicData.publicProfile.shopPhone, '9876543210');
  assert.deepEqual(publicData.publicProfile.publicProfileFields, [
    { name: 'Opening Hours', value: '9 AM - 6 PM' },
    { name: 'Languages', value: 'Marathi, Hindi' },
  ]);
  assert.equal('walletBalance' in publicData.publicProfile, false);
  assert.equal('panNumber' in publicData.publicProfile, false);
  assert.equal('name' in publicData.publicProfile, false);
  assert.equal('retailerProfileImage' in publicData.publicProfile, false);

  const invalidResponse = await fetch(`${baseUrl}/profile/sharing`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      publicProfileFields: [{ name: 'Phone', value: '' }],
    }),
  });
  assert.equal(invalidResponse.status, 400);
});
