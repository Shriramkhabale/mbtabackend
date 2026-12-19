const axios = require('axios');
const { getOperatorByCode } = require('../config/a1topupOperators');
const { getCircleByRechargeCode } = require('../config/a1topupCircles');

const PLAN_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_PLANS = 100;
const planCache = new Map();

const getA1PlanConfig = () => {
    const mode = String(process.env.A1PLAN_MODE || 'sandbox').trim().toLowerCase();
    if (!['sandbox', 'live'].includes(mode)) {
        throw new Error('A1PLAN_MODE must be either sandbox or live');
    }

    const isSandbox = mode === 'sandbox';
    const username = isSandbox
        ? String(process.env.A1PLAN_SANDBOX_USERNAME || 'sandbox').trim()
        : String(process.env.A1PLAN_API_USERNAME || '').trim();
    const password = isSandbox
        ? String(process.env.A1PLAN_SANDBOX_PASSWORD || 'sandbox123').trim()
        : String(process.env.A1PLAN_API_PASSWORD || '').trim();

    const missingCredentials = [];
    if (!username) {
        missingCredentials.push(isSandbox ? 'A1PLAN_SANDBOX_USERNAME' : 'A1PLAN_API_USERNAME');
    }
    if (!password) {
        missingCredentials.push(isSandbox ? 'A1PLAN_SANDBOX_PASSWORD' : 'A1PLAN_API_PASSWORD');
    }
    if (missingCredentials.length) {
        throw new Error(`Missing required A1 Plan API environment variable(s): ${missingCredentials.join(', ')}`);
    }

    const baseUrl = (
        isSandbox
            ? process.env.A1PLAN_SANDBOX_BASE_URL || 'https://a1planapi.com/sandbox_api'
            : process.env.A1PLAN_LIVE_BASE_URL || 'https://a1planapi.com/planapi'
    ).trim().replace(/\/+$/, '');

    let parsedBaseUrl;
    try {
        parsedBaseUrl = new URL(baseUrl);
    } catch {
        throw new Error('A1 Plan API base URL must be a valid absolute URL');
    }

    const expectedPath = isSandbox ? '/sandbox_api' : '/planapi';
    if (
        parsedBaseUrl.protocol !== 'https:' ||
        parsedBaseUrl.hostname !== 'a1planapi.com' ||
        parsedBaseUrl.port ||
        parsedBaseUrl.pathname.replace(/\/+$/, '') !== expectedPath ||
        parsedBaseUrl.username ||
        parsedBaseUrl.password ||
        parsedBaseUrl.search ||
        parsedBaseUrl.hash
    ) {
        throw new Error('A1 Plan API base URL must match the documented HTTPS endpoint');
    }

    return { mode, username, password, baseUrl, isSandbox };
};

const parseProviderResponse = (data) => {
    if (data && typeof data === 'object') return data;
    if (typeof data === 'string') {
        try {
            return JSON.parse(data);
        } catch {
            throw new Error('A1 Plan API returned an invalid response');
        }
    }
    throw new Error('A1 Plan API returned an invalid response');
};

/**
 * Fetch operator and circle for a mobile number using A1Plan API.
 * API: GET https://a1planapi.com/planapi/operatorCircleFetch
 *      ?username=&pwd=&mobileno=10-digit-number
 *
 * Returns: { operatorCode, operatorName, circleName, circleCode }
 */
const fetchOperatorCircle = async (mobileNumber) => {
    const mobile = String(mobileNumber || '').trim().replace(/\D/g, '');
    if (!/^\d{10}$/.test(mobile)) {
        throw new Error('A valid 10-digit mobile number is required');
    }

    const config = getA1PlanConfig();

    const response = await axios.get(`${config.baseUrl}/operatorCircleFetch`, {
        params: {
            username: config.username,
            pwd:      config.password,
            mobileno: mobile
        },
        timeout: 8000
    });

    const data = parseProviderResponse(response.data);

    // ERROR: "0" means success per A1Plan docs
    if (String(data.ERROR) !== '0' || String(data.STATUS) !== '1') {
        throw new Error(data.Message || data.MESSAGE || 'Could not detect operator for this number');
    }

    const rawOpCode = String(data.OpCode || data.OPCODE || '').trim().toUpperCase();
    const normalizedOperator = String(data.Operator || data.OPERATOR || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    const operatorAliases = {
        AIRTEL: 'A',
        AIRTELPREPAID: 'A',
        JIO: 'RC',
        RELIANCEJIO: 'RC',
        VODAFONEIDEA: 'V',
        VODAFONE: 'V',
        IDEA: 'I',
        VI: 'V',
        BSNLSTV: 'BR',
        BSNLTOPUP: 'BT'
    };
    const operatorCode = getOperatorByCode(rawOpCode)?.category === 'prepaid'
        ? rawOpCode
        : operatorAliases[normalizedOperator];
    if (!operatorCode || getOperatorByCode(operatorCode)?.category !== 'prepaid') {
        throw new Error('A1 Plan API returned an unsupported prepaid operator');
    }

    // Map A1Plan CircleCode → A1Topup recharge circle code
    const { CIRCLES } = require('../config/a1topupCircles');
    const planCircleCode = String(data.CircleCode || data.CIRCLECODE || '').trim();
    const matchedCircle = CIRCLES.find(c => c.planCircleCode === planCircleCode);
    if (!matchedCircle) {
        throw new Error('A1 Plan API returned an unsupported telecom circle');
    }

    return {
        operatorCode,
        operatorName:  String(data.Operator || data.OPERATOR || rawOpCode),
        circleName:    String(data.Circle   || data.CIRCLE   || ''),
        circleCode:    matchedCircle ? matchedCircle.code : '0',
        rawOpCode,
        planCircleCode
    };
};

const fetchMobilePlans = async (operatorCode, rechargeCircleCode) => {
    const normalizedOperatorCode = String(operatorCode || '').trim().toUpperCase();
    const operator = getOperatorByCode(normalizedOperatorCode);
    if (!operator || operator.category !== 'prepaid') {
        throw new Error('Choose a supported prepaid mobile operator');
    }

    const circle = getCircleByRechargeCode(rechargeCircleCode);
    if (!circle || !circle.planCircleCode) {
        throw new Error('Plans are not available for the selected recharge circle');
    }

    const config = getA1PlanConfig();
    const rechargeMode = String(process.env.A1TOPUP_MODE || 'sandbox').trim().toLowerCase();
    const cacheKey = `${config.mode}:${rechargeMode}:${normalizedOperatorCode}:${circle.planCircleCode}`;
    const cached = planCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.result;
    }

    const response = await axios.get(`${config.baseUrl}/planFetch`, {
        params: {
            username: config.username,
            pwd: config.password,
            operatorcode: normalizedOperatorCode,
            circle: circle.planCircleCode
        },
        timeout: 10000
    });
    const providerResponse = parseProviderResponse(response.data);

    if (String(providerResponse.ERROR) !== '0') {
        throw new Error(providerResponse.Message || 'A1 Plan API could not retrieve plans');
    }
    if (!providerResponse.RDATA || typeof providerResponse.RDATA !== 'object') {
        throw new Error('A1 Plan API returned no plan groups');
    }

    const result = {
        operator: providerResponse.Operator || operator.name,
        circle: providerResponse.Circle || circle.name,
        groups: providerResponse.RDATA,
        isSandbox: config.isSandbox,
        canSelect: !config.isSandbox || rechargeMode === 'sandbox'
    };

    planCache.set(cacheKey, { result, expiresAt: Date.now() + PLAN_CACHE_TTL_MS });
    if (planCache.size > MAX_CACHED_PLANS) {
        planCache.delete(planCache.keys().next().value);
    }

    return result;
};

module.exports = { getA1PlanConfig, fetchMobilePlans, fetchOperatorCircle };
