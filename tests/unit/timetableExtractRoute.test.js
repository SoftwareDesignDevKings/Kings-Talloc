/** @jest-environment node */
const mockDocs = new Map();
const mockWrites = [];
const mockRef = (collection, id) => {
    const path = `${collection}/${id}`;
    return {
        id, path,
        get: async () => ({ id, exists: mockDocs.has(path), data: () => mockDocs.get(path) }),
        set: async () => mockWrites.push(['set', path]), update: async () => mockWrites.push(['update', path]), delete: async () => mockWrites.push(['delete', path]),
    };
};
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/firestore/firestoreAdmin', () => ({
    adminDb: {
        collection: name => ({ doc: id => mockRef(name, id), add: async () => mockWrites.push(['add', name]) }),
        runTransaction: async () => mockWrites.push(['transaction']),
        batch: () => { mockWrites.push(['batch']); return { set: () => {}, commit: async () => {} }; },
    },
}));
// The real role check runs; only the session and the account behind it are faked.
jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }));
jest.mock('@/lib/security/authConfig', () => ({ authOptions: {} }));
jest.mock('@/lib/security/accountState', () => ({ getCachedCurrentAccount: jest.fn() }));
jest.mock('@/lib/security/extractionRateLimit', () => ({ checkExtractionRateLimit: jest.fn() }));
// The model call is replaced; its module's own tests cover the SDK.
jest.mock('@/lib/schools/timetableExtraction', () => ({
    ...jest.requireActual('@/lib/schools/timetableExtraction'),
    extractTimetable: jest.fn(),
}));

const { getServerSession } = require('next-auth/next');
const { getCachedCurrentAccount } = require('@/lib/security/accountState');
const { checkExtractionRateLimit } = require('@/lib/security/extractionRateLimit');
const { ExtractionError, extractTimetable } = require('@/lib/schools/timetableExtraction');
const { POST } = require('@/app/api/timetables/extract/route');

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const period = (label, start, end) => ({ label, start, end });
const signIn = (defaultRole, userRoles = []) => {
    const email = `${defaultRole}@school.test`;
    getServerSession.mockResolvedValue({ user: { email } });
    getCachedCurrentAccount.mockResolvedValue({ email, defaultRole, userRoles, profileId: email, authVersion: '' });
};
const upload = async ({ schoolId = 'partner', studentName = 'Jo Smith', file = new File([PNG], 'jo.png', { type: 'image/png' }), origin = 'http://localhost', headers = {}, signal } = {}) => {
    const form = new FormData();
    if (schoolId !== null) form.append('schoolId', schoolId);
    if (studentName !== null) form.append('studentName', studentName);
    if (file !== null) form.append('file', file);
    // Encoded up front so the request carries a Content-Length, as a browser's does.
    const encoded = new Response(form);
    const body = new Uint8Array(await encoded.arrayBuffer());
    const sized = { 'content-type': encoded.headers.get('content-type'), 'content-length': String(body.length) };
    const all = Object.fromEntries(Object.entries({ ...sized, ...(origin && { origin }), ...headers }).filter(([, value]) => value !== null));
    return POST(new Request('http://localhost/api/timetables/extract', { method: 'POST', body, headers: all, signal }));
};
const days = { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [] };
const answer = { name: 'Smith, Jo', yearLevel: 10, distinguishesWeeks: true,
    weeks: { A: { ...days, monday: [{ period: 'period 1', kind: 'study', label: 'Private Study' }] }, B: { ...days, friday: [{ period: 'Period 7', kind: 'class', label: 'Maths' }] } },
    unmapped: [], otherStudents: ['Ana Lee'], notes: ['Week B was hard to read.'] };

const env = { ...process.env };
beforeEach(() => {
    mockDocs.clear();
    mockWrites.length = 0;
    jest.clearAllMocks();
    process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
    mockDocs.set('schools/partner', { name: 'Partner High', calendarId: 'cal', bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } });
    mockDocs.set('schools/empty', { name: 'No Bells High', calendarId: 'cal', bellTimes: { periods: [], weekdays: {} } });
    checkExtractionRateLimit.mockResolvedValue(null);
    extractTimetable.mockResolvedValue(answer);
    signIn('teacher');
});
afterEach(() => { process.env = { ...env }; });

test.each([['tutor'], ['coach'], ['student'], ['coach', ['tutor']]])('a %s cannot read uploads', async (role, extraRoles = []) => {
    signIn(role, extraRoles);
    expect((await upload()).status).toBe(403);
    expect(extractTimetable).not.toHaveBeenCalled();
});

test('signed-out people cannot read uploads', async () => {
    getServerSession.mockResolvedValue(null);
    expect((await upload()).status).toBe(401);
    expect(extractTimetable).not.toHaveBeenCalled();
});

test('a cross-site request is refused before the file is read', async () => {
    expect((await upload({ origin: 'https://elsewhere.test' })).status).toBe(403);
    expect(extractTimetable).not.toHaveBeenCalled();
    expect(checkExtractionRateLimit).not.toHaveBeenCalled();
});

test('without an API key the route says reading is not set up, and nothing is counted', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const response = await upload();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'notConfigured', message: 'Reading uploaded timetables is not set up yet. Enter the timetable by hand for now.' });
    expect(checkExtractionRateLimit).not.toHaveBeenCalled();
    expect(extractTimetable).not.toHaveBeenCalled();
});

test.each([['teacher', []], ['admin', []], ['student', ['teacher']]])('a %s with %j gets what was read, checked against the school, and nothing is stored', async (role, extraRoles) => {
    signIn(role, extraRoles);
    const response = await upload();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
        name: 'Smith, Jo', yearLevel: 10, singleWeek: false,
        entries: [{ week: 'A', day: 'monday', period: 'Period 1', kind: 'study', label: 'Private Study' }],
        unmapped: [{ text: 'Week B, Friday, Period 7, Maths', reason: 'Not a Friday period at this school.' }],
        otherStudents: ['Ana Lee'], notes: ['Week B was hard to read.'],
    });
    const [school, file, options] = extractTimetable.mock.calls[0];
    expect(school).toMatchObject({ id: 'partner', name: 'Partner High' });
    expect(file).toEqual({ kind: 'image', mediaType: 'image/png', data: Buffer.from(PNG).toString('base64') });
    expect(options).toEqual({ studentName: 'Jo Smith', signal: expect.any(AbortSignal) });
    expect(checkExtractionRateLimit).toHaveBeenCalledWith(`${role}@school.test`);
    expect(mockWrites).toEqual([]);
});

test.each([
    ['  Jo   Smith  ', 'Jo Smith'],
    ['jo.smith@school.test', null],
    ['', null],
    [null, null],
    ['x'.repeat(300), 'x'.repeat(120)],
])('the student name %j reaches the reader as %j: a bounded name, never an email', async (sent, expected) => {
    await upload({ studentName: sent });
    expect(extractTimetable.mock.calls[0][2].studentName).toBe(expected);
    expect(JSON.stringify(extractTimetable.mock.calls[0])).not.toContain('@');
});

test('a browser that goes away gets nothing back and nothing is logged', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const browser = new AbortController();
    extractTimetable.mockImplementation(async (school, file, { signal }) => {
        browser.abort();
        expect(signal.aborted).toBe(true);
        throw new ExtractionError('The request was cancelled.', 499, 'cancelled');
    });
    expect((await upload({ signal: browser.signal })).status).toBe(499);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
});

test('text files are read as text', async () => {
    await upload({ file: new File(['Period,Monday\nP1,Study'], 'jo.csv', { type: 'text/csv' }) });
    expect(extractTimetable.mock.calls[0][1]).toEqual({ kind: 'text', mediaType: 'text/plain', data: 'Period,Monday\nP1,Study' });
});

test.each([
    [{ file: new File(['GIF89a'], 'jo.gif', { type: 'image/gif' }) }, 415, 'badType'],
    [{ file: new File(['%PDF-1.7'], 'jo.png', { type: 'image/png' }) }, 415, 'badType'],
    [{ file: new File(['PK\u0003\u0004'], 'jo.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) }, 415, 'badType'],
    [{ file: new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }) }, 413, 'tooLarge'],
    [{ headers: { 'content-length': String(6 * 1024 * 1024) } }, 413, 'tooLarge'],
    [{ headers: { 'content-length': null } }, 411, 'lengthRequired'],
    [{ file: null }, 400, undefined],
    [{ schoolId: '../users' }, 400, undefined],
    [{ schoolId: 'missing' }, 404, undefined],
    [{ schoolId: 'empty' }, 409, 'noBellTimes'],
])('a bad request is refused before anything is sent or counted %#', async (options, status, code) => {
    const response = await upload(options);
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
    expect(extractTimetable).not.toHaveBeenCalled();
    expect(checkExtractionRateLimit).not.toHaveBeenCalled();
    expect(mockWrites).toEqual([]);
});

test('the hourly limit stops the read before the model is called', async () => {
    checkExtractionRateLimit.mockResolvedValue(Response.json({ code: 'rateLimited', message: 'Wait a while.' }, { status: 429 }));
    const response = await upload();
    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('rateLimited');
    expect(extractTimetable).not.toHaveBeenCalled();
});

test('a reading failure reaches staff as its friendly message and code', async () => {
    extractTimetable.mockRejectedValue(new ExtractionError('Reading uploads is busy right now.', 503, 'busy'));
    const response = await upload();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'busy', message: 'Reading uploads is busy right now.' });
});

test('an unexpected failure is logged without the file or names, and reported generally', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    extractTimetable.mockRejectedValue(new TypeError('Jo Smith broke something'));
    const response = await upload();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ code: 'failed', message: 'This file could not be read. Please try again.' });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Jo Smith/);
    log.mockRestore();
});

test('a file with other students but not this one comes back with nothing to fill and their names, not an error', async () => {
    extractTimetable.mockResolvedValue({ ...answer, name: null, weeks: { A: days, B: days }, otherStudents: ['Ana Lee', 'Ben Ng'], notes: [] });
    const response = await upload();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: null, entries: [], otherStudents: ['Ana Lee', 'Ben Ng'] });
});
