import 'server-only';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const WINDOW = 60 * 60 * 1000;
// A bound on the accounts one server counts, so the local map cannot grow without limit.
const MAX_ACCOUNTS = 10000;

/**
 * A per-account hourly limit for a paid model call. As with availability, a bounded
 * local count always applies, and Upstash shares the count across servers when KV_*
 * is set. Returns `check(email)`: null when allowed, otherwise the response to send.
 * `tooMany` is what staff read at the limit; `busy` when this server is counting too
 * many accounts; `name` labels the fallback warning in the logs.
 */
export function hourlyRateLimit({ limit, prefix, tooMany, busy, name }) {
    const accounts = new Map();
    let distributed;
    const refuse = retryAfter => Response.json({ code: 'rateLimited', message: tooMany },
        { status: 429, headers: { 'Retry-After': String(Math.max(1, retryAfter)), 'Cache-Control': 'no-store' } });
    return async email => {
        const now = Date.now(), key = email.toLowerCase();
        for (const [account, state] of accounts) if (state.reset <= now) accounts.delete(account);
        if (!accounts.has(key) && accounts.size >= MAX_ACCOUNTS) return Response.json({ code: 'busy', message: busy }, { status: 503 });
        const state = accounts.get(key) || { count: 0, reset: now + WINDOW };
        accounts.set(key, state);
        if (++state.count > limit) return refuse(Math.ceil((state.reset - now) / 1000));
        if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
            distributed ||= new Ratelimit({ redis: new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN }),
                limiter: Ratelimit.fixedWindow(limit, '1 h'), prefix, analytics: false });
            try {
                const result = await distributed.limit(key);
                if (!result.success) return refuse(Math.ceil((result.reset - now) / 1000));
            } catch {
                // The local count still applies, so a Redis outage neither blocks staff nor lifts the cap on one instance.
                console.warn(`${name} limiter is using its local fallback.`);
            }
        }
        return null;
    };
}
