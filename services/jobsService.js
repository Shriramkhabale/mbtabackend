const axios = require('axios');
const https = require('https');
const { XMLParser } = require('fast-xml-parser');
const Job = require('../models/Job');
const JobBookmark = require('../models/JobBookmark');
const JobAuditLog = require('../models/JobAuditLog');
const JobSource = require('../models/JobSource');
const JobIngestionRunLog = require('../models/JobIngestionRunLog');
const JobSettings = require('../models/JobSettings');
const JobNotificationDispatch = require('../models/JobNotificationDispatch');
const User = require('../models/User');
const { createNotification } = require('../socket/notificationService');
const { parseFreeJobAlertDetails } = require('../utils/freeJobAlertDetails');
const {
    getIndiaDate,
    isValidDateOnly,
    getDedupeHash,
    createPinnedLookup,
    validateExternalHttpsUrl,
    isPrivateIp,
    stripMarkup
} = require('../utils/jobsHelpers');

const parser = new XMLParser({ ignoreAttributes: false, trimValues: true, processEntities: false });
const JOB_FIELDS = [
    'title', 'summary', 'department', 'category', 'state', 'vacancies', 'qualification',
    'ageLimit', 'fee', 'applicationStartDate', 'lastDate', 'examDate',
    'officialNotificationUrl', 'applicationUrl', 'sourceName', 'sourceUrl', 'sourcePublishedAt'
];
const FREE_JOB_ALERT_DETAILS_VERSION = 2;
const FREE_JOB_ALERT_PUBLISHER = 'system:freejobalert';
const FREE_JOB_ALERT_PUBLICATION_REASON =
    'Automatically published from an authorized FreeJobAlert feed; confirm details through the official notification.';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const validateWebUrl = (value, { required = false } = {}) => {
    const text = String(value || '').trim();
    if (!text && !required) return '';
    let url;
    try {
        url = new URL(text);
    } catch {
        throw httpError(400, 'A valid public HTTP or HTTPS URL is required.');
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        hostname === 'localhost' || hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') || require('net').isIP(hostname) && isPrivateIp(hostname)) {
        throw httpError(400, 'Only public HTTP or HTTPS URLs without embedded credentials are permitted.');
    }
    return url.href;
};

const validateDateFields = (payload) => {
    ['applicationStartDate', 'lastDate', 'examDate'].forEach((field) => {
        if (payload[field] && !isValidDateOnly(payload[field])) {
            throw httpError(400, `${field} must be a valid YYYY-MM-DD date.`);
        }
    });
    if (payload.applicationStartDate && payload.lastDate &&
        payload.applicationStartDate > payload.lastDate) {
        throw httpError(400, 'The last date cannot be earlier than the application start date.');
    }
};

const cleanJobInput = (body, { partial = false } = {}) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'A job object is required.');
    }
    const input = {};
    for (const field of JOB_FIELDS) {
        if (body[field] !== undefined) {
            if (typeof body[field] !== 'string') throw httpError(400, `${field} must be text.`);
            input[field] = body[field].trim();
        }
    }
    if (!partial && !input.title) throw httpError(400, 'A job title is required.');
    if (input.category && !Job.CATEGORIES.includes(input.category)) {
        throw httpError(400, 'Select a valid Jobs category.');
    }
    if (input.officialNotificationUrl !== undefined) {
        input.officialNotificationUrl = validateWebUrl(input.officialNotificationUrl);
    }
    if (input.applicationUrl !== undefined) {
        input.applicationUrl = validateWebUrl(input.applicationUrl);
    }
    if (input.sourceUrl !== undefined) input.sourceUrl = validateWebUrl(input.sourceUrl);
    if (input.sourcePublishedAt !== undefined) {
        if (input.sourcePublishedAt && !isValidDateOnly(input.sourcePublishedAt)) {
            throw httpError(400, 'Source publication date must be a valid YYYY-MM-DD date.');
        }
        input.sourcePublishedAt = input.sourcePublishedAt
            ? new Date(`${input.sourcePublishedAt}T00:00:00.000Z`)
            : null;
    }
    validateDateFields(input);
    if (input.title !== undefined && !input.title) throw httpError(400, 'A job title is required.');
    return input;
};

const createAudit = (jobId, actorId, action, reason = '', changes = {}) =>
    JobAuditLog.create({ jobId, actorId, action, reason, changes });

const getSettings = () => JobSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
);

const dispatchJobNotification = async (io, job, user, eventType, dateKey = '') => {
    const dispatchKey = `${job._id}:${user.userId}:${eventType}:${dateKey}`;
    let dispatch = await JobNotificationDispatch.findOne({ dispatchKey });
    if (!dispatch) {
        try {
            dispatch = await JobNotificationDispatch.create({
            dispatchKey,
            jobId: job._id,
            recipientUserId: user.userId,
                eventType,
                status: 'pending'
            });
        } catch (error) {
            if (error.code !== 11000) throw error;
            dispatch = await JobNotificationDispatch.findOne({ dispatchKey });
        }
    }
    if (!dispatch || !['pending', 'failed'].includes(dispatch.status)) return false;
    const claim = await JobNotificationDispatch.updateOne(
        { _id: dispatch._id, status: dispatch.status },
        { $set: { status: 'sending', lastError: '' } }
    );
    if (claim.modifiedCount !== 1) return false;

    try {
        const categoryLabel = job.category || 'Government job update';
        const title = eventType === 'jobs.last_date'
            ? 'Job application deadline reminder'
            : `${categoryLabel} update`;
        const message = eventType === 'jobs.last_date'
            ? `${job.title} is nearing its last date (${job.lastDate}).`
            : `A verified ${categoryLabel.toLowerCase()} has been published: ${job.title}.`;
        await createNotification(io, {
            recipientUserId: user.userId,
            type: eventType,
            title,
            message,
            data: { jobId: String(job._id), route: '/job-updates' }
        });
        await JobNotificationDispatch.updateOne(
            { _id: dispatch._id, status: 'sending' },
            { $set: { status: 'sent', sentAt: new Date() } }
        );
        return true;
    } catch (error) {
        await JobNotificationDispatch.updateOne(
            { _id: dispatch._id, status: 'sending' },
            { $set: { status: 'failed', lastError: String(error.message || error).slice(0, 500) } }
        );
        throw error;
    }
};

const notificationEventForJob = (job) => {
    if (job.category === 'Admit Cards') return 'jobs.admit_card';
    if (job.category === 'Exam Results') return 'jobs.result';
    if (job.category === 'Answer Keys') return 'jobs.answer_key';
    return 'jobs.new';
};

const notifyRetailers = async (io, job, eventType, dateKey = '') => {
    const settings = await getSettings();
    const settingByEvent = {
        'jobs.new': 'newJobs',
        'jobs.admit_card': 'admitCards',
        'jobs.result': 'results',
        'jobs.answer_key': 'answerKeys',
        'jobs.last_date': 'lastDateReminders'
    }[eventType];
    if (!settingByEvent || !settings.notifications[settingByEvent]) return;

    const retailers = await User.find({
        role: 'retailer',
        status: 'Approved',
        $or: [
            { permissions: { $exists: false } },
            { permissions: { $size: 0 } },
            { permissions: 'jobUpdatesModule' },
            { permissions: 'jobUpdates.view' }
        ]
    }).select('userId');
    let sent = 0;
    let failed = 0;
    for (const retailer of retailers) {
        try {
            if (await dispatchJobNotification(io, job, retailer, eventType, dateKey)) sent += 1;
        } catch (error) {
            failed += 1;
            console.error(`[MB Mitra Jobs notification] ${eventType} for ${retailer.userId}:`, error);
        }
    }
    return { sent, failed };
};

const normalizeFeedItems = (parsed) => {
    const rssItems = parsed && parsed.rss && parsed.rss.channel && parsed.rss.channel.item;
    const atomEntries = parsed && parsed.feed && parsed.feed.entry;
    const rawItems = rssItems || atomEntries || [];
    return (Array.isArray(rawItems) ? rawItems : [rawItems]).filter(item => item && typeof item === 'object');
};

const feedText = (value) => {
    if (Array.isArray(value)) return feedText(value[0]);
    if (value && typeof value === 'object') return stripMarkup(value['#text'] || value.href || '');
    return stripMarkup(value);
};

const feedLink = (item) => {
    const value = item.link;
    if (Array.isArray(value)) {
        const alternate = value.find(link => !link['@_rel'] || link['@_rel'] === 'alternate') || value[0];
        return feedText(alternate);
    }
    if (value && typeof value === 'object') return String(value['@_href'] || value.href || value['#text'] || '').trim();
    return String(value || '').trim();
};

const isFreeJobAlertHost = (hostname) => {
    const host = String(hostname || '').toLowerCase();
    return host === 'freejobalert.com' || host.endsWith('.freejobalert.com');
};

const getFeedPublicationFields = (source, publishedAt = new Date()) => {
    if (!source || !source.permissionConfirmed || !source.feedUrl ||
        !isFreeJobAlertHost(new URL(source.feedUrl).hostname)) {
        return null;
    }
    return {
        status: 'published',
        verificationStatus: 'source_published',
        verificationRemarks: FREE_JOB_ALERT_PUBLICATION_REASON,
        publishedBy: FREE_JOB_ALERT_PUBLISHER,
        publishedAt,
        verifiedBy: '',
        verifiedAt: null,
        updatedBy: FREE_JOB_ALERT_PUBLISHER
    };
};

const publishPendingFreeJobAlertJobs = async (source, sourceUrls) => {
    const publicationFields = getFeedPublicationFields(source);
    if (!publicationFields || !sourceUrls.length) return;

    const pendingJobs = await Job.find({
        sourceId: source._id,
        dataCollectionMethod: 'rss',
        status: 'pending_verification',
        sourceUrl: { $in: [...new Set(sourceUrls)] }
    }).select('_id').lean();

    for (const pendingJob of pendingJobs) {
        const publishedJob = await Job.findOneAndUpdate(
            { _id: pendingJob._id, status: 'pending_verification' },
            { $set: publicationFields },
            { new: true }
        );
        if (!publishedJob) continue;
        await createAudit(
            publishedJob._id,
            FREE_JOB_ALERT_PUBLISHER,
            'auto_published',
            FREE_JOB_ALERT_PUBLICATION_REASON,
            { status: 'published', verificationStatus: 'source_published' }
        );
    }
};

const assertPublicHost = async (urlText) => {
    const url = new URL(validateExternalHttpsUrl(urlText));
    const dns = require('dns').promises;
    const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(entry => isPrivateIp(entry.address))) {
        throw new Error('Feed host did not resolve exclusively to public IP addresses.');
    }
    return { href: url.href, address: addresses[0].address, family: addresses[0].family };
};

const fetchFreeJobAlertDetails = async (articleUrl, feed, articleContext = {}) => {
    const article = new URL(validateExternalHttpsUrl(articleUrl));
    const feedUrl = new URL(feed.href);
    if (!isFreeJobAlertHost(article.hostname) || article.hostname !== feedUrl.hostname) {
        throw new Error('FreeJobAlert article links must use the validated feed host.');
    }
    const dns = require('dns');
    const agent = new https.Agent({
        lookup: createPinnedLookup(article.hostname, feed.address, feed.family, dns.lookup)
    });
    try {
        const response = await axios.get(article.href, {
            timeout: 12000,
            maxRedirects: 0,
            maxContentLength: 2 * 1024 * 1024,
            responseType: 'text',
            httpsAgent: agent,
            headers: { Accept: 'text/html, application/xhtml+xml' }
        });
        return parseFreeJobAlertDetails(response.data, article.href, articleContext);
    } finally {
        agent.destroy();
    }
};

const fetchSourceDetails = async (source, sourceUrl, feed, articleContext = {}) => {
    if (!source.articleDetailsPermissionConfirmed ||
        !isFreeJobAlertHost(new URL(source.feedUrl).hostname)) {
        return { status: 'not_checked', fields: {}, error: '' };
    }
    try {
        const fields = await fetchFreeJobAlertDetails(sourceUrl, feed, articleContext);
        return {
            status: Object.keys(fields).length ? 'fetched' : 'partial',
            fields,
            error: Object.keys(fields).length ? '' : 'The article page did not contain additional supported job details.'
        };
    } catch (error) {
        return {
            status: 'failed',
            fields: {},
            error: String(error.message || error).slice(0, 500)
        };
    }
};

const mergeMissingSourceDetails = (job, details) => {
    const fields = {};
    for (const [key, value] of Object.entries(details)) {
        const currentValue = job[key];
        const isMissing = key === 'category'
            ? !currentValue || currentValue === 'Uncategorized'
            : !String(currentValue || '').trim();
        if (isMissing && String(value || '').trim()) fields[key] = value;
    }
    return fields;
};

const enrichExistingJob = async (job, source, feed) => {
    const details = await fetchSourceDetails(source, job.sourceUrl, feed, {
        title: job.title,
        summary: job.summary
    });
    const missingFields = mergeMissingSourceDetails(job, details.fields);
    job.set({
        ...missingFields,
        sourceDetailsStatus: details.status,
        sourceDetailsCheckedAt: details.status === 'failed' ? null : new Date(),
        sourceDetailsVersion: details.status === 'failed'
            ? Number(job.sourceDetailsVersion || 0)
            : FREE_JOB_ALERT_DETAILS_VERSION,
        sourceDetailsError: details.error,
        lastCheckedAt: new Date()
    });
    await job.save();
    return details;
};

const importFeedItem = async (source, item, feed) => {
    const title = feedText(item.title).slice(0, 300);
    const summary = feedText(item.description || item.summary).slice(0, 500);
    const sourceUrl = (await assertPublicHost(feedLink(item))).href;
    if (!title || !sourceUrl) throw new Error('RSS item is missing a title or article link.');
    const dedupeHash = getDedupeHash(sourceUrl, title);
    const existing = await Job.findOne({ dedupeHash });
    if (existing) {
        const canFetchDetails = source.articleDetailsPermissionConfirmed &&
            isFreeJobAlertHost(new URL(source.feedUrl).hostname);
        const needsDetails = canFetchDetails && existing.dataCollectionMethod === 'rss' &&
            String(existing.sourceId) === String(source._id) &&
            existing.status === 'pending_verification' &&
            (Number(existing.sourceDetailsVersion || 0) < FREE_JOB_ALERT_DETAILS_VERSION ||
                ['not_checked', 'failed', 'pending'].includes(existing.sourceDetailsStatus));
        if (!needsDetails) {
            return { disposition: 'duplicate', detailsStatus: 'not_checked', detailsError: '', sourceUrl };
        }

        const details = await enrichExistingJob(existing, source, feed);
        return {
            disposition: 'duplicate',
            detailsStatus: details.status,
            detailsError: details.error,
            sourceUrl
        };
    }

    const publishedText = feedText(item.pubDate || item.published || item.updated);
    const publishedAt = publishedText ? new Date(publishedText) : null;
    const details = await fetchSourceDetails(source, sourceUrl, feed, { title, summary });
    try {
        await Job.create({
            title,
            summary,
            ...details.fields,
            category: details.fields.category || 'Uncategorized',
            sourceName: source.name,
            sourceUrl,
            sourcePublishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : null,
            lastCheckedAt: new Date(),
            sourceDetailsStatus: details.status,
            sourceDetailsCheckedAt: ['failed', 'not_checked'].includes(details.status) ? null : new Date(),
            sourceDetailsVersion: ['failed', 'not_checked'].includes(details.status)
                ? 0
                : FREE_JOB_ALERT_DETAILS_VERSION,
            sourceDetailsError: details.error,
            verificationStatus: 'pending',
            dataCollectionMethod: 'rss',
            sourceId: source._id,
            status: 'pending_verification',
            dedupeHash,
            createdBy: `rss:${source._id}`,
            updatedBy: `rss:${source._id}`
        });
    } catch (error) {
        if (error.code === 11000) {
            return { disposition: 'duplicate', detailsStatus: 'not_checked', detailsError: '', sourceUrl };
        }
        throw error;
    }
    return { disposition: 'queued', detailsStatus: details.status, detailsError: details.error, sourceUrl };
};

const pollJobSource = async (source) => {
    const run = await JobIngestionRunLog.create({
        sourceId: source._id,
        sourceName: source.name,
        status: 'running'
    });
    let itemsSeen = 0;
    let itemsQueued = 0;
    let duplicates = 0;
    let errorCount = 0;
    let detailsFetched = 0;
    let detailsFailed = 0;
    let errorMessage = '';
    try {
        if (!source.permissionConfirmed) throw new Error('Source permission has not been confirmed.');
        const feed = await assertPublicHost(source.feedUrl);
        const feedHostname = new URL(feed.href).hostname;
        const dns = require('dns');
        const agent = new https.Agent({
            lookup: createPinnedLookup(feedHostname, feed.address, feed.family, dns.lookup)
        });
        let response;
        try {
            response = await axios.get(feed.href, {
                timeout: 15000,
                maxRedirects: 0,
                maxContentLength: 2 * 1024 * 1024,
                responseType: 'text',
                httpsAgent: agent,
                headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }
            });
        } finally {
            agent.destroy();
        }
        const parsedFeed = parser.parse(response.data);
        if (!parsedFeed || (!parsedFeed.rss && !parsedFeed.feed)) {
            throw new Error('The configured URL did not return an RSS or Atom feed.');
        }
        const items = normalizeFeedItems(parsedFeed).slice(0, 100);
        itemsSeen = items.length;
        const importedSourceUrls = [];
        let nextItemIndex = 0;
        const workers = Array.from({ length: Math.min(4, items.length) }, async () => {
            while (nextItemIndex < items.length) {
                const item = items[nextItemIndex];
                nextItemIndex += 1;
                try {
                    const result = await importFeedItem(source, item, feed);
                    importedSourceUrls.push(result.sourceUrl);
                    if (result.disposition === 'duplicate') duplicates += 1;
                    else itemsQueued += 1;
                    if (result.detailsStatus === 'fetched' || result.detailsStatus === 'partial') detailsFetched += 1;
                    if (result.detailsStatus === 'failed') {
                        detailsFailed += 1;
                        errorCount += 1;
                        errorMessage = result.detailsError;
                    }
                } catch (error) {
                    errorCount += 1;
                    errorMessage = String(error.message || error).slice(0, 1000);
                }
            }
        });
        await Promise.all(workers);
        if (source.articleDetailsPermissionConfirmed && isFreeJobAlertHost(feedHostname)) {
            const currentItemUrls = items.map(feedLink).filter(Boolean);
            const backlogJobs = await Job.find({
                sourceId: source._id,
                status: 'pending_verification',
                dataCollectionMethod: 'rss',
                sourceUrl: { $exists: true, $ne: '', $nin: currentItemUrls },
                $or: [
                    { sourceDetailsStatus: { $in: ['not_checked', 'pending', 'failed'] } },
                    { sourceDetailsStatus: { $exists: false } },
                    { sourceDetailsVersion: { $lt: FREE_JOB_ALERT_DETAILS_VERSION } },
                    { sourceDetailsVersion: { $exists: false } }
                ]
            }).sort({ lastCheckedAt: 1 }).limit(100);
            let nextBacklogIndex = 0;
            const backlogWorkers = Array.from({ length: Math.min(4, backlogJobs.length) }, async () => {
                while (nextBacklogIndex < backlogJobs.length) {
                    const job = backlogJobs[nextBacklogIndex];
                    nextBacklogIndex += 1;
                    try {
                        const details = await enrichExistingJob(job, source, feed);
                        if (details.status === 'fetched' || details.status === 'partial') detailsFetched += 1;
                        if (details.status === 'failed') {
                            detailsFailed += 1;
                            errorCount += 1;
                            errorMessage = details.error;
                        }
                    } catch (error) {
                        errorCount += 1;
                        errorMessage = String(error.message || error).slice(0, 1000);
                    }
                }
            });
            await Promise.all(backlogWorkers);
        }
        await publishPendingFreeJobAlertJobs(source, importedSourceUrls);
        if (!items.length && !response.data.trim()) throw new Error('The feed returned an empty response.');
        await JobIngestionRunLog.updateOne({ _id: run._id }, {
            $set: {
                status: 'success',
                completedAt: new Date(),
                itemsSeen,
                itemsQueued,
                duplicates,
                detailsFetched,
                detailsFailed,
                errorCount,
                errorMessage
            }
        });
        await JobSource.updateOne({ _id: source._id }, {
            $set: {
                lastRunAt: new Date(),
                lastSuccessAt: new Date(),
                lastError: '',
                failureCount: 0
            }
        });
    } catch (error) {
        errorMessage = String(error.message || error).slice(0, 1000);
        errorCount += 1;
        await JobIngestionRunLog.updateOne({ _id: run._id }, {
            $set: {
                status: 'failed',
                completedAt: new Date(),
                itemsSeen,
                itemsQueued,
                duplicates,
                detailsFetched,
                detailsFailed,
                errorCount,
                errorMessage
            }
        });
        await JobSource.updateOne({ _id: source._id }, {
            $set: { lastRunAt: new Date(), lastError: errorMessage },
            $inc: { failureCount: 1 }
        });
    } finally {
        const current = await JobSource.findById(source._id).select('failureCount intervalMinutes enabled');
        if (current) {
            const retryMultiplier = errorMessage
                ? Math.min(8, Math.max(1, 2 ** (current.failureCount || 0)))
                : 1;
            const delayMs = current.intervalMinutes * retryMultiplier * 60 * 1000;
            await JobSource.updateOne({ _id: source._id }, {
                $set: {
                    leaseUntil: null,
                    nextRunAt: current.enabled ? new Date(Date.now() + delayMs) : null
                }
            });
        }
    }
};

const runDueJobSources = async () => {
    const now = new Date();
    while (true) {
        const source = await JobSource.findOneAndUpdate({
            enabled: true,
            permissionConfirmed: true,
            $and: [
                { $or: [{ nextRunAt: null }, { nextRunAt: { $lte: now } }] },
                { $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] }
            ]
        }, { $set: { leaseUntil: new Date(now.getTime() + 2 * 60 * 1000) } }, {
            new: true,
            sort: { nextRunAt: 1, createdAt: 1 }
        });
        if (!source) return;
        await pollJobSource(source);
    }
};

const expireJobs = async () => {
    const today = getIndiaDate();
    while (true) {
        const job = await Job.findOneAndUpdate({
            status: 'published',
            lastDate: { $ne: '', $lt: today }
        }, {
            $set: { status: 'expired', expiredAt: new Date(), archivedAt: new Date() }
        }, { new: true });
        if (!job) return;
        await createAudit(job._id, 'system:jobs-expiry', 'expired', 'Official last date passed.');
    }
};

const addIndiaDays = (dateText, days) => {
    const date = new Date(`${dateText}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

const sendLastDateReminders = async (io) => {
    const settings = await getSettings();
    if (!settings.notifications.lastDateReminders) return;
    const targetDate = addIndiaDays(getIndiaDate(), settings.notifications.reminderDaysBefore);
    const jobs = await Job.find({ status: 'published', lastDate: targetDate });
    for (const job of jobs) {
        await notifyRetailers(io, job, 'jobs.last_date', targetDate);
    }
};

const publishJob = async (io, job, actorId) => {
    job.status = 'published';
    job.publishedBy = actorId;
    job.publishedAt = new Date();
    job.updatedBy = actorId;
    await job.save();
    await createAudit(job._id, actorId, 'published');
    let notifications;
    try {
        notifications = await notifyRetailers(io, job, notificationEventForJob(job), String(job._id));
    } catch (error) {
        console.error('[MB Mitra Jobs publication notifications]', error);
        notifications = { sent: 0, failed: 1, error: 'Notification dispatch failed; review server logs.' };
    }
    return { job, notifications };
};

module.exports = {
    JOB_FIELDS,
    httpError,
    escapeRegex,
    validateWebUrl,
    cleanJobInput,
    getFeedPublicationFields,
    createAudit,
    getSettings,
    notifyRetailers,
    runDueJobSources,
    pollJobSource,
    expireJobs,
    sendLastDateReminders,
    publishJob
};
