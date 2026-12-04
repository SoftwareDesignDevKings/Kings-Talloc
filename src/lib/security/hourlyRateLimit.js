import 'server-only';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const WINDOW = 60 * 60 * 1000;
// A bound on the accounts one server counts, so the local map cannot grow without limit.
const MAX_ACCOUNTS = 10000;

/**
 * A per-account limit over any rolling hour for a paid model call. As with availability,
 * a bounded local count always applies, and Upstash shares the count across servers
 * when KV_* is set. Returns `check(email)`: null when allowed, otherwise the response to
 * send. `check.peek(email)` answers the same without counting anything. `tooMany` is
 * what staff read at the limit; `busy` when this server is counting too many accounts;
 * `name` labels the fallback warning in the logs.
 */
export function hourlyRateLimit({ limit, prefix, tooMany, busy, name }) {
    // Each account's allowed calls in the last hour, oldest first.
    const accounts = new Map();
    let distributed;
    const refuse = retryAfter => Response.json({ code: 'rateLimited', message: tooMany },
        { status: 429, headers: { 'Retry-After': String(Math.max(1, retryAfter)), 'Cache-Control': 'no-store' } });
    const shared = () => {
        if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
        // A sliding window, so no rolling hour ever allows more than the limit, as the message says.
        return (distributed ||= new Ratelimit({ redis: new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN }),
            limiter: Ratelimit.slidingWindow(limit, '1 h'), prefix, analytics: false }));
    };
    const recent = (key, now) => (accounts.get(key) || []).filter(time => time > now - WINDOW);
    const refuseLocal = (times, now) => refuse(Math.ceil((times[0] + WINDOW - now) / 1000));

    const check = async email => {
        const now = Date.now(), key = email.toLowerCase();
        for (const [account, times] of accounts) if (!times.some(time => time > now - WINDOW)) accounts.delete(account);
        if (!accounts.has(key) && accounts.size >= MAX_ACCOUNTS) return Response.json({ code: 'busy', message: busy }, { status: 503 });
        const times = recent(key, now);
        if (times.length >= limit) { accounts.set(key, times); return refuseLocal(times, now); }
        accounts.set(key, [...times, now]);
        const limiter = shared();
        if (limiter) {
            try {
                const result = await limiter.limit(key);
                if (!result.success) return refuse(Math.ceil((result.reset - now) / 1000));
            } catch {
                // The local count still applies, so a Redis outage neither blocks staff nor lifts the cap on one instance.
                console.warn(`${name} limiter is using its local fallback.`);
            }
        }
        return null;
    };
    check.peek = async email => {
        const now = Date.now(), key = email.toLowerCase();
        const times = recent(key, now);
        if (times.length >= limit) return refuseLocal(times, now);
        const limiter = shared();
        if (limiter) {
            try {
                const { remaining, reset } = await limiter.getRemaining(key);
                if (remaining <= 0) return refuse(Math.ceil((reset - now) / 1000));
            } catch { /* The real check that follows logs the fallback. */ }
        }
        return null;
    };
    return check;
}
