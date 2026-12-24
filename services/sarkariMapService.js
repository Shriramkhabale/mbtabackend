const axios = require('axios');

const SARKARIMAP_API_URL = 'https://sarkarimap.org/api/v1';
const CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const responseCache = new Map();

const getApiKey = () => {
    const apiKey = String(process.env.SarkariMap_API || '').trim();
    if (!apiKey) {
        const error = new Error('SarkariMap API key is not configured. Set SarkariMap_API in backend/.env.');
        error.status = 503;
        throw error;
    }
    return apiKey;
};

const getCacheKey = (path, params) => {
    const sortedParams = Object.entries(params || {}).sort(([left], [right]) => left.localeCompare(right));
    return `${path}?${JSON.stringify(sortedParams)}`;
};

const requestSarkariMap = async (path, params = {}) => {
    const cacheKey = getCacheKey(path, params);
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
    }
    if (cached) responseCache.delete(cacheKey);

    const apiKey = getApiKey();
    try {
        const response = await axios.get(`${SARKARIMAP_API_URL}${path}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            params,
            timeout: 10000
        });

        if (responseCache.size >= MAX_CACHE_ENTRIES) {
            responseCache.delete(responseCache.keys().next().value);
        }
        responseCache.set(cacheKey, { data: response.data, expiresAt: Date.now() + CACHE_TTL_MS });
        return response.data;
    } catch (error) {
        const providerError = new Error('SarkariMap API request failed.');
        providerError.status = error.response ? error.response.status : 502;
        providerError.creditsNeeded = error.response && error.response.data
            ? error.response.data.creditsNeeded
            : undefined;
        const providerMessage = error.response && error.response.data
            ? error.response.data.message
            : undefined;
        providerError.providerMessage = typeof providerMessage === 'string'
            ? providerMessage.slice(0, 500)
            : undefined;
        throw providerError;
    }
};

const fetchJobs = (params) => requestSarkariMap('/jobs', params);
const fetchJob = (slug) => requestSarkariMap(`/jobs/${encodeURIComponent(slug)}`);

module.exports = { fetchJobs, fetchJob };
