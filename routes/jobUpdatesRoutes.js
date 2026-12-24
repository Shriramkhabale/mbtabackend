const express = require('express');
const verifyRetailer = require('../middleware/verifyRetailer');
const { fetchJobs, fetchJob } = require('../services/sarkariMapService');

const router = express.Router();
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const readTextFilter = (value, name) => {
    if (value === undefined) return undefined;
    const text = String(value).trim();
    if (!text || text.length > 100) {
        const error = new Error(`${name} must be between 1 and 100 characters.`);
        error.status = 400;
        throw error;
    }
    return text;
};

const readDateFilter = (value, name) => {
    if (value === undefined) return undefined;
    const text = String(value);
    const parsedDate = new Date(`${text}T00:00:00Z`);
    if (!DATE_PATTERN.test(text) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== text) {
        const error = new Error(`${name} must be a valid YYYY-MM-DD date.`);
        error.status = 400;
        throw error;
    }
    return text;
};

const readPositiveInteger = (value, name, fallback, maximum) => {
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > maximum) {
        const error = new Error(`${name} must be an integer from 1 to ${maximum}.`);
        error.status = 400;
        throw error;
    }
    return number;
};

const requireJobUpdatesPermission = (req, res, next) => {
    const permissions = req.retailer && req.retailer.permissions;
    if (!Array.isArray(permissions) || permissions.length === 0) return next();
    if (permissions.includes('none') ||
        (!permissions.includes('jobUpdatesModule') && !permissions.includes('jobUpdates.view'))) {
        return res.status(403).json({ success: false, message: 'You do not have permission to access Job Updates.' });
    }
    next();
};

const sendProviderError = (res, error) => {
    const status = Number.isInteger(error.status) ? error.status : 502;
    const response = {
        success: false,
        message: error.providerMessage || error.message || 'Unable to load job updates.'
    };
    if (Number.isFinite(error.creditsNeeded)) response.creditsNeeded = error.creditsNeeded;
    res.status(status).json(response);
};

router.get('/jobs', verifyRetailer, requireJobUpdatesPermission, async (req, res) => {
    try {
        const params = {
            page: readPositiveInteger(req.query.page, 'page', 1, 10000),
            limit: readPositiveInteger(req.query.limit, 'limit', 10, 20),
            open: req.query.open === '0' ? undefined : '1'
        };
        const state = readTextFilter(req.query.state, 'state');
        const category = readTextFilter(req.query.category, 'category');
        const dateFrom = readDateFilter(req.query.dateFrom, 'dateFrom');
        const dateTo = readDateFilter(req.query.dateTo, 'dateTo');

        if (state) params.state = state;
        if (category) params.category = category;
        if (dateFrom) params.dateFrom = dateFrom;
        if (dateTo) params.dateTo = dateTo;
        if (req.query.open === '0') delete params.open;

        res.json(await fetchJobs(params));
    } catch (error) {
        if (error.status === 400 && error.message !== 'SarkariMap API request failed.') {
            return res.status(400).json({ success: false, message: error.message });
        }
        sendProviderError(res, error);
    }
});

router.get('/jobs/:slug', verifyRetailer, requireJobUpdatesPermission, async (req, res) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(req.params.slug)) {
        return res.status(400).json({ success: false, message: 'A valid job slug is required.' });
    }
    try {
        res.json(await fetchJob(req.params.slug));
    } catch (error) {
        sendProviderError(res, error);
    }
});

module.exports = router;
