const { stripMarkup, validateExternalHttpsUrl } = require('./jobsHelpers');

const normalizeText = (value, limit = 5000) => stripMarkup(value)
    .replace(/&#(\d+);/g, (match, code) => {
        const point = Number(code);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, code) => {
        const point = parseInt(code, 16);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .slice(0, limit);

const flattenStructuredData = (value, entries = []) => {
    if (Array.isArray(value)) {
        value.forEach(item => flattenStructuredData(item, entries));
    } else if (value && typeof value === 'object') {
        entries.push(value);
        if (value['@graph']) flattenStructuredData(value['@graph'], entries);
    }
    return entries;
};

const getStructuredData = (html) => {
    const entries = [];
    const scripts = html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    for (const match of scripts) {
        try {
            flattenStructuredData(JSON.parse(match[1]), entries);
        } catch {
            // Ignore malformed structured-data blocks and use the other page fields.
        }
    }
    return entries;
};

const hasType = (entry, type) => {
    const value = entry && entry['@type'];
    return Array.isArray(value) ? value.includes(type) : value === type;
};

const tableRows = (html) => {
    const rows = [];
    for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const cells = Array.from(row[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi))
            .map(cell => normalizeText(cell[1], 2000))
            .filter(Boolean);
        if (cells.length >= 2) rows.push(cells);
    }
    return rows;
};

const tableValue = (rows, labels) => {
    const normalizedLabels = labels.map(label => label.toLowerCase());
    const row = rows.find(([label]) => {
        const key = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        return normalizedLabels.includes(key);
    });
    return row ? row.slice(1).join(' · ').slice(0, 2000) : '';
};

const parseDate = (value) => {
    const text = String(value || '').trim();
    const iso = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    const numeric = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/);
    const named = text.match(/\b(\d{1,2})\s+([a-z]{3,9})[,]?\s+(20\d{2})\b|\b([a-z]{3,9})\s+(\d{1,2})[,]?\s+(20\d{2})\b/i);
    let year;
    let month;
    let day;
    if (iso) {
        [, year, month, day] = iso;
    } else if (numeric) {
        [, day, month, year] = numeric;
    } else if (named) {
        const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        if (named[1]) {
            day = named[1];
            month = String(monthNames.findIndex(name => name === named[2].toLowerCase().slice(0, 3)) + 1);
            year = named[3];
        } else {
            month = String(monthNames.findIndex(name => name === named[4].toLowerCase().slice(0, 3)) + 1);
            day = named[5];
            year = named[6];
        }
    } else {
        return '';
    }
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
        date.getUTCDate() !== Number(day)) return '';
    return date.toISOString().slice(0, 10);
};

const answerFor = (faqs, pattern) => {
    const match = faqs.find(({ question }) => pattern.test(question));
    return match ? match.answer : '';
};

const getFirstValue = (...values) => values.find(value => String(value || '').trim()) || '';

const getCategory = (text, breadcrumbs) => {
    const lowerText = text.toLowerCase();
    const breadcrumb = breadcrumbs.find(name => /(?:govt|government|bank|railway|police|defence|teaching|psu)/i.test(name)) || '';
    const lowerBreadcrumb = breadcrumb.toLowerCase();
    const classification = `${lowerBreadcrumb} ${lowerText}`;

    if (/\b(admit card|call letter|hall ticket)\b/.test(classification)) return 'Admit Cards';
    if (/\b(answer key|answer keys)\b/.test(classification)) return 'Answer Keys';
    if (/\b(result|results|score card|cut[- ]off)\b/.test(classification)) return 'Exam Results';
    if (/\b(bank|banking|ibps|sbi|rbi)\b/.test(classification)) return 'Banking Jobs';
    if (/\b(railway|railways|rrb)\b/.test(classification)) return 'Railway Jobs';
    if (/\b(police|defence|defense|army|navy|air force|paramilitary)\b/.test(classification)) return 'Police & Defence Jobs';
    if (/\b(teaching|teacher|professor|lecturer|school teacher)\b/.test(classification)) return 'Teaching Jobs';
    if (/\b(psu|public sector undertaking)\b/.test(classification)) return 'PSU Jobs';
    if (/\bcentral (?:government|govt) jobs\b|\bgovernment of india\b|\bupsc\b|\bssc\b|\baiims\b|\biit\b|\bnit\b/.test(classification)) {
        return 'Central Government Jobs';
    }
    if (/\bstate (?:government|govt) jobs\b|\b[a-z ]+ (?:government|govt) jobs\b/.test(lowerBreadcrumb)) {
        return 'State Government Jobs';
    }
    return 'Uncategorized';
};

const extractExternalLinks = (html, articleUrl) => {
    let applicationUrl = '';
    let officialNotificationUrl = '';
    const articleHost = new URL(articleUrl).hostname.toLowerCase();
    for (const anchor of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
        const href = anchor[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        if (!href) continue;
        let rowLabel = '';
        const rowStart = html.lastIndexOf('<tr', anchor.index);
        const previousRowEnd = html.lastIndexOf('</tr>', anchor.index);
        const rowEnd = html.indexOf('</tr>', anchor.index);
        if (rowStart > previousRowEnd && rowEnd !== -1) {
            const rowCells = Array.from(html.slice(rowStart, rowEnd).matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi));
            rowLabel = normalizeText(rowCells[0]?.[1] || '', 300);
        }
        const label = `${rowLabel} ${normalizeText(anchor[2], 300)}`.toLowerCase();
        const isApplicationLink = /\b(apply|application)\b/.test(label);
        const isNotificationLink = /\b(notification|advertisement)\b/.test(label);
        const isOfficialPageLink = /\bofficial website\b/.test(label);
        const isResultLink = /\b(result|answer key|admit card|call letter|hall ticket|merit list|score card)\b/.test(label);
        if (!isApplicationLink && !isNotificationLink && !isOfficialPageLink && !isResultLink) continue;
        try {
            const url = new URL(href[1] || href[2] || href[3], articleUrl);
            const hostname = url.hostname.toLowerCase();
            if (hostname === articleHost || hostname === 'freejobalert.com' || hostname.endsWith('.freejobalert.com')) continue;
            const safeUrl = validateExternalHttpsUrl(url.href);
            const officialInstitutionHost = /\.(?:gov|nic|ac|edu|res)\.in$/i.test(hostname);
            if (!applicationUrl && isApplicationLink) applicationUrl = safeUrl;
            if (!officialNotificationUrl && (isNotificationLink || isOfficialPageLink ||
                isResultLink && officialInstitutionHost)) {
                officialNotificationUrl = safeUrl;
            }
        } catch {
            // Ignore malformed links from the page.
        }
    }
    return { applicationUrl, officialNotificationUrl };
};

const parseFreeJobAlertDetails = (html, articleUrl, articleContext = {}) => {
    if (typeof html !== 'string' || !html.trim()) return {};
    const structuredData = getStructuredData(html);
    const posting = structuredData.find(entry => hasType(entry, 'JobPosting')) || {};
    const breadcrumbLists = structuredData.filter(entry => hasType(entry, 'BreadcrumbList'));
    const breadcrumbs = breadcrumbLists.flatMap(entry => (entry.itemListElement || [])
        .map(item => normalizeText(item.name || item.item?.name || '', 200))
        .filter(Boolean));
    const faqPages = structuredData.filter(entry => hasType(entry, 'FAQPage'));
    const faqs = faqPages.flatMap(entry => (entry.mainEntity || [])
        .filter(item => item && item.acceptedAnswer)
        .map(item => ({
            question: normalizeText(item.name || '', 500).toLowerCase(),
            answer: normalizeText(item.acceptedAnswer.text || item.acceptedAnswer.name || '', 2000)
        })));
    const rows = tableRows(html);
    const organization = posting.hiringOrganization;
    const location = Array.isArray(posting.jobLocation) ? posting.jobLocation[0] : posting.jobLocation;
    const address = location && location.address;
    const description = normalizeText(posting.description || '', 5000);
    const feedTitle = normalizeText(articleContext.title || '', 300);
    const feedSummary = normalizeText(articleContext.summary || '', 500);
    const keywordText = normalizeText(posting.keywords || '', 1000);
    const pageTitle = normalizeText(posting.title || '', 300);

    const department = getFirstValue(
        tableValue(rows, ['department']),
        answerFor(faqs, /\bdepartment\b/),
        organization && organization.name
    );
    const vacancies = getFirstValue(
        tableValue(rows, ['vacancies', 'number of vacancies', 'no of vacancies', 'total vacancies', 'total posts']),
        answerFor(faqs, /\b(vacanc|how many posts)\b/),
        `${pageTitle} ${feedTitle} ${description} ${feedSummary}`.match(/\b\d[\d,]*\s+(?:vacanc(?:y|ies)|posts?|positions?)\b/i)?.[0] || ''
    );
    const qualification = getFirstValue(
        tableValue(rows, ['qualification', 'educational qualification', 'education qualification']),
        faqs.filter(item => /\b(qualification|qualifications|eligible|eligibility)\b/.test(item.question))
            .map(item => `${item.question}: ${item.answer}`).join(' · '),
        normalizeText(posting.qualifications || posting.educationRequirements || '', 2000)
    );
    const ageLimit = getFirstValue(
        tableValue(rows, ['age limit', 'maximum age', 'upper age limit']),
        answerFor(faqs, /\bage limit\b/)
    );
    const fee = getFirstValue(
        tableValue(rows, ['application fee', 'application fees', 'exam fee']),
        answerFor(faqs, /\b(application )?fee\b/)
    );
    const applicationStartDate = parseDate(getFirstValue(
        tableValue(rows, ['application start date', 'starting date', 'registration start date', 'online application starting date']),
        answerFor(faqs, /\b(starting date|application start)\b/)
    ));
    const lastDate = parseDate(getFirstValue(
        tableValue(rows, ['last date', 'last date to apply', 'closing date', 'application last date']),
        answerFor(faqs, /\blast date\b/),
        posting.validThrough
    ));
    const examDate = parseDate(getFirstValue(
        tableValue(rows, ['exam date', 'examination date', 'interview date', 'walk in date']),
        answerFor(faqs, /\b(exam|interview|walk in) date\b/)
    ));
    const stateBreadcrumb = breadcrumbs.find(name =>
        /\b(?:govt|government) jobs\b/i.test(name) &&
        !/\bcentral (?:govt|government) jobs\b/i.test(name));
    const state = getFirstValue(
        address && address.addressRegion,
        tableValue(rows, ['state']),
        stateBreadcrumb && stateBreadcrumb.replace(/\s+(?:govt|government) jobs\b/i, '')
    );
    const classificationText = `${pageTitle} ${feedTitle} ${description} ${feedSummary} ${keywordText} ${department}`;
    const links = extractExternalLinks(html, articleUrl);
    const result = {
        category: getCategory(classificationText, breadcrumbs),
        department: department.slice(0, 200),
        state: state.slice(0, 100),
        vacancies: vacancies.slice(0, 200),
        qualification: qualification.slice(0, 2000),
        ageLimit: ageLimit.slice(0, 500),
        fee: fee.slice(0, 500),
        applicationStartDate,
        lastDate,
        examDate,
        ...links
    };
    return Object.fromEntries(Object.entries(result).filter(([key, value]) =>
        value && !(key === 'category' && value === 'Uncategorized')));
};

module.exports = { parseFreeJobAlertDetails };
