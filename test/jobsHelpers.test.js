const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    getIndiaDate,
    isValidDateOnly,
    getDedupeHash,
    createPinnedLookup,
    isPrivateIp,
    validateExternalHttpsUrl,
    stripMarkup
} = require('../utils/jobsHelpers');
const { createSessionToken, verifySessionToken } = require('../utils/sessionToken');
const { cleanJobInput, getFeedPublicationFields } = require('../services/jobsService');
const { parseFreeJobAlertDetails } = require('../utils/freeJobAlertDetails');

test('validates date-only values and uses India local date', () => {
    assert.equal(isValidDateOnly('2026-12-25'), true);
    assert.equal(isValidDateOnly('2026-02-30'), false);
    assert.equal(getIndiaDate(new Date('2026-12-24T20:00:00.000Z')), '2026-12-25');
});

test('creates stable source-and-title duplicate fingerprints', () => {
    assert.equal(
        getDedupeHash('https://example.gov.in/job', 'Assistant Recruitment'),
        getDedupeHash('https://example.gov.in/job', 'Assistant Recruitment')
    );
    assert.notEqual(
        getDedupeHash('https://example.gov.in/job', 'Assistant Recruitment'),
        getDedupeHash('https://example.gov.in/job', 'Different Recruitment')
    );
});

test('restricts RSS URLs to public HTTPS hosts', () => {
    assert.equal(validateExternalHttpsUrl('https://www.freejobalert.com/feed/'), 'https://www.freejobalert.com/feed/');
    assert.throws(() => validateExternalHttpsUrl('http://www.freejobalert.com/feed/'), /HTTPS/);
    assert.throws(() => validateExternalHttpsUrl('https://127.0.0.1/feed/'), /public host/);
    assert.throws(() => validateExternalHttpsUrl('https://[::1]/feed/'), /public host/);
    assert.throws(() => validateExternalHttpsUrl('https://user:pass@example.com/feed/'), /credentials/);
});

test('rejects private network addresses including IPv4-mapped IPv6', () => {
    assert.equal(isPrivateIp('10.0.0.4'), true);
    assert.equal(isPrivateIp('::1'), true);
    assert.equal(isPrivateIp('::ffff:192.168.1.1'), true);
    assert.equal(isPrivateIp('8.8.8.8'), false);
});

test('pins RSS DNS lookups using both Node callback result formats', () => {
    let fallbackLookup;
    const lookup = createPinnedLookup('feed.example', '93.184.216.34', 4, (hostname, options, callback) => {
        fallbackLookup = { hostname, options };
        callback(null, [{ address: '8.8.8.8', family: 4 }]);
    });

    lookup('feed.example', { all: true }, (error, addresses) => {
        assert.ifError(error);
        assert.deepEqual(addresses, [{ address: '93.184.216.34', family: 4 }]);
    });
    lookup('feed.example', {}, (error, address, family) => {
        assert.ifError(error);
        assert.equal(address, '93.184.216.34');
        assert.equal(family, 4);
    });
    lookup('other.example', { all: true }, (error, addresses) => {
        assert.ifError(error);
        assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }]);
    });

    assert.deepEqual(fallbackLookup, { hostname: 'other.example', options: { all: true } });
});

test('strips markup and limits feed text to plain text', () => {
    assert.equal(stripMarkup('<p>Vacancies &amp; dates</p>'), 'Vacancies & dates');
});

test('extracts job facts and official links from FreeJobAlert structured data and tables', () => {
    const html = `
        <script type="application/ld+json">
            {"@type":"JobPosting","title":"AIIMS Rishikesh Recruitment 2026","validThrough":"2027-01-07T23:59:59+05:30","hiringOrganization":{"name":"All India Institute of Medical Sciences, Rishikesh"},"jobLocation":{"address":{"addressRegion":"Uttarakhand"}}}
        </script>
        <script type="application/ld+json">
            {"@type":"BreadcrumbList","itemListElement":[{"position":1,"name":"FreeJobAlert"},{"position":2,"name":"Uttarakhand Govt Jobs"}]}
        </script>
        <script type="application/ld+json">
            {"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"What qualification is needed?","acceptedAnswer":{"text":"A postgraduate degree in Life Sciences."}},{"@type":"Question","name":"What is the age limit?","acceptedAnswer":{"text":"Maximum age is 35 years."}}]}
        </script>
        <table>
            <tr><th>Department</th><td>Urology and Renal Transplant</td></tr>
            <tr><th>No. of Vacancies</th><td>2 (1 for each post)</td></tr>
            <tr><th>Last Date to Apply</th><td>07.01.2027, 05:00 PM</td></tr>
            <tr><th>Interview Date</th><td>13 January 2027</td></tr>
            <tr><th>Online Application Starting Date</th><td>28 December 2026</td></tr>
            <tr><th>Application Fee</th><td>Nil</td></tr>
            <tr><th>Official Notification</th><td><a href="https://aiims.example.gov.in/notice.pdf">Click Here</a></td></tr>
            <tr><th>Application Form</th><td><a href="https://aiims.example.gov.in/apply">Click Here</a></td></tr>
        </table>
        <a href="https://www.freejobalert.com/user/">Apply with FreeJobAlert</a>
    `;

    assert.deepEqual(parseFreeJobAlertDetails(html, 'https://www.freejobalert.com/articles/example'), {
        category: 'Central Government Jobs',
        department: 'Urology and Renal Transplant',
        state: 'Uttarakhand',
        vacancies: '2 (1 for each post)',
        qualification: 'what qualification is needed?: A postgraduate degree in Life Sciences.',
        ageLimit: 'Maximum age is 35 years.',
        fee: 'Nil',
        applicationStartDate: '2026-12-28',
        lastDate: '2027-01-07',
        examDate: '2027-01-13',
        applicationUrl: 'https://aiims.example.gov.in/apply',
        officialNotificationUrl: 'https://aiims.example.gov.in/notice.pdf'
    });
});

test('uses the RSS title and official result link when an article has no JobPosting data', () => {
    const html = `
        <a href="https://result.uniraj.ac.in/index.php?rid=example">Rajasthan University Revaluation Result</a>
        <a href="https://www.sarkariresultvacancy.com/">Sarkari Result</a>
    `;
    assert.deepEqual(
        parseFreeJobAlertDetails(
            html,
            'https://www.freejobalert.com/articles/university-result',
            { title: 'Rajasthan University Revaluation Result 2026 Out' }
        ),
        {
            category: 'Exam Results',
            officialNotificationUrl: 'https://result.uniraj.ac.in/index.php?rid=example'
        }
    );
});

test('keeps staff session tokens distinct from administrator tokens', () => {
    const previousKey = process.env.JWT_KEY;
    process.env.JWT_KEY = 'jobs-test-session-secret';
    try {
        const token = createSessionToken({ userId: 'MBTAE0001', role: 'staff' });
        assert.ok(verifySessionToken(token, ['staff']));
        assert.equal(verifySessionToken(token, ['admin']), null);
    } finally {
        if (previousKey === undefined) delete process.env.JWT_KEY;
        else process.env.JWT_KEY = previousKey;
    }
});

test('validates manual job fields and only accepts supported category values', () => {
    const job = cleanJobInput({
        title: 'Assistant Recruitment',
        category: 'Central Government Jobs',
        sourcePublishedAt: '2026-12-25',
        officialNotificationUrl: 'https://example.gov.in/notice.pdf'
    });
    assert.equal(job.title, 'Assistant Recruitment');
    assert.equal(job.sourcePublishedAt.toISOString(), '2026-12-25T00:00:00.000Z');
    assert.throws(() => cleanJobInput({ title: 'Bad date', lastDate: '2026-02-30' }), /valid YYYY-MM-DD/);
    assert.throws(() => cleanJobInput({ title: 'Bad category', category: 'Unknown' }), /valid Jobs category/);
});

test('automatically publishes only authorized FreeJobAlert feed entries', () => {
    const publishedAt = new Date('2026-12-28T12:00:00.000Z');
    const publicationFields = getFeedPublicationFields({
        feedUrl: 'https://www.freejobalert.com/feed/',
        permissionConfirmed: true
    }, publishedAt);

    assert.equal(publicationFields.status, 'published');
    assert.equal(publicationFields.verificationStatus, 'source_published');
    assert.equal(publicationFields.publishedBy, 'system:freejobalert');
    assert.equal(publicationFields.publishedAt, publishedAt);
    assert.equal(publicationFields.verifiedBy, '');
    assert.match(publicationFields.verificationRemarks, /confirm details through the official notification/);
    assert.equal(getFeedPublicationFields({
        feedUrl: 'https://www.freejobalert.com/feed/',
        permissionConfirmed: false
    }), null);
    assert.equal(getFeedPublicationFields({
        feedUrl: 'https://jobs.example.com/feed/',
        permissionConfirmed: true
    }), null);
});
