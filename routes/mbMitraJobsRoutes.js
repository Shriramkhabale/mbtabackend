const express = require('express');
const mongoose = require('mongoose');
const Job = require('../models/Job');
const JobBookmark = require('../models/JobBookmark');
const JobAuditLog = require('../models/JobAuditLog');
const JobSource = require('../models/JobSource');
const JobIngestionRunLog = require('../models/JobIngestionRunLog');
const { verifyJobsRetailer, verifyJobsAdmin, requireJobsPermission } = require('../middleware/jobsAuth');
const {
    httpError,
    escapeRegex,
    validateWebUrl,
    cleanJobInput,
    createAudit,
    getSettings,
    pollJobSource,
    publishJob
} = require('../services/jobsService');
const { getIndiaDate, getDedupeHash, isValidDateOnly } = require('../utils/jobsHelpers');

const router = express.Router();
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch((error) => {
    if (!error.status || error.status >= 500) console.error('[MB Mitra Jobs API]', error);
    if (error.code === 11000) {
        return res.status(409).json({ success: false, message: 'A record with the same source URL already exists.' });
    }
    res.status(error.status || 500).json({
        success: false,
        message: error.status ? error.message : 'Unable to complete the Jobs request.'
    });
});

const readPage = (value, fallback, maximum) => {
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > maximum) {
        throw httpError(400, `Page values must be between 1 and ${maximum}.`);
    }
    return number;
};

const readText = (value, name, maximum = 100) => {
    if (value === undefined) return '';
    const text = String(value).trim();
    if (text.length > maximum) throw httpError(400, `${name} cannot exceed ${maximum} characters.`);
    return text;
};

const requireId = (id) => {
    if (!mongoose.Types.ObjectId.isValid(id)) throw httpError(400, 'A valid record ID is required.');
};

const getJobOr404 = async (id) => {
    requireId(id);
    const job = await Job.findById(id);
    if (!job) throw httpError(404, 'Job not found.');
    return job;
};

const activeJobsFilter = () => ({
    status: 'published',
    $or: [{ lastDate: '' }, { lastDate: { $gte: getIndiaDate() } }]
});

const parseOptionalDate = (value, field) => {
    if (value === undefined || value === '') return '';
    const date = String(value);
    if (!isValidDateOnly(date)) throw httpError(400, `${field} must be a valid YYYY-MM-DD date.`);
    return date;
};

const getAdminIo = (req) => req.app.get('io');

router.get('/bookmarks', verifyJobsRetailer, asyncRoute(async (req, res) => {
    const page = readPage(req.query.page, 1, 10000);
    const limit = readPage(req.query.limit, 20, 100);
    const bookmarks = await JobBookmark.find({ userId: req.jobsRetailer.userId })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select('jobId');
    const ids = bookmarks.map(item => item.jobId);
    const jobs = await Job.find({ ...activeJobsFilter(), _id: { $in: ids } }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, jobs, count: jobs.length, page, hasMore: jobs.length === limit });
}));

router.get('/', verifyJobsRetailer, asyncRoute(async (req, res) => {
    const page = readPage(req.query.page, 1, 10000);
    const limit = readPage(req.query.limit, 20, 100);
    const filters = [activeJobsFilter()];
    const source = readText(req.query.source, 'Source', 40);
    const q = readText(req.query.q, 'Search', 100);
    const qualification = readText(req.query.qualification, 'Qualification', 100);
    const state = readText(req.query.state, 'State', 100);
    const department = readText(req.query.department, 'Department', 100);
    const category = readText(req.query.category, 'Category', 100);
    const dateFrom = parseOptionalDate(req.query.dateFrom, 'dateFrom');
    const dateTo = parseOptionalDate(req.query.dateTo, 'dateTo');
    if (dateFrom && dateTo && dateFrom > dateTo) {
        throw httpError(400, 'dateFrom cannot be later than dateTo.');
    }

    if (source === 'admin') filters.push({ dataCollectionMethod: 'manual' });
    else if (source === 'freejobalert') {
        filters.push({
            dataCollectionMethod: 'rss',
            sourceUrl: /^https?:\/\/(?:www\.)?freejobalert\.com\//i
        });
    } else if (source) {
        throw httpError(400, 'Select a valid Jobs source.');
    }

    if (q) {
        const pattern = new RegExp(escapeRegex(q), 'i');
        filters.push({ $or: [{ title: pattern }, { department: pattern }, { qualification: pattern }, { summary: pattern }] });
    }
    if (qualification) filters.push({ qualification: new RegExp(escapeRegex(qualification), 'i') });
    if (state) filters.push({ state: new RegExp(`^${escapeRegex(state)}$`, 'i') });
    if (department) filters.push({ department: new RegExp(escapeRegex(department), 'i') });
    if (category) {
        if (!Job.CATEGORIES.includes(category)) throw httpError(400, 'Select a valid Jobs category.');
        filters.push({ category });
    }
    if (dateFrom || dateTo) {
        const lastDate = {};
        if (dateFrom) lastDate.$gte = dateFrom;
        if (dateTo) lastDate.$lte = dateTo;
        filters.push({ lastDate });
    }
    if (req.query.bookmarked === 'true') {
        const savedIds = await JobBookmark.find({ userId: req.jobsRetailer.userId }).distinct('jobId');
        filters.push({ _id: { $in: savedIds } });
    }

    const query = { $and: filters };
    const [jobs, count] = await Promise.all([
        Job.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Job.countDocuments(query)
    ]);
    const bookmarkIds = jobs.length
        ? await JobBookmark.find({ userId: req.jobsRetailer.userId, jobId: { $in: jobs.map(job => job._id) } }).distinct('jobId')
        : [];
    const saved = new Set(bookmarkIds.map(String));
    res.json({
        success: true,
        jobs: jobs.map(job => ({ ...job, isBookmarked: saved.has(String(job._id)) })),
        count,
        page,
        hasMore: page * limit < count,
        categories: Job.CATEGORIES.filter(categoryName => categoryName !== 'Uncategorized')
    });
}));

router.get('/:id', verifyJobsRetailer, asyncRoute(async (req, res) => {
    requireId(req.params.id);
    const job = await Job.findOne({ _id: req.params.id, ...activeJobsFilter() }).lean();
    if (!job) throw httpError(404, 'Active job not found.');
    const isBookmarked = await JobBookmark.exists({ userId: req.jobsRetailer.userId, jobId: job._id });
    res.json({ success: true, job: { ...job, isBookmarked: Boolean(isBookmarked) } });
}));

router.put('/:id/bookmark', verifyJobsRetailer, asyncRoute(async (req, res) => {
    requireId(req.params.id);
    const job = await Job.findOne({ _id: req.params.id, ...activeJobsFilter() }).select('_id');
    if (!job) throw httpError(404, 'Active job not found.');
    try {
        await JobBookmark.create({ userId: req.jobsRetailer.userId, jobId: job._id });
    } catch (error) {
        if (error.code !== 11000) throw error;
    }
    res.json({ success: true, bookmarked: true });
}));

router.delete('/:id/bookmark', verifyJobsRetailer, asyncRoute(async (req, res) => {
    requireId(req.params.id);
    await JobBookmark.deleteOne({ userId: req.jobsRetailer.userId, jobId: req.params.id });
    res.json({ success: true, bookmarked: false });
}));

router.get('/admin/jobs', verifyJobsAdmin, requireJobsPermission('jobs.view'), asyncRoute(async (req, res) => {
    const page = readPage(req.query.page, 1, 10000);
    const limit = readPage(req.query.limit, 30, 100);
    const status = readText(req.query.status, 'Status', 40);
    const filter = status ? { status } : {};
    if (status && !['draft', 'pending_verification', 'approved', 'published', 'expired', 'archived', 'rejected'].includes(status)) {
        throw httpError(400, 'Select a valid job status.');
    }
    const [jobs, count] = await Promise.all([
        Job.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Job.countDocuments(filter)
    ]);
    res.json({ success: true, jobs, count, page, hasMore: page * limit < count });
}));

router.get('/admin/jobs/:id/audit', verifyJobsAdmin, requireJobsPermission('jobs.view'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    const audit = await JobAuditLog.find({ jobId: job._id }).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ success: true, audit });
}));

router.post('/admin/jobs', verifyJobsAdmin, requireJobsPermission('jobs.create'), asyncRoute(async (req, res) => {
    const input = cleanJobInput(req.body);
    input.sourceName = input.sourceName || 'MB Mitra One (Manual)';
    input.sourceUrl = input.sourceUrl || input.officialNotificationUrl || '';
    const dedupeHash = input.sourceUrl ? getDedupeHash(input.sourceUrl, input.title) : undefined;
    if (dedupeHash && await Job.exists({ dedupeHash })) throw httpError(409, 'A job with this title and source URL already exists.');
    const actorId = req.jobsActor.userId;
    const job = await Job.create({
        ...input,
        sourcePublishedAt: input.sourcePublishedAt || null,
        lastCheckedAt: new Date(),
        dataCollectionMethod: 'manual',
        verificationStatus: 'pending',
        status: 'draft',
        dedupeHash,
        createdBy: actorId,
        updatedBy: actorId
    });
    await createAudit(job._id, actorId, 'created', '', { status: job.status });
    res.status(201).json({ success: true, job });
}));

router.patch('/admin/jobs/:id', verifyJobsAdmin, requireJobsPermission('jobs.edit'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    const changes = cleanJobInput(req.body, { partial: true });
    if (!Object.keys(changes).length) throw httpError(400, 'At least one editable job field is required.');
    const previousStatus = job.status;
    Object.assign(job, changes, { updatedBy: req.jobsActor.userId });
    if (job.sourceUrl) {
        job.dedupeHash = getDedupeHash(job.sourceUrl, job.title);
        const duplicate = await Job.exists({ _id: { $ne: job._id }, dedupeHash: job.dedupeHash });
        if (duplicate) throw httpError(409, 'A job with this title and source URL already exists.');
    }
    if (['approved', 'published'].includes(previousStatus)) {
        job.status = 'pending_verification';
        job.verificationStatus = 'pending';
        job.verifiedBy = '';
        job.verifiedAt = null;
        job.publishedBy = '';
        job.publishedAt = null;
    }
    await job.save();
    await createAudit(job._id, req.jobsActor.userId, 'edited', '', changes);
    res.json({ success: true, job });
}));

router.post('/admin/jobs/:id/submit', verifyJobsAdmin, requireJobsPermission('jobs.edit'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    if (!['draft', 'rejected'].includes(job.status)) throw httpError(409, 'Only drafts or rejected jobs can be submitted for verification.');
    job.status = 'pending_verification';
    job.verificationStatus = 'pending';
    job.updatedBy = req.jobsActor.userId;
    await job.save();
    await createAudit(job._id, req.jobsActor.userId, 'submitted_for_verification');
    res.json({ success: true, job });
}));

router.post('/admin/jobs/:id/verify', verifyJobsAdmin, requireJobsPermission('jobs.verify'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    if (job.status !== 'pending_verification') throw httpError(409, 'Only pending jobs can be verified.');
    if (typeof req.body.approved !== 'boolean') throw httpError(400, 'Choose whether the job is verified or rejected.');
    const reason = readText(req.body.reason, 'Verification remarks', 2000);
    if (req.body.approved) {
        if (!job.sourceName || !job.sourceUrl || !job.officialNotificationUrl ||
            job.category === 'Uncategorized') {
            throw httpError(400, 'Add a category and verify the source and official notification/result URL before approval.');
        }
        job.status = 'approved';
        job.verificationStatus = 'verified';
        job.verifiedBy = req.jobsActor.userId;
        job.verifiedAt = new Date();
    } else {
        job.status = 'rejected';
        job.verificationStatus = 'rejected';
        job.verifiedBy = req.jobsActor.userId;
        job.verifiedAt = new Date();
    }
    job.verificationRemarks = reason;
    job.updatedBy = req.jobsActor.userId;
    await job.save();
    await createAudit(job._id, req.jobsActor.userId, req.body.approved ? 'verified' : 'rejected', reason);
    res.json({ success: true, job });
}));

router.post('/admin/jobs/:id/publish', verifyJobsAdmin, requireJobsPermission('jobs.publish'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    if (job.status !== 'approved' || job.verificationStatus !== 'verified') {
        throw httpError(409, 'Only verified and approved jobs can be published.');
    }
    if (!job.officialNotificationUrl) throw httpError(400, 'An official notification URL is required before publishing.');
    if (job.lastDate && job.lastDate < getIndiaDate()) throw httpError(400, 'The job last date has already passed.');
    const result = await publishJob(getAdminIo(req), job, req.jobsActor.userId);
    res.json({
        success: true,
        job: result.job,
        notificationResults: result.notifications
    });
}));

router.post('/admin/jobs/:id/extend', verifyJobsAdmin, requireJobsPermission('jobs.extend'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    if (job.status !== 'published') throw httpError(409, 'Only published jobs can be extended.');
    if (req.body.officialNoticeChecked !== true) throw httpError(400, 'Confirm the official notice was checked.');
    const lastDate = parseOptionalDate(req.body.lastDate, 'lastDate');
    const reason = readText(req.body.reason, 'Reason', 2000);
    if (!lastDate || !reason) throw httpError(400, 'A new last date and reason are required.');
    if (job.lastDate && lastDate <= job.lastDate) throw httpError(400, 'The new last date must be later than the current last date.');
    const oldLastDate = job.lastDate;
    job.lastDate = lastDate;
    job.updatedBy = req.jobsActor.userId;
    await job.save();
    await createAudit(job._id, req.jobsActor.userId, 'last_date_extended', reason, { from: oldLastDate, to: lastDate });
    res.json({ success: true, job });
}));

router.post('/admin/jobs/:id/close', verifyJobsAdmin, requireJobsPermission('jobs.close'), asyncRoute(async (req, res) => {
    const job = await getJobOr404(req.params.id);
    if (job.status !== 'published') throw httpError(409, 'Only published jobs can be manually closed.');
    if (req.body.officialNoticeChecked !== true) throw httpError(400, 'Confirm the official notice was checked.');
    const reason = readText(req.body.reason, 'Reason', 2000);
    if (!reason) throw httpError(400, 'A reason is required to close a job.');
    job.status = 'archived';
    job.closedBy = req.jobsActor.userId;
    job.closedAt = new Date();
    job.archivedAt = new Date();
    job.updatedBy = req.jobsActor.userId;
    await job.save();
    await createAudit(job._id, req.jobsActor.userId, 'closed', reason);
    res.json({ success: true, job });
}));

router.get('/admin/sources', verifyJobsAdmin, requireJobsPermission('jobs.sources'), asyncRoute(async (req, res) => {
    const sources = await JobSource.find().sort({ createdAt: -1 }).lean();
    res.json({ success: true, sources });
}));

router.post('/admin/sources', verifyJobsAdmin, requireJobsPermission('jobs.sources'), asyncRoute(async (req, res) => {
    const name = readText(req.body.name, 'Source name', 200);
    const feedUrl = validateExternalHttpsUrl(req.body.feedUrl);
    if (!name) throw httpError(400, 'A source name is required.');
    if (req.body.permissionConfirmed !== true) throw httpError(400, 'Confirm that this RSS source is authorized for the permitted use.');
    if (req.body.articleDetailsPermissionConfirmed !== undefined &&
        typeof req.body.articleDetailsPermissionConfirmed !== 'boolean') {
        throw httpError(400, 'articleDetailsPermissionConfirmed must be a boolean.');
    }
    const intervalMinutes = Number(req.body.intervalMinutes || 60);
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 60 || intervalMinutes > 10080) {
        throw httpError(400, 'Feed interval must be between 60 and 10080 minutes.');
    }
    const source = await JobSource.create({
        name,
        feedUrl,
        enabled: Boolean(req.body.enabled),
        permissionConfirmed: true,
        articleDetailsPermissionConfirmed: req.body.articleDetailsPermissionConfirmed === true,
        permittedFields: ['title', 'summary', 'link', 'publicationDate'],
        intervalMinutes,
        nextRunAt: req.body.enabled ? new Date() : null,
        createdBy: req.jobsActor.userId,
        updatedBy: req.jobsActor.userId
    });
    res.status(201).json({ success: true, source });
}));

router.patch('/admin/sources/:id', verifyJobsAdmin, requireJobsPermission('jobs.sources'), asyncRoute(async (req, res) => {
    requireId(req.params.id);
    const source = await JobSource.findById(req.params.id);
    if (!source) throw httpError(404, 'RSS source not found.');
    if (req.body.name !== undefined) source.name = readText(req.body.name, 'Source name', 200);
    if (req.body.feedUrl !== undefined) source.feedUrl = validateExternalHttpsUrl(req.body.feedUrl);
    if (req.body.intervalMinutes !== undefined) {
        const interval = Number(req.body.intervalMinutes);
        if (!Number.isInteger(interval) || interval < 60 || interval > 10080) {
            throw httpError(400, 'Feed interval must be between 60 and 10080 minutes.');
        }
        source.intervalMinutes = interval;
    }
    if (req.body.permissionConfirmed !== undefined) {
        if (req.body.permissionConfirmed !== true) {
            source.permissionConfirmed = false;
            source.enabled = false;
            source.nextRunAt = null;
        } else {
            source.permissionConfirmed = true;
        }
    }
    if (req.body.articleDetailsPermissionConfirmed !== undefined) {
        if (typeof req.body.articleDetailsPermissionConfirmed !== 'boolean') {
            throw httpError(400, 'articleDetailsPermissionConfirmed must be a boolean.');
        }
        source.articleDetailsPermissionConfirmed = req.body.articleDetailsPermissionConfirmed;
    }
    if (req.body.enabled !== undefined) {
        if (typeof req.body.enabled !== 'boolean') throw httpError(400, 'enabled must be a boolean.');
        if (req.body.enabled && !source.permissionConfirmed) {
            throw httpError(400, 'Confirm source permission before enabling the feed.');
        }
        source.enabled = req.body.enabled;
        source.nextRunAt = req.body.enabled ? new Date() : null;
    }
    source.updatedBy = req.jobsActor.userId;
    await source.save();
    res.json({ success: true, source });
}));

router.post('/admin/sources/:id/run', verifyJobsAdmin, requireJobsPermission('jobs.sources'), asyncRoute(async (req, res) => {
    requireId(req.params.id);
    const source = await JobSource.findById(req.params.id);
    if (!source) throw httpError(404, 'RSS source not found.');
    if (!source.enabled || !source.permissionConfirmed) throw httpError(409, 'Enable the authorized source before running it.');
    await pollJobSource(source);
    const latestRun = await JobIngestionRunLog.findOne({ sourceId: source._id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, run: latestRun });
}));

router.get('/admin/runs', verifyJobsAdmin, requireJobsPermission('jobs.sources'), asyncRoute(async (req, res) => {
    const page = readPage(req.query.page, 1, 10000);
    const limit = readPage(req.query.limit, 30, 100);
    const [runs, count] = await Promise.all([
        JobIngestionRunLog.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        JobIngestionRunLog.countDocuments()
    ]);
    res.json({ success: true, runs, count, page, hasMore: page * limit < count });
}));

router.get('/admin/settings', verifyJobsAdmin, requireJobsPermission('jobs.settings'), asyncRoute(async (req, res) => {
    res.json({ success: true, settings: await getSettings() });
}));

router.patch('/admin/settings', verifyJobsAdmin, requireJobsPermission('jobs.settings'), asyncRoute(async (req, res) => {
    const allowed = ['newJobs', 'admitCards', 'results', 'answerKeys', 'lastDateReminders'];
    const notifications = {};
    for (const key of allowed) {
        if (req.body.notifications && req.body.notifications[key] !== undefined) {
            if (typeof req.body.notifications[key] !== 'boolean') throw httpError(400, `${key} must be a boolean.`);
            notifications[key] = req.body.notifications[key];
        }
    }
    if (req.body.notifications && req.body.notifications.reminderDaysBefore !== undefined) {
        const days = Number(req.body.notifications.reminderDaysBefore);
        if (!Number.isInteger(days) || days < 0 || days > 30) {
            throw httpError(400, 'reminderDaysBefore must be an integer from 0 to 30.');
        }
        notifications.reminderDaysBefore = days;
    }
    if (!Object.keys(notifications).length) throw httpError(400, 'At least one notification setting is required.');
    const settings = await getSettings();
    Object.assign(settings.notifications, notifications);
    settings.updatedBy = req.jobsActor.userId;
    await settings.save();
    res.json({ success: true, settings });
}));

module.exports = router;
