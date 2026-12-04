import 'server-only';
import { FINDER_LIMITS } from '@/lib/schools/freeTimeFinder';

/*
 * Each student's weakest syllabus topics from Kings Track, the school's results app
 * (Gradeo exam results), for the Free Time Finder. Server only and read only, and
 * off until both KINGS_TRACK_API_URL and KINGS_TRACK_API_KEY are set. The answer is
 * untrusted: only the students asked about are kept, text is bounded with control,
 * format, unassigned, private-use, filler and variation characters taken out and
 * stacked accents cut short, numbers are kept in range, and a question link is kept
 * only for a host listed in KINGS_TRACK_LINK_HOSTS. The key is never logged or
 * returned; logs carry counts, times and the kind of failure only.
 */

export const STUDY_FOCUS_LIMITS = {
    // One request covers everyone the finder compares at once.
    emails: FINDER_LIMITS.students, topics: 5, questions: 2, outcomes: 8, text: 120, part: 20, outcome: 20, link: 500,
    // Students Kings Track did not know are asked about again sooner, as they may be added there.
    bytes: 512 * 1024, timeoutMs: 8000, cacheMs: 10 * 60 * 1000, unknownCacheMs: 60 * 1000, cacheEntries: 2000,
};
const PATH = '/api/integrations/study-focus';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const CONFIDENCE = ['low', 'medium', 'high'];
// Characters that could hide or reorder text on the page: control and format characters (zero-width,
// bidirectional, tag characters), unassigned, private-use and lone surrogate code points, line and paragraph separators,
// Hangul fillers, the combining grapheme joiner and variation selectors.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\u034f\u180b-\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;
// Three or more combining marks in a row (stacked "zalgo" text) are cut to two.
const STACKED = /(\p{M}{2})\p{M}+/gu;
const hasHidden = value => value.replace(HIDDEN, '') !== value;
// A key is sent as a header, so only printable ASCII is accepted.
const KEY_CHARACTERS = /^[\x21-\x7e]+$/;

/**
 * Why a read failed: `notConfigured`, `unavailable` (network, or any other status),
 * `timeout`, `rejected` (401 or 403: the key), `invalid` (too big, not JSON or the
 * wrong shape) or `cancelled` (the browser went away). Never carries the body.
 */
export class StudyFocusError extends Error {
    constructor(kind, status = null) {
        super(`Study focus ${kind}`);
        Object.assign(this, { kind, status });
    }
}

let warned = false;
/**
 * The endpoint and key, or null when not set up. The address must be https (http
 * only for localhost or 127.0.0.1), with no user name, password, query or fragment;
 * anything else is treated as not set up, with one warning that carries no values.
 */
export function studyFocusEndpoint(env = process.env) {
    const base = (env.KINGS_TRACK_API_URL || '').trim();
    const key = (env.KINGS_TRACK_API_KEY || '').trim();
    if (!base || !key) return null;
    let url = null;
    try { url = new URL(base); } catch { /* checked below */ }
    const usable = url && !/[?#]/.test(base) && !url.username && !url.password && KEY_CHARACTERS.test(key)
        && (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)));
    if (!usable) {
        if (!warned) console.warn('Kings Track is not used: KINGS_TRACK_API_URL must be an https address with no credentials, query or fragment, and KINGS_TRACK_API_KEY printable characters only.');
        warned = true;
        return null;
    }
    return { url: `${url.origin}${url.pathname.replace(/\/+$/, '')}${PATH}`, key };
}
export const studyFocusConfigured = () => Boolean(studyFocusEndpoint());

// Text as staff will read it: hidden characters gone, spaces collapsed, at most `max`
// characters, and nothing holding an @ (an email, or something posing as one).
const text = (value, max) => {
    if (typeof value !== 'string' || value.length > max * 20) return null;
    const clean = value.replace(HIDDEN, ' ').replace(STACKED, '$1').replace(/\s+/g, ' ').trim();
    if (!clean || clean.includes('@')) return null;
    return Array.from(clean).slice(0, max).join('').trim();
};
const number = (value, min, max) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null);
const whole = (value, min, max) => (number(value, min, max) === null ? null : Math.round(number(value, min, max)));
const instant = value => (typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null);
const list = value => (Array.isArray(value) ? value : []);
/**
 * The hosts question links may point to, from KINGS_TRACK_LINK_HOSTS (comma-separated
 * host names, matched exactly). None are assumed: when it is empty no link is kept.
 */
export const linkHostsSetting = (env = process.env) => (env.KINGS_TRACK_LINK_HOSTS || '').split(',')
    .map(host => host.trim().toLowerCase()).filter(Boolean);
// Only plain https links to a listed host on the default port, which open in a new tab;
// anything else (javascript:, http:, data:, a user name, another host or port) is dropped.
const link = (value, hosts) => {
    if (typeof value !== 'string' || value.length > STUDY_FOCUS_LIMITS.link || value.includes('@') || hasHidden(value) || /\s/.test(value)) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && url.port === '' && hosts.includes(url.hostname)
            && url.href.length <= STUDY_FOCUS_LIMITS.link ? url.href : null;
    } catch {
        return null;
    }
};

const cleanQuestion = (raw, hosts) => {
    const question = text(raw?.question, STUDY_FOCUS_LIMITS.text);
    if (!question) return null;
    const marksAvailable = number(raw.marks_available, 0, 1000);
    const outcomes = [...new Set(list(raw.outcomes).map(code => text(code, STUDY_FOCUS_LIMITS.outcome + 1))
        .filter(code => code && code.length <= STUDY_FOCUS_LIMITS.outcome))].slice(0, STUDY_FOCUS_LIMITS.outcomes);
    return {
        exam: text(raw.exam, STUDY_FOCUS_LIMITS.text), question, part: text(raw.part, STUDY_FOCUS_LIMITS.part),
        mark: number(raw.mark, 0, marksAvailable ?? 1000), marksAvailable, outcomes, link: link(raw.link, hosts),
    };
};

const cleanTopic = (raw, hosts) => {
    const topic = text(raw?.topic, STUDY_FOCUS_LIMITS.text);
    if (!topic) return null;
    const band = whole(raw.predicted_band, -Infinity, Infinity);
    return {
        topic, syllabus: text(raw.syllabus, STUDY_FOCUS_LIMITS.text),
        scorePct: number(raw.score_pct, 0, 100),
        predictedBand: band >= 1 && band <= 6 ? band : null,
        // Unknown confidence is read as low, so it is never shown as stronger evidence than it is.
        confidence: CONFIDENCE.includes(raw.confidence) ? raw.confidence : 'low',
        examCount: whole(raw.exam_count, 0, 10000), partCount: whole(raw.part_count, 0, 10000), marksAvailable: number(raw.marks_available, 0, 10000),
        questions: list(raw.questions).slice(0, 50).map(item => cleanQuestion(item, hosts)).filter(Boolean).slice(0, STUDY_FOCUS_LIMITS.questions),
    };
};

// Kings Track sends the weakest first; that order is kept, and a repeated topic is kept once.
const cleanTopics = (raw, hosts) => {
    const seen = new Set();
    return list(raw).slice(0, 50).map(item => cleanTopic(item, hosts)).filter(item => {
        const key = `${item?.topic}|${item?.syllabus}`.toLowerCase();
        if (!item || seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, STUDY_FOCUS_LIMITS.topics);
};

const normalise = emails => [...new Set(list(emails).filter(email => typeof email === 'string').map(email => email.trim().toLowerCase()).filter(Boolean))];

/**
 * Kings Track's answer reduced to what the page may show, keyed by email: only the
 * emails asked about, each `{ topics, lastResultAt }`, plus `unmatched` (asked about
 * but not returned) and `generatedAt`. Unknown fields are ignored. `linkHosts`: the
 * hosts a question link may point to. Throws a StudyFocusError (`invalid`) when the
 * answer is not the expected shape at all.
 */
export function cleanStudyFocus(raw, requestedEmails, { linkHosts = linkHostsSetting() } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.students)) throw new StudyFocusError('invalid');
    const requested = new Set(normalise(requestedEmails));
    const students = new Map();
    for (const entry of raw.students) {
        const email = typeof entry?.email === 'string' ? entry.email.trim().toLowerCase() : '';
        if (!requested.has(email) || students.has(email)) continue;
        students.set(email, { topics: cleanTopics(entry.topics, linkHosts), lastResultAt: instant(entry.last_result_at) });
    }
    return {
        students: Object.fromEntries(students),
        unmatched: [...requested].filter(email => !students.has(email)).sort(),
        generatedAt: instant(raw.generated_at),
    };
}

// Per email: `{ value, generatedAt, expires }`, where a null value means Kings Track did not know them
// (kept for a minute only).
// Only successful answers are kept; the oldest entry goes first past the cap.
const cache = new Map();
const cached = (email, now) => {
    const hit = cache.get(email);
    if (hit && hit.expires <= now) cache.delete(email);
    return hit && hit.expires > now ? hit : null;
};
const remember = (email, value, generatedAt, now) => {
    cache.delete(email);
    cache.set(email, { value, generatedAt, expires: now + (value ? STUDY_FOCUS_LIMITS.cacheMs : STUDY_FOCUS_LIMITS.unknownCacheMs) });
    while (cache.size > STUDY_FOCUS_LIMITS.cacheEntries) cache.delete(cache.keys().next().value);
};
/** The emails a read would have to ask Kings Track about, as they are not cached. */
export const uncachedEmails = (emails, now = Date.now()) => normalise(emails).filter(email => !cached(email, now));
/** For tests. */
export const clearStudyFocusCache = () => cache.clear();

// Reads at most `max` bytes of the body, so a huge answer is refused without being held whole.
const readCapped = async (response, max) => {
    if (Number(response.headers.get('content-length')) > max) throw new StudyFocusError('invalid');
    if (!response.body?.getReader) {
        const body = await response.text();
        if (Buffer.byteLength(body) > max) throw new StudyFocusError('invalid');
        return body;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) {
            reader.cancel().catch(() => {});
            throw new StudyFocusError('invalid');
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
};

// One POST, never retried and never redirected.
const ask = async ({ url, key }, emails, signal) => {
    const started = Date.now();
    const timeout = AbortSignal.timeout(STUDY_FOCUS_LIMITS.timeoutMs);
    const stop = signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout;
    try {
        const response = await fetch(url, {
            method: 'POST', cache: 'no-store', redirect: 'error', signal: stop,
            headers: { 'Content-Type': 'application/json', 'X-Integration-Key': key }, body: JSON.stringify({ emails }),
        });
        if (response.status !== 200) {
            response.body?.cancel?.().catch?.(() => {});
            throw new StudyFocusError([401, 403].includes(response.status) ? 'rejected' : 'unavailable', response.status);
        }
        let raw;
        try { raw = JSON.parse(await readCapped(response, STUDY_FOCUS_LIMITS.bytes)); } catch (error) {
            if (error instanceof StudyFocusError || !(error instanceof SyntaxError)) throw error;
            throw new StudyFocusError('invalid');
        }
        const result = cleanStudyFocus(raw, emails);
        console.info('Study focus', { requested: emails.length, matched: Object.keys(result.students).length, ms: Date.now() - started });
        return result;
    } catch (error) {
        const failure = error instanceof StudyFocusError ? error
            : new StudyFocusError(signal?.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'unavailable');
        if (failure.kind !== 'cancelled') {
            console.warn('Study focus failed', { kind: failure.kind, ...(failure.status && { status: failure.status }), requested: emails.length, ms: Date.now() - started });
        }
        throw failure;
    }
};

/**
 * Up to the finder's student cap of weakest topics, `{ students: { [email]: { topics, lastResultAt } },
 * unmatched, generatedAt }`. Answers from the last 10 minutes are reused and only
 * the rest are asked for, in one request with an 8 second limit. Any failure is a
 * StudyFocusError; nothing else is thrown. `signal` is the browser request's.
 */
export async function readStudyFocus(emails, { signal } = {}) {
    try {
        const endpoint = studyFocusEndpoint();
        if (!endpoint) throw new StudyFocusError('notConfigured');
        const wanted = normalise(emails);
        if (wanted.length > STUDY_FOCUS_LIMITS.emails) throw new StudyFocusError('invalid');
        const now = Date.now();
        const found = new Map(wanted.map(email => [email, cached(email, now)]).filter(([, hit]) => hit));
        const missing = wanted.filter(email => !found.has(email));
        if (missing.length) {
            const fresh = await ask(endpoint, missing, signal);
            const done = Date.now();
            missing.forEach(email => {
                const value = fresh.students[email] || null;
                remember(email, value, fresh.generatedAt, done);
                found.set(email, { value, generatedAt: fresh.generatedAt });
            });
        }
        const hits = wanted.map(email => [email, found.get(email)]);
        const times = hits.map(([, hit]) => hit?.generatedAt).filter(Boolean).sort();
        return {
            students: Object.fromEntries(hits.filter(([, hit]) => hit?.value).map(([email, hit]) => [email, hit.value])),
            unmatched: hits.filter(([, hit]) => !hit?.value).map(([email]) => email).sort(),
            // The oldest answer used, so the page never suggests the results are newer than they are.
            generatedAt: times[0] || null,
        };
    } catch (error) {
        if (error instanceof StudyFocusError) throw error;
        console.warn('Study focus failed', { kind: 'unavailable' });
        throw new StudyFocusError('unavailable');
    }
}
