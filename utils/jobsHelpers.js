const crypto = require('crypto');
const net = require('net');

const INDIA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const getIndiaDate = (date = new Date()) => INDIA_DATE_FORMATTER.format(date);

const isValidDateOnly = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const getDedupeHash = (sourceUrl, title) => crypto
    .createHash('sha256')
    .update(`${String(sourceUrl || '').trim().toLowerCase()}\n${String(title || '').trim().toLowerCase()}`)
    .digest('hex');

const createPinnedLookup = (hostname, address, family, dnsLookup) =>
    (requestedHostname, options, callback) => {
        const done = typeof options === 'function' ? options : callback;
        const lookupOptions = typeof options === 'function' ? {} : options || {};
        if (requestedHostname === hostname) {
            if (lookupOptions.all) return done(null, [{ address, family }]);
            return done(null, address, family);
        }
        return dnsLookup(requestedHostname, lookupOptions, done);
    };

const isPrivateIp = (address) => {
    const family = net.isIP(address);
    if (family === 4) {
        const [a, b] = address.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    if (family === 6) {
        const normalized = address.toLowerCase();
        const mappedIpv4 = normalized.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
        if (mappedIpv4) return isPrivateIp(mappedIpv4[1]);
        return normalized === '::' || normalized === '::1' ||
            normalized.startsWith('fc') || normalized.startsWith('fd') ||
            normalized.startsWith('fe8') || normalized.startsWith('fe9') ||
            normalized.startsWith('fea') || normalized.startsWith('feb') ||
            normalized.startsWith('2001:db8:');
    }
    return true;
};

const validateExternalHttpsUrl = (value) => {
    let url;
    try {
        url = new URL(String(value || '').trim());
    } catch {
        throw Object.assign(new Error('A valid HTTPS URL is required.'), { status: 400 });
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
        throw Object.assign(new Error('Only public HTTPS URLs without embedded credentials are permitted.'), { status: 400 });
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (hostname === 'localhost' || hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') || net.isIP(hostname) && isPrivateIp(hostname)) {
        throw Object.assign(new Error('The URL must point to a public host.'), { status: 400 });
    }
    return url.href;
};

const stripMarkup = (value) => String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 5000);

module.exports = {
    getIndiaDate,
    isValidDateOnly,
    getDedupeHash,
    createPinnedLookup,
    isPrivateIp,
    validateExternalHttpsUrl,
    stripMarkup
};
