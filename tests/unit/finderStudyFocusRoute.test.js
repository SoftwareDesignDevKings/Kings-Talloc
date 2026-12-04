/** @jest-environment node */
// The real route, finder, plan and Kings Track reader run; Firestore, the session and
// fetch are fakes, so nothing here reaches Kings Track or Anthropic.
const mockDocs = new Map();
const mockWrites = [];
const mockCompare = (value, op, expected) => {
    const [a, b] = [value instanceof Date ? +value : value, expected instanceof Date ? +expected : expected];
    return { '==': a === b, in: expected.includes?.(value), '>=': a >= b, '<': a < b }[op];
};
const mockWrite = name => () => { mockWrites.push(name); };
const mockQuery = (collection, filters = [], max = Infinity) => ({
    doc: () => ({ set: mockWrite('set'), update: mockWrite('update'), delete: mockWrite('delete') }),
    add: mockWrite('add'),
    where: (field, op, value) => mockQuery(collection, [...filters, [field, op, value]], max),
    limit: count => mockQuery(collection, filters, count),
    get: async () => {
        const docs = [...mockDocs.entries()].filter(([path]) => path.startsWith(`${collection}/`))
            .map(([path, data]) => ({ id: path.slice(collection.length + 1), data: () => data }))
            .filter(doc => filters.every(([field, op, value]) => mockCompare(doc.data()[field], op, value))).slice(0, max);
        return { docs, empty: !docs.length, size: docs.length };
    },
});
const mockStream = jest.fn();
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@anthropic-ai/sdk', () => {
    const actual = jest.requireActual('@anthropic-ai/sdk').default;
    const Anthropic = jest.fn(() => ({ beta: { messages: { stream: mockStream } } }));
    for (let source = actual; source && source !== Function.prototype; source = Object.getPrototypeOf(source)) {
        Object.getOwnPropertyNames(source).filter(name => /Error$/.test(name) && !(name in Anthropic)).forEach(name => { Anthropic[name] = actual[name]; });
    }
    return { __esModule: true, default: Anthropic };
});
jest.mock('@/firestore/firestoreAdmin', () => ({ adminDb: { collection: name => mockQuery(name), runTransaction: mockWrite('runTransaction'), batch: mockWrite('batch') } }));
jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }));
jest.mock('@/lib/security/authConfig', () => ({ authOptions: {} }));
jest.mock('@/lib/security/accountState', () => ({
    getCachedCurrentAccount: jest.fn(),
    accountRoles: jest.requireActual('@/lib/security/accountState').accountRoles,
}));
jest.mock('@/lib/security/accountDirectory', () => ({
    readAccountDirectory: async () => [...mockDocs.entries()].filter(([path]) => path.startsWith('users/')).map(([path, data]) => ({ id: path.slice(6), ...data })),
}));
jest.mock('@/lib/security/summaryRateLimit', () => ({ checkSummaryRateLimit: jest.fn(async () => null) }));
jest.mock('@/lib/security/studyFocusRateLimit', () => ({ checkStudyFocusRateLimit: jest.fn() }));
jest.mock('@/lib/schools/schoolDirectory', () => ({ readSchoolDirectory: jest.fn() }));
jest.mock('@/lib/canvas/canvasReference', () => ({
    readClassDirectory: jest.fn(async () => []),
    readStudentEligibility: async email => ({ eligibleTutorEmails: mockDocs.get(`studentTutorEligibility/${email}`)?.eligibleTutorEmails || [] }),
}));
jest.mock('@/lib/scheduling/readAvailability', () => ({ readAvailability: jest.fn() }));
jest.mock('@/lib/scheduling/availabilityCache', () => ({ availabilityCache: jest.fn() }));
jest.mock('@/lib/scheduling/tutorDirectory', () => ({ readTutorDirectory: async () => [{ email: 'ulrike@kings.test', name: 'Ulrike Thistlewood', roles: ['tutor'] }] }));

const { getServerSession } = require('next-auth/next');
const { getCachedCurrentAccount } = require('@/lib/security/accountState');
const { checkStudyFocusRateLimit } = require('@/lib/security/studyFocusRateLimit');
const { readSchoolDirectory } = require('@/lib/schools/schoolDirectory');
const { readAvailability } = require('@/lib/scheduling/readAvailability');
const { clearStudyFocusCache } = require('@/lib/results/kingsTrack');
const { planFacts } = require('@/lib/schools/finderPlan');
const { summaryRequest } = require('@/lib/schools/finderSummary');
const finder = require('@/app/api/finder/route');
const summary = require('@/app/api/finder/summary/route');
const route = require('@/app/api/finder/study-focus/route');

// Term 1 2027 from Wednesday 3 February; the week of 8 February is Week B.
const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }], weekOverrides: {},
    bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } };
const calendar = { id: 'cal', name: '2027', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }], closedDays: [] };
const at = time => new Date(`2027-02-08T${time}:00+11:00`);
const entry = (day, periodLabel, kind) => ({ week: 'B', day, period: periodLabel, kind });
const timetable = (studentEmail, entries) => ({ studentEmail, schoolId: 'partner', validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', entries });
const PEOPLE = [['anastasia@school.test', 'Anastasia Pemberton-Quill'], ['benedikt@school.test', 'Benedikt Szczepanski'], ['catalina@school.test', 'Catalina Yamamoto-Reyes']];
// The two students the plan suggests a session for; Catalina has no timetable, so is not in it.
const PLACED = ['anastasia@school.test', 'benedikt@school.test'];
const KEY = 'kt-route-key-not-real';
const FILTERS = { schoolId: 'partner', week: '2027-02-10' };
const FIELDS = ['schoolId', 'week', 'year', 'classId', 'free', 'minGroup'];

const topic = (name, score) => ({ topic: name, syllabus: 'Enterprise Computing', score_pct: score, predicted_band: 2, confidence: 'medium', exam_count: 2, part_count: 4, marks_available: 12,
    questions: [{ exam: '12ENC_Cycle6', question: 'Quokka Ledger Question', part: 'A', mark: 1, marks_available: 4, outcomes: ['EC-12-04'], link: 'https://gradeo.example.test/q/1' }] });
const UPSTREAM = {
    generated_at: '2026-12-04T01:02:03Z',
    students: [
        { email: 'anastasia@school.test', last_result_at: '2026-11-20T03:00:00Z', topics: [topic('Zanzibar Data Science', 41.7), topic('Networks', 60)] },
        // Not asked about: dropped.
        { email: 'zed@elsewhere.test', last_result_at: null, topics: [topic('Leaked Topic', 5)] },
    ],
    unmatched: ['benedikt@school.test'],
};
let fetchSpy, logs;
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const kingsTrackCalls = () => fetchSpy.mock.calls.filter(([url]) => String(url).includes('/api/integrations/study-focus'));
const signIn = (defaultRole, userRoles = []) => {
    const email = `${defaultRole}@kings.test`;
    getServerSession.mockResolvedValue({ user: { email } });
    getCachedCurrentAccount.mockResolvedValue({ email, defaultRole, userRoles, profileId: email, authVersion: '' });
};
const post = (body = FILTERS, { origin = 'http://localhost', signal, raw, url = 'http://localhost/api/finder/study-focus', handler = route } = {}) => handler.POST(new Request(url, {
    method: 'POST', body: raw ?? JSON.stringify(body), signal, headers: { 'content-type': 'application/json', ...(origin && { origin }) },
}));
const getFinder = filters => finder.GET(new Request(`http://localhost/api/finder?${new URLSearchParams(Object.entries(filters)
    .filter(([name, value]) => FIELDS.includes(name) && value != null).map(([name, value]) => [name, String(value)]))}`));
const everythingLogged = () => JSON.stringify([logs.info.mock.calls, logs.warn.mock.calls, logs.error.mock.calls]);
const env = { ...process.env };

beforeEach(() => {
    mockDocs.clear();
    mockWrites.length = 0;
    jest.clearAllMocks();
    clearStudyFocusCache();
    process.env.KINGS_TRACK_API_URL = 'https://results.example.test';
    process.env.KINGS_TRACK_API_KEY = KEY;
    readSchoolDirectory.mockResolvedValue({ schools: [school], calendars: [calendar] });
    readAvailability.mockResolvedValue({
        tutors: ['ulrike@kings.test'], shifts: [],
        availability: [{ id: 'a1', tutor: 'ulrike@kings.test', start: at('08:00'), end: at('12:00'), workType: ['work'], locationType: 'onsite' }],
    });
    PEOPLE.forEach(([email, name]) => mockDocs.set(`users/${email}`, { name, defaultRole: 'student', schoolId: 'partner', yearLevel: 12 }));
    mockDocs.set('studentTimetables/a', timetable('anastasia@school.test', [entry('monday', 'Period 1', 'study')]));
    mockDocs.set('studentTimetables/b', timetable('benedikt@school.test', [entry('monday', 'Period 1', 'study')]));
    PEOPLE.forEach(([email]) => mockDocs.set(`studentTutorEligibility/${email}`, { eligibleTutorEmails: ['ulrike@kings.test'] }));
    checkStudyFocusRateLimit.mockResolvedValue(null);
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => reply(UPSTREAM));
    signIn('teacher');
    logs = { info: jest.spyOn(console, 'info').mockImplementation(() => {}), warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
        error: jest.spyOn(console, 'error').mockImplementation(() => {}) };
});
afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

test('the route takes a POST only', () => {
    expect(Object.keys(route).sort()).toEqual(['POST', 'maxDuration']);
});

test.each([['tutor'], ['coach'], ['student'], ['coach', ['tutor']]])('a %s is refused before anything is read', async (role, extraRoles = []) => {
    signIn(role, extraRoles);
    expect((await post()).status).toBe(403);
    expect(readSchoolDirectory).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
});

test('signed-out people are refused', async () => {
    getServerSession.mockResolvedValue(null);
    expect((await post()).status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
});

test('an admin may ask', async () => {
    signIn('admin');
    expect((await post()).status).toBe(200);
});

test('a cross-site request is refused before anything is read or counted', async () => {
    expect((await post(FILTERS, { origin: 'https://elsewhere.test' })).status).toBe(403);
    expect(readSchoolDirectory).not.toHaveBeenCalled();
    expect(checkStudyFocusRateLimit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
});

test.each([
    ['no address', { KINGS_TRACK_API_URL: undefined }],
    ['no key', { KINGS_TRACK_API_KEY: undefined }],
    ['an unsafe address', { KINGS_TRACK_API_URL: 'http://results.example.test' }],
])('with %s it answers { configured: false }, before reading or counting anything', async (name, changes) => {
    Object.entries(changes).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
    const response = await post({ nonsense: true });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ configured: false });
    expect(readSchoolDirectory).not.toHaveBeenCalled();
    expect(checkStudyFocusRateLimit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
});

const BAD = [
    [{ week: '2027-02-10' }, 'Choose a school.'],
    [{ schoolId: 'partner', week: '2027-02-30' }, 'Choose a valid week.'],
    [{ ...FILTERS, year: 13 }, 'Year level must be from 7 to 12.'],
    [{ ...FILTERS, classId: 'a/b' }, 'Choose a valid class.'],
    [{ ...FILTERS, free: 'everything' }, 'Choose what counts as free.'],
    [{ ...FILTERS, minGroup: 4 }, 'The smallest group must be from 1 to 3.'],
];
test.each(BAD)('bad filters are refused with the same words as the page\'s GET %#', async (body, text) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    const message = (await response.json()).message;
    expect(message).toBe(text);
    const page = await getFinder(body);
    expect(page.status).toBe(400);
    expect((await page.json()).message).toBe(message);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(checkStudyFocusRateLimit).not.toHaveBeenCalled();
});

test.each([
    ['not JSON', 'not json'], ['a list', '[]'], ['an array value', JSON.stringify({ schoolId: ['partner'], week: '2027-02-10' })], ['too much', JSON.stringify({ ...FILTERS, padding: 'x'.repeat(5000) })],
])('a body that is %s is refused', async (name, raw) => {
    expect([400, 413]).toContain((await post(undefined, { raw })).status);
    expect(fetchSpy).not.toHaveBeenCalled();
});

test('a teacher gets the cleaned study focus of the students in the suggested sessions, and nothing is stored', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({
        configured: true,
        students: { 'anastasia@school.test': { lastResultAt: '2026-11-20T03:00:00.000Z', topics: [
            expect.objectContaining({ topic: 'Zanzibar Data Science', scorePct: 41.7, predictedBand: 2, confidence: 'medium' }),
            expect.objectContaining({ topic: 'Networks', scorePct: 60 }),
        ] } },
        unmatched: ['benedikt@school.test'],
        generatedAt: '2026-12-04T01:02:03.000Z',
    });
    expect(JSON.stringify(body)).not.toMatch(/zed@|Leaked Topic/);
    expect(kingsTrackCalls()).toHaveLength(1);
    const [url, init] = kingsTrackCalls()[0];
    expect(url).toBe('https://results.example.test/api/integrations/study-focus');
    expect(init.headers['X-Integration-Key']).toBe(KEY);
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(mockWrites).toEqual([]);
    expect(checkStudyFocusRateLimit).toHaveBeenCalledWith('teacher@kings.test');
    expect(everythingLogged()).not.toMatch(/anastasia|Zanzibar|kt-route-key/);
});

test('the emails asked about come from the server\'s own plan, never the body', async () => {
    await post({ ...FILTERS, emails: ['zed@elsewhere.test'], students: [{ email: 'zed@elsewhere.test' }], email: 'catalina@school.test' });
    expect(JSON.parse(kingsTrackCalls()[0][1].body)).toEqual({ emails: PLACED });
});

test.each([
    ['a week in the holidays', { schoolId: 'partner', week: '2027-04-14' }],
    ['no matching students', { ...FILTERS, year: 9 }],
    ['no suggested session', { ...FILTERS, minGroup: 3 }],
])('with nothing to compare (%s) it answers empty results and asks nobody', async (name, body) => {
    const response = await post(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true, students: {}, unmatched: [], generatedAt: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(checkStudyFocusRateLimit).not.toHaveBeenCalled();
});

test('more students than the finder compares is nothing to compare either', async () => {
    for (let index = 0; index < 60; index++) mockDocs.set(`users/s${index}@school.test`, { name: `S${index}`, defaultRole: 'student', schoolId: 'partner' });
    expect(await (await post()).json()).toEqual({ configured: true, students: {}, unmatched: [], generatedAt: null });
    expect(fetchSpy).not.toHaveBeenCalled();
});

test('the hourly limit stops the call, and answers Kings Track gave recently are reused without counting', async () => {
    checkStudyFocusRateLimit.mockResolvedValueOnce(Response.json({ code: 'rateLimited', message: 'Wait a while.' }, { status: 429 }));
    expect((await post()).status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await post()).status).toBe(200);
    expect(checkStudyFocusRateLimit).toHaveBeenCalledTimes(2);
    // Reloading the page: answered from the cache, not counted, Kings Track not asked.
    const again = await post();
    expect(again.status).toBe(200);
    expect((await again.json()).students['anastasia@school.test']).toBeDefined();
    expect(checkStudyFocusRateLimit).toHaveBeenCalledTimes(2);
    expect(kingsTrackCalls()).toHaveLength(1);
});

test.each([
    ['a refused key', () => reply({ detail: 'bad key Quokka' }, 401), 502, 'rejected'],
    ['not set up there', () => reply({ detail: 'not configured Quokka' }, 503), 502, 'unavailable'],
    ['a server error', () => reply('Traceback Quokka', 500), 502, 'unavailable'],
    ['a bad body', () => reply({ detail: 'Quokka' }, 422), 502, 'unavailable'],
    ['text that is not JSON', () => reply('<html>Quokka</html>'), 502, 'invalid'],
    ['the wrong shape', () => reply({ students: 'Quokka' }), 502, 'invalid'],
    ['a network failure', () => { throw new TypeError('fetch failed Quokka'); }, 502, 'unavailable'],
])('%s is a short plain failure, never Kings Track\'s own words', async (name, answer, status, code) => {
    fetchSpy.mockImplementation(async () => answer());
    const response = await post();
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({ code, message: 'Study focus is unavailable right now.' });
    expect(JSON.stringify(body)).not.toMatch(/Quokka|detail|Traceback/);
    expect(everythingLogged()).not.toMatch(/Quokka|kt-route-key|anastasia/);
});

test('a slow Kings Track is a 504', async () => {
    const deadline = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => deadline.signal);
    fetchSpy.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
        deadline.abort();
    }));
    const response = await post();
    expect(response.status).toBe(504);
    expect((await response.json()).code).toBe('timeout');
});

test('when the browser goes away the read stops, quietly', async () => {
    const browser = new AbortController();
    fetchSpy.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        browser.abort();
    }));
    expect((await post(FILTERS, { signal: browser.signal })).status).toBe(499);
    expect(logs.error).not.toHaveBeenCalled();
});

describe('results never go to Claude', () => {
    test('the facts and the summary request are the same whether or not study focus was read', async () => {
        process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
        const answer = { headline: 'One session.', paragraphs: ['Tutor 1 can take Monday Period 1.'], points: [] };
        const message = { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 9, output_tokens: 9 }, content: [{ type: 'text', text: JSON.stringify(answer) }] };
        mockStream.mockReturnValue({ finalMessage: async () => message });
        const summarise = async () => {
            const page = await (await getFinder(FILTERS)).json();
            const response = await post({ ...FILTERS, factsKey: page.factsKey }, { url: 'http://localhost/api/finder/summary', handler: summary });
            expect(response.status).toBe(200);
            return { page, request: mockStream.mock.calls.at(-1)[0] };
        };
        const before = await summarise();
        expect((await post()).status).toBe(200);
        expect(kingsTrackCalls()).toHaveLength(1);
        const after = await summarise();
        expect(mockStream).toHaveBeenCalledTimes(2);
        expect(before.request.messages[0].content[0].text).toBe(JSON.stringify(before.page.facts));
        expect(after.page.facts).toEqual(before.page.facts);
        expect(after.page.factsKey).toBe(before.page.factsKey);
        expect(after.request).toEqual(before.request);
        expect(JSON.stringify(after.request)).not.toMatch(/Zanzibar|Networks|Quokka|gradeo|score|band|Enterprise Computing/i);
    });

    test('planFacts and the summary request ignore any study focus attached to the plan', async () => {
        const page = await (await getFinder(FILTERS)).json();
        const context = { schoolName: 'Partner High', oneClass: false, yearLevel: null, free: 'both' };
        const withFocus = { ...page.plan, focus: { anything: true }, proposals: page.plan.proposals.map(item => ({ ...item, focus: [{ topic: 'Zanzibar Data Science', scorePct: 41.7 }],
            students: item.students.map(student => ({ ...student, topics: [{ topic: 'Zanzibar Data Science' }] })) })) };
        const plain = planFacts(page, page.plan, context);
        expect(plain).toEqual(page.facts);
        expect(planFacts(page, withFocus, context)).toEqual(plain);
        expect(summaryRequest(planFacts(page, withFocus, context))).toEqual(summaryRequest(plain));
        expect(JSON.stringify(planFacts(page, withFocus, context))).not.toContain('Zanzibar');
    });
});
