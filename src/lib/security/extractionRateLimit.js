import 'server-only';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const LIMIT = 20, WINDOW = 60 * 60 * 1000;
const accounts = new Map();
let distributed;
const tooMany = retryAfter => Response.json({ code: 'rateLimited', message: `You have read ${LIMIT} timetable files in the last hour. Wait a while and try again, or enter this one by hand.` },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, retryAfter)), 'Cache-Control': 'no-store' } });

// Per account, only for reading timetable uploads: each one is a paid model call.
// As with availability, a bounded local count applies when Redis is not configured or fails.
export async function checkExtractionRateLimit(email) {
    const now = Date.now(), key = email.toLowerCase();
    for (const [account, state] of accounts) if (state.reset <= now) accounts.delete(account);
    if (!accounts.has(key) && accounts.size >= 10000) return Response.json({ code: 'busy', message: 'Reading uploads is busy. Please retry shortly.' }, { status: 503 });
    const state = accounts.get(key) || { count: 0, reset: now + WINDOW };
    accounts.set(key, state);
    if (++state.count > LIMIT) return tooMany(Math.ceil((state.reset - now) / 1000));
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
        distributed ||= new Ratelimit({ redis: new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN }),
            limiter: Ratelimit.fixedWindow(LIMIT, '1 h'), prefix: 'talloc:timetable-extract', analytics: false });
        try {
            const result = await distributed.limit(key);
            if (!result.success) return tooMany(Math.ceil((result.reset - now) / 1000));
        } catch {
            // The local count still applies, so a Redis outage neither blocks staff nor lifts the cap on one instance.
            console.warn('Timetable upload limiter is using its local fallback.');
        }
    }
    return null;
}
