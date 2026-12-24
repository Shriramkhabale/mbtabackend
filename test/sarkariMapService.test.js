const assert = require('node:assert/strict');
const { mock, test } = require('node:test');
const axios = require('axios');
const { fetchJobs, fetchJob } = require('../services/sarkariMapService');

const previousApiKey = process.env.SarkariMap_API;

test('fetches and briefly caches jobs using the server-side SarkariMap key', async () => {
    process.env.SarkariMap_API = 'test-sarkarimap-key';
    const getMock = mock.method(axios, 'get', async (url, options) => {
        assert.equal(url, 'https://sarkarimap.org/api/v1/jobs');
        assert.equal(options.headers.Authorization, 'Bearer test-sarkarimap-key');
        assert.deepEqual(options.params, { page: 1, limit: 10, open: '1' });
        return { data: { results: [{ slug: 'test-job' }], count: 1, hasMore: false } };
    });

    try {
        const firstResponse = await fetchJobs({ page: 1, limit: 10, open: '1' });
        const cachedResponse = await fetchJobs({ page: 1, limit: 10, open: '1' });

        assert.deepEqual(firstResponse, { results: [{ slug: 'test-job' }], count: 1, hasMore: false });
        assert.deepEqual(cachedResponse, firstResponse);
        assert.equal(getMock.mock.calls.length, 1);
    } finally {
        getMock.mock.restore();
        if (previousApiKey === undefined) delete process.env.SarkariMap_API;
        else process.env.SarkariMap_API = previousApiKey;
    }
});

test('fetches a single job by slug', async () => {
    process.env.SarkariMap_API = 'test-sarkarimap-key';
    const getMock = mock.method(axios, 'get', async (url) => {
        assert.equal(url, 'https://sarkarimap.org/api/v1/jobs/test-job');
        return { data: { result: { slug: 'test-job' } } };
    });

    try {
        assert.deepEqual(await fetchJob('test-job'), { result: { slug: 'test-job' } });
        assert.equal(getMock.mock.calls.length, 1);
    } finally {
        getMock.mock.restore();
        if (previousApiKey === undefined) delete process.env.SarkariMap_API;
        else process.env.SarkariMap_API = previousApiKey;
    }
});
