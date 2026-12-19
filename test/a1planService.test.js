const assert = require('node:assert/strict');
const { mock, test } = require('node:test');
const axios = require('axios');
const { fetchMobilePlans, fetchOperatorCircle } = require('../services/a1planService');

const environmentKeys = [
    'A1PLAN_MODE',
    'A1PLAN_API_USERNAME',
    'A1PLAN_API_PASSWORD',
    'A1PLAN_SANDBOX_USERNAME',
    'A1PLAN_SANDBOX_PASSWORD',
    'A1PLAN_SANDBOX_BASE_URL',
    'A1TOPUP_MODE'
];

test('fetches and briefly caches sandbox plans using provider circle mapping', async () => {
    const previousEnvironment = Object.fromEntries(
        environmentKeys.map((key) => [key, process.env[key]])
    );
    process.env.A1PLAN_MODE = 'sandbox';
    process.env.A1PLAN_API_USERNAME = 'sandbox';
    process.env.A1PLAN_API_PASSWORD = 'sandbox123';
    process.env.A1PLAN_SANDBOX_BASE_URL = 'https://a1planapi.com/sandbox_api';
    process.env.A1TOPUP_MODE = 'live';

    const getMock = mock.method(axios, 'get', async (url, options) => {
        assert.equal(url, 'https://a1planapi.com/sandbox_api/planFetch');
        assert.deepEqual(options.params, {
            username: 'sandbox',
            pwd: 'sandbox123',
            operatorcode: 'RC',
            circle: '10'
        });
        return {
            data: {
                ERROR: '0',
                STATUS: '0',
                Operator: 'Reliance Jio',
                Circle: 'Delhi',
                RDATA: {
                    'Recommended Packs': [
                        { rs: 239, validity: '28 days', desc: '1.5 GB/day' }
                    ]
                }
            }
        };
    });

    try {
        const firstResult = await fetchMobilePlans('RC', '5');
        const cachedResult = await fetchMobilePlans('RC', '5');

        assert.equal(firstResult.isSandbox, true);
        assert.equal(firstResult.canSelect, false);
        assert.equal(firstResult.groups['Recommended Packs'][0].rs, 239);
        assert.deepEqual(cachedResult, firstResult);
        assert.equal(getMock.mock.calls.length, 1);
        await assert.rejects(fetchMobilePlans('RC', '0'), /Plans are not available/);
    } finally {
        getMock.mock.restore();
        environmentKeys.forEach((key) => {
            if (previousEnvironment[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previousEnvironment[key];
            }
        });

    }
});

test('reports the exact missing live plan API credential variables', async () => {
    const previousEnvironment = Object.fromEntries(
        environmentKeys.map((key) => [key, process.env[key]])
    );
    process.env.A1PLAN_MODE = 'live';
    delete process.env.A1PLAN_API_USERNAME;
    delete process.env.A1PLAN_API_PASSWORD;

    try {
        await assert.rejects(
            fetchMobilePlans('RC', '5'),
            /A1PLAN_API_USERNAME, A1PLAN_API_PASSWORD/
        );
    } finally {
        environmentKeys.forEach((key) => {
            if (previousEnvironment[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previousEnvironment[key];
            }
        });
    }
});

test('detects the recharge operator and circle from A1 Plan API response codes', async () => {
    const previousEnvironment = Object.fromEntries(
        environmentKeys.map((key) => [key, process.env[key]])
    );
    process.env.A1PLAN_MODE = 'sandbox';
    process.env.A1PLAN_SANDBOX_USERNAME = 'sandbox-user';
    process.env.A1PLAN_SANDBOX_PASSWORD = 'sandbox-password';
    process.env.A1PLAN_SANDBOX_BASE_URL = 'https://a1planapi.com/sandbox_api';

    const getMock = mock.method(axios, 'get', async (url, options) => {
        assert.equal(url, 'https://a1planapi.com/sandbox_api/operatorCircleFetch');
        assert.deepEqual(options.params, {
            username: 'sandbox-user',
            pwd: 'sandbox-password',
            mobileno: '8125943396'
        });
        return {
            data: {
                ERROR: '0',
                STATUS: '1',
                Mobile: '8125943396',
                Operator: 'AIRTEL',
                OpCode: 'A',
                Circle: 'Andhra Pradesh',
                CircleCode: '49',
                Message: 'Successfully'
            }
        };
    });

    try {
        const result = await fetchOperatorCircle('8125943396');
        assert.equal(result.operatorCode, 'A');
        assert.equal(result.circleCode, '13');
        assert.equal(result.circleName, 'Andhra Pradesh');
    } finally {
        getMock.mock.restore();
        environmentKeys.forEach((key) => {
            if (previousEnvironment[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previousEnvironment[key];
            }
        });
    }
});
