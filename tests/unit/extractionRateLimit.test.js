/** @jest-environment node */
jest.mock('server-only', () => ({}), { virtual: true });
const mockDistributedLimit = jest.fn();
const mockGetRemaining = jest.fn();
const mockSlidingWindow = jest.fn();
jest.mock('@upstash/ratelimit', () => ({ Ratelimit: Object.assign(jest.fn().mockImplementation(() => ({ limit: mockDistributedLimit, getRemaining: mockGetRemaining })), { slidingWindow: (...args) => mockSlidingWindow(...args) }) }));
jest.mock('@upstash/redis', () => ({ Redis: jest.fn() }));
let limit;
const env = { ...process.env };
beforeEach(() => {
    jest.resetModules(); jest.useFakeTimers(); jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
    mockDistributedLimit.mockReset(); mockGetRemaining.mockReset(); mockGetRemaining.mockResolvedValue({ remaining: 1, reset: 0, limit: 1 }); mockSlidingWindow.mockReset();
    limit = require('@/lib/security/extractionRateLimit').checkExtractionRateLimit;
});
afterEach(() => { jest.useRealTimers(); process.env = { ...env }; });

test('without Redis, each account may read 20 files an hour, counted on this server', async () => {
    for (let i = 0; i < 20; i++) expect(await limit('one@school.test')).toBeNull();
    const response = await limit('ONE@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('3600');
    expect(await response.json()).toEqual({ code: 'rateLimited', message: expect.stringContaining('20 timetable files in the last hour') });
    expect(await limit('two@school.test')).toBeNull();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(await limit('one@school.test')).toBeNull();
});

test('uses the shared hourly limit when Redis is configured', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockResolvedValue({ success: false, reset: Date.now() + 90000 });
    const response = await limit('one@school.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('90');
    expect(mockDistributedLimit).toHaveBeenCalledWith('one@school.test');
    expect(mockSlidingWindow).toHaveBeenCalledWith(20, '1 h');
});

test('a Redis outage keeps the local limit', async () => {
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'dummy';
    mockDistributedLimit.mockRejectedValue(new Error('Offline'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 20; i++) expect(await limit('one@school.test')).toBeNull();
    expect((await limit('one@school.test')).status).toBe(429);
    console.warn.mockRestore();
});
