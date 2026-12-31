const test = require('node:test');
const assert = require('node:assert/strict');
const OfflineWorkApplication = require('./OfflineWorkApplication');

test('offline applications can be submitted without a mobile number', async () => {
  const application = new OfflineWorkApplication({
    userId: 'retailer-1',
    applicationType: 'Custom offline service',
    applicantName: 'Test Applicant',
    ackNumber: 'OFW2026123100001'
  });

  assert.equal(application.mobileNumber, '');
  assert.equal(await application.validate(), undefined);
});

test('offline applications retain a mobile number when one is provided', async () => {
  const application = new OfflineWorkApplication({
    userId: 'retailer-1',
    applicationType: 'Custom offline service',
    applicantName: 'Test Applicant',
    mobileNumber: '9876543210',
    ackNumber: 'OFW2026123100002'
  });

  assert.equal(await application.validate(), undefined);
  assert.equal(application.mobileNumber, '9876543210');
});
