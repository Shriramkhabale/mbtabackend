const test = require('node:test');
const assert = require('node:assert/strict');
const { getA1TopupConfig } = require('../services/a1topupService');

const configKeys = [
    'A1TOPUP_MODE',
    'A1TOPUP_API_TOKEN',
    'A1TOPUP_LIVE_BASE_URL',
    'A1TOPUP_SANDBOX_BASE_URL'
];

test('selects the configured live base URL and rejects non-provider hosts', () => {
    const previousValues = Object.fromEntries(
        configKeys.map((key) => [key, process.env[key]])
    );

    try {
        process.env.A1TOPUP_MODE = 'live';
        process.env.A1TOPUP_API_TOKEN = 'test-token';
        process.env.A1TOPUP_LIVE_BASE_URL = 'https://business.a1topup.com/recharge';
        process.env.A1TOPUP_SANDBOX_BASE_URL = 'https://business.a1topup.com/sandbox';

        const config = getA1TopupConfig();
        assert.equal(config.mode, 'live');
        assert.equal(config.baseUrl, 'https://business.a1topup.com/recharge');
        assert.equal(config.isLive, true);

        process.env.A1TOPUP_LIVE_BASE_URL = 'https://example.com/recharge';
        assert.throws(
            () => getA1TopupConfig(),
            /A1Topup base URL must match the documented HTTPS provider endpoint/
        );

        process.env.A1TOPUP_LIVE_BASE_URL = 'https://business.a1topup.com/wrong-path';
        assert.throws(
            () => getA1TopupConfig(),
            /A1Topup base URL must match the documented HTTPS provider endpoint/
        );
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
