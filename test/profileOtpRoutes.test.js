const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const User = require('../models/User');
const userRoutes = require('../routes/userRoutes');

test('profile OTP is only reported sent after the SMS provider accepts it', async (t) => {
  const originalFetch = global.fetch;
  const originalFindOne = User.findOne;
  const originalSmsEnv = {
    user: process.env.DOVE_SMS_USER,
    key: process.env.DOVE_SMS_KEY,
    senderId: process.env.DOVE_SMS_SENDER_ID,
    nodeEnv: process.env.NODE_ENV,
    devMode: process.env.OTP_DEV_MODE,
  };
  delete process.env.DOVE_SMS_USER;
  delete process.env.DOVE_SMS_KEY;
  delete process.env.DOVE_SMS_SENDER_ID;

  User.findOne = ({ userId }) => ({
    lean: async () => ({ userId, mobile: '7020181674' }),
  });

  let providerResponse = 'Invalid SMS credentials';
  let providerCalls = 0;
  global.fetch = (url, options) => {
    if (String(url).startsWith('https://mobicomm.dove-sms.com/')) {
      providerCalls += 1;
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => providerResponse,
      });
    }
    return originalFetch(url, options);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
  });
  const endpoint = `http://127.0.0.1:${server.address().port}/api/users/profile/send-otp`;

  t.after(() => {
    global.fetch = originalFetch;
    User.findOne = originalFindOne;
    if (originalSmsEnv.user === undefined) delete process.env.DOVE_SMS_USER;
    else process.env.DOVE_SMS_USER = originalSmsEnv.user;
    if (originalSmsEnv.key === undefined) delete process.env.DOVE_SMS_KEY;
    else process.env.DOVE_SMS_KEY = originalSmsEnv.key;
    if (originalSmsEnv.senderId === undefined) delete process.env.DOVE_SMS_SENDER_ID;
    else process.env.DOVE_SMS_SENDER_ID = originalSmsEnv.senderId;
    if (originalSmsEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalSmsEnv.nodeEnv;
    if (originalSmsEnv.devMode === undefined) delete process.env.OTP_DEV_MODE;
    else process.env.OTP_DEV_MODE = originalSmsEnv.devMode;
    server.close();
  });

  const requestOtp = (userId = 'MBTAR001') => originalFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });

  process.env.NODE_ENV = 'development';
  process.env.OTP_DEV_MODE = 'true';
  const developmentResponse = await requestOtp('MBTARLOCAL');
  const developmentData = await developmentResponse.json();
  assert.equal(developmentResponse.status, 200);
  assert.match(developmentData.developmentOtp, /^\d{6}$/);
  assert.match(developmentData.message, /SMS was not sent/);
  assert.equal(providerCalls, 0);

  process.env.NODE_ENV = 'production';
  const unconfiguredResponse = await requestOtp();
  assert.equal(unconfiguredResponse.status, 502);
  assert.match((await unconfiguredResponse.json()).message, /not configured/i);
  assert.equal(providerCalls, 0);

  process.env.DOVE_SMS_USER = 'test-user';
  process.env.DOVE_SMS_KEY = 'test-key';
  process.env.DOVE_SMS_SENDER_ID = 'TESTID';

  const rejectedResponse = await requestOtp();
  assert.equal(rejectedResponse.status, 502);
  assert.equal((await rejectedResponse.json()).success, false);
  assert.equal(providerCalls, 1);

  providerResponse = 'Message submitted successfully';
  const acceptedResponse = await requestOtp();
  assert.equal(acceptedResponse.status, 200);
  assert.equal((await acceptedResponse.json()).success, true);
  assert.equal(providerCalls, 2);

  const cooldownResponse = await requestOtp();
  assert.equal(cooldownResponse.status, 429);
  assert.equal(providerCalls, 2);
});
