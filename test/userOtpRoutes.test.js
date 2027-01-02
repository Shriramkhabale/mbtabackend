const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const User = require('../models/User');
const userRoutes = require('../routes/userRoutes');

test('login OTP works in explicit development mode but never exposes OTP in production', async (t) => {
  const originalEnv = {
    nodeEnv: process.env.NODE_ENV,
    devMode: process.env.OTP_DEV_MODE,
    smsUser: process.env.DOVE_SMS_USER,
    smsKey: process.env.DOVE_SMS_KEY,
    smsSenderId: process.env.DOVE_SMS_SENDER_ID,
  };
  const originalFindOne = User.findOne;
  const originalFetch = global.fetch;
  let smsRequests = 0;
  let smsUrl = '';
  let providerResponseText = 'Message submitted successfully';
  global.fetch = (...args) => {
    if (String(args[0]).startsWith('https://mobicomm.dove-sms.com/')) {
      smsRequests += 1;
      smsUrl = String(args[0]);
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => providerResponseText,
      });
    }
    return originalFetch(...args);
  };
  User.findOne = async () => ({
    userId: 'MBTAR001',
    mobile: '7020181674',
    role: 'retailer',
    status: 'Pending',
  });
  delete process.env.DOVE_SMS_USER;
  delete process.env.DOVE_SMS_KEY;
  delete process.env.DOVE_SMS_SENDER_ID;

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
  });
  const endpoint = `http://127.0.0.1:${server.address().port}/api/users/send-otp`;

  t.after(() => {
    global.fetch = originalFetch;
    User.findOne = originalFindOne;
    for (const [key, value] of Object.entries({
      NODE_ENV: originalEnv.nodeEnv,
      OTP_DEV_MODE: originalEnv.devMode,
      DOVE_SMS_USER: originalEnv.smsUser,
      DOVE_SMS_KEY: originalEnv.smsKey,
      DOVE_SMS_SENDER_ID: originalEnv.smsSenderId,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    server.close();
  });

  const requestOtp = () => originalFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile: '7020181674' }),
  });

  process.env.NODE_ENV = 'development';
  process.env.OTP_DEV_MODE = 'true';
  const developmentResponse = await requestOtp();
  const developmentData = await developmentResponse.json();
  assert.equal(developmentResponse.status, 200);
  assert.match(developmentData.developmentOtp, /^\d{6}$/);
  assert.match(developmentData.message, /SMS was not sent/);
  assert.equal(smsRequests, 0);

  const verifyResponse = await originalFetch(endpoint.replace(/\/send-otp$/, '/verify-otp'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile: '7020181674', otp: developmentData.developmentOtp }),
  });
  assert.equal(verifyResponse.status, 200);
  assert.equal((await verifyResponse.json()).success, true);

  process.env.NODE_ENV = 'development';
  process.env.OTP_DEV_MODE = 'false';
  process.env.DOVE_SMS_USER = 'test-user';
  process.env.DOVE_SMS_KEY = 'test-key';
  process.env.DOVE_SMS_SENDER_ID = 'TESTID';
  providerResponseText = 'Invalid account test-user key=test-key recipient=+917020181674';
  const rejectedResponse = await requestOtp();
  const rejectedData = await rejectedResponse.json();
  assert.equal(rejectedResponse.status, 502);
  assert.match(rejectedData.diagnostic, /Invalid account/);
  assert.doesNotMatch(rejectedData.diagnostic, /test-user|test-key|7020181674/);
  assert.equal(smsRequests, 1);

  providerResponseText = 'Message submitted successfully';
  process.env.NODE_ENV = 'production';
  process.env.DOVE_SMS_USER = 'Experts';
  process.env.DOVE_SMS_SENDER_ID = 'EXTSKL';
  const liveResponse = await requestOtp();
  const liveData = await liveResponse.json();
  assert.equal(liveResponse.status, 200);
  assert.equal(liveData.success, true);
  assert.equal('developmentOtp' in liveData, false);
  assert.equal(smsRequests, 2);
  const submittedUrl = new URL(smsUrl);
  assert.equal(submittedUrl.pathname, '//submitsms.jsp');
  assert.equal(submittedUrl.searchParams.get('user'), 'Experts');
  assert.equal(submittedUrl.searchParams.get('key'), 'test-key');
  assert.equal(submittedUrl.searchParams.get('mobile'), '+917020181674');
  assert.equal(submittedUrl.searchParams.get('accusage'), '1');
  assert.equal(submittedUrl.searchParams.get('senderid'), 'EXTSKL');
  assert.match(
    submittedUrl.searchParams.get('message'),
    /^Your Verification Code for login is \d{6}\. - Expertskill Technology\.$/
  );

  delete process.env.DOVE_SMS_USER;
  delete process.env.DOVE_SMS_KEY;
  delete process.env.DOVE_SMS_SENDER_ID;
  const productionResponse = await requestOtp();
  const productionData = await productionResponse.json();
  assert.equal(productionResponse.status, 502);
  assert.equal(productionData.success, false);
  assert.equal('developmentOtp' in productionData, false);
  assert.equal(smsRequests, 2);
});
