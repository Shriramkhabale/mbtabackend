const test = require('node:test');
const assert = require('node:assert/strict');
const { getA1TopupConfig } = require('../services/a1topupService');

const configKeys = [
    'A1TOPUP_MODE',
    'A1TOPUP_API_TOKEN',
    'A1TOPUP_LIVE_BASE_URL',
    'A1TOPUP_SANDBOX_BASE_URL',
    'A1PLAN_LIVE_BASE_URL',
    'A1PLAN_SANDBOX_BASE_URL'
];

test('keeps recharge endpoints fixed and independent from plan API URLs', () => {
    const previousValues = Object.fromEntries(
        configKeys.map((key) => [key, process.env[key]])
    );

    try {
        process.env.A1TOPUP_MODE = 'live';
        process.env.A1TOPUP_API_TOKEN = 'test-token';
        process.env.A1TOPUP_LIVE_BASE_URL = 'https://a1planapi.com/planapi';
        process.env.A1TOPUP_SANDBOX_BASE_URL = 'https://a1planapi.com/sandbox_api';
        process.env.A1PLAN_LIVE_BASE_URL = 'https://a1planapi.com/planapi';
        process.env.A1PLAN_SANDBOX_BASE_URL = 'https://a1planapi.com/sandbox_api';

        const config = getA1TopupConfig();
        assert.equal(config.mode, 'live');
        assert.equal(config.baseUrl, 'https://business.a1topup.com/recharge');
        assert.equal(config.providerOrigin, 'https://business.a1topup.com');
        assert.equal(config.isLive, true);

        process.env.A1TOPUP_MODE = 'sandbox';
        const sandboxConfig = getA1TopupConfig();
        assert.equal(sandboxConfig.baseUrl, 'https://business.a1topup.com/sandbox');
        assert.equal(sandboxConfig.isSandbox, true);
    } finally {
        configKeys.forEach((key) => {
            if (previousValues[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previousValues[key];
            }
        });
    }
});
