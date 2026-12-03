/** @jest-environment node */
jest.mock('server-only', () => ({}), { virtual: true });
const mockDistributedLimit = jest.fn();
const mockGetRemaining = jest.fn();
const mockRatelimit = jest.fn();
const mockSlidingWindow = jest.fn();
jest.mock('@upstash/ratelimit', () => ({ Ratelimit: Object.assign(jest.fn().mockImplementation(options => { mockRatelimit(options); return { limit: mockDistributedLimit, getRemaining: mockGetRemaining }; }),
    { slidingWindow: (...args) => mockSlidingWindow(...args) }) }));
jest.mock('@upstash/redis', () => ({ Redis: jest.fn() }));
let limit, extraction;
const env = { ...process.env };
beforeEach(() => {
    jest.resetModules(); jest.useFakeTimers(); jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
    mockDistributedLimit.mockReset(); mockGetRemaining.mockReset(); mockGetRemaining.mockResolvedValue({ remaining: 1, reset: 0, limit: 1 }); mockSlidingWindow.mockReset(); mockRatelimit.mockReset();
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
    mockDistributedLimit.mockResolvedValue({ success: true, reset: Date.now() + 1000 });
    expect(await limit('one@school.test')).toBeNull();
    expect(mockDistributedLimit).toHaveBeenLastCalledWith('one@school.test');
    expect(mockSlidingWindow).toHaveBeenCalledWith(30, '1 h');
    expect(mockRatelimit).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'talloc:finder-summary', analytics: false }));
    mockDistributedLimit.mockResolvedValue({ success: false, reset: Date.now() + 90000 });
    mockGetRemaining.mockResolvedValue({ remaining: 0, reset: Date.now() + 90000, limit: 30 });
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('90');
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

test('all accounts together may ask for 150 summaries an hour, and neither limit uses up the other', async () => {
    for (let i = 0; i < 150; i++) expect(await limit(`s${i % 10}@school.test`)).toBeNull();
    const response = await limit('fresh@school.test');
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ code: 'rateLimited', message: expect.stringContaining("The school has used this hour's summaries") });
    // Refusals from the school-wide limit do not use up an account's own allowance.
    for (let i = 0; i < 40; i++) await limit('fresh@school.test');
    jest.advanceTimersByTime(60 * 60 * 1000);
    for (let i = 0; i < 30; i++) expect(await limit('fresh@school.test')).toBeNull();
    // An account over its own limit is told about that limit, and is not counted against everyone.
    expect((await (await limit('fresh@school.test')).json()).message).toContain('30 summaries in the last hour');
    for (let i = 0; i < 120; i++) expect(await limit(`t${i % 10}@school.test`)).toBeNull();
    // Timetable reading keeps its own limits.
    expect(await extraction('fresh@school.test')).toBeNull();
});

test('the limit covers any rolling hour, not fixed clock hours', async () => {
    for (let i = 0; i < 30; i++) expect(await limit('one@school.test')).toBeNull();
    jest.advanceTimersByTime(59 * 60 * 1000);
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    jest.advanceTimersByTime(60 * 1000);
    expect(await limit('one@school.test')).toBeNull();
});

test('the overall limit is shared through Redis under its own prefix, checked before counting the account', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockResolvedValueOnce({ success: false, reset: Date.now() + 120000 });
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(await response.json()).toEqual({ code: 'rateLimited', message: expect.stringContaining('The school has used') });
    expect(mockSlidingWindow).toHaveBeenCalledWith(150, '1 h');
    expect(mockRatelimit).toHaveBeenCalledWith(expect.objectContaining({ prefix: 'talloc:finder-summary-all' }));
    // Only the school-wide count was taken; the account's was only looked at.
    expect(mockDistributedLimit.mock.calls).toEqual([['all-accounts']]);
    expect(mockGetRemaining).toHaveBeenCalledWith('one@school.test');
});

test('an account out of shared allowance is refused without counting against the school', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockGetRemaining.mockResolvedValue({ remaining: 0, reset: Date.now() + 300000, limit: 30 });
    const response = await limit('one@school.test');
    expect(response.headers.get('retry-after')).toBe('300');
    expect((await response.json()).message).toContain('30 summaries in the last hour');
    expect(mockDistributedLimit).not.toHaveBeenCalled();
});

test('one server counts at most 10,000 accounts at once', async () => {
    for (let i = 0; i < 10000; i++) await extraction(`s${i}@school.test`);
    const response = await extraction('new@school.test');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'busy', message: 'Reading uploads is busy. Please retry shortly.' });
    // Once their hour is up, their counts are let go.
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(await extraction('new@school.test')).toBeNull();
});
