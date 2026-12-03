/** @jest-environment node */
jest.mock('server-only', () => ({}), { virtual: true });
const mockDistributedLimit = jest.fn();
const mockRatelimit = jest.fn();
const mockFixedWindow = jest.fn();
jest.mock('@upstash/ratelimit', () => ({ Ratelimit: Object.assign(jest.fn().mockImplementation(options => { mockRatelimit(options); return { limit: mockDistributedLimit }; }),
    { fixedWindow: (...args) => mockFixedWindow(...args) }) }));
jest.mock('@upstash/redis', () => ({ Redis: jest.fn() }));
let limit, extraction;
const env = { ...process.env };
beforeEach(() => {
    jest.resetModules(); jest.useFakeTimers(); jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
    mockDistributedLimit.mockReset(); mockFixedWindow.mockReset(); mockRatelimit.mockReset();
    limit = require('@/lib/security/summaryRateLimit').checkSummaryRateLimit;
    extraction = require('@/lib/security/extractionRateLimit').checkExtractionRateLimit;
});
afterEach(() => { jest.useRealTimers(); process.env = { ...env }; });

test('without Redis, each account may ask for 30 summaries an hour, counted apart from timetable reading', async () => {
    for (let i = 0; i < 30; i++) expect(await limit('one@school.test')).toBeNull();
    const response = await limit('ONE@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('3600');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code: 'rateLimited', message: expect.stringContaining('30 summaries in the last hour') });
    // Another account, and the same account's timetable reading, are unaffected.
    expect(await limit('two@school.test')).toBeNull();
    expect(await extraction('one@school.test')).toBeNull();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(await limit('one@school.test')).toBeNull();
});

test('uses the shared hourly limit under its own prefix when Redis is configured', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockResolvedValue({ success: false, reset: Date.now() + 90000 });
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('90');
    expect(mockDistributedLimit).toHaveBeenCalledWith('one@school.test');
    expect(mockFixedWindow).toHaveBeenCalledWith(30, '1 h');
    expect(mockRatelimit).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'talloc:finder-summary', analytics: false }));
    await extraction('one@school.test');
    expect(mockRatelimit).toHaveBeenLastCalledWith(expect.objectContaining({ prefix: 'talloc:timetable-extract' }));
});

test('a Redis outage keeps the local limit and says so in the log', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockRejectedValue(new Error('Offline'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 30; i++) expect(await limit('one@school.test')).toBeNull();
    expect((await limit('one@school.test')).status).toBe(429);
    expect(warn).toHaveBeenCalledWith('Finder summary limiter is using its local fallback.');
    warn.mockRestore();
});

test('all accounts together may ask for 150 summaries an hour, checked after each account\'s own limit', async () => {
    for (let i = 0; i < 150; i++) expect(await limit(`s${i % 10}@school.test`)).toBeNull();
    const response = await limit('fresh@school.test');
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ code: 'rateLimited', message: expect.stringContaining('The school has used this hour\'s summaries') });
    // An account over its own limit is told about that limit, and is not counted against everyone.
    for (let i = 0; i < 15; i++) await limit('s0@school.test');
    expect((await (await limit('s0@school.test')).json()).message).toContain('30 summaries in the last hour');
    // Timetable reading keeps its own limits.
    expect(await extraction('fresh@school.test')).toBeNull();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(await limit('fresh@school.test')).toBeNull();
});

test('the overall limit is shared through Redis under its own prefix', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockResolvedValueOnce({ success: true, reset: Date.now() + 1000 }).mockResolvedValueOnce({ success: false, reset: Date.now() + 120000 });
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(mockFixedWindow).toHaveBeenCalledWith(150, '1 h');
    expect(mockRatelimit).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'talloc:finder-summary-all' }));
    expect(mockDistributedLimit).toHaveBeenLastCalledWith('all-accounts');
});

test('one server counts at most 10,000 accounts at once', async () => {
    for (let i = 0; i < 10000; i++) await limit(`s${i}@school.test`);
    const response = await limit('new@school.test');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'busy', message: 'Summaries are busy. Please retry shortly.' });
    // Once their hour is up, their counts are let go.
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(await limit('new@school.test')).toBeNull();
});
