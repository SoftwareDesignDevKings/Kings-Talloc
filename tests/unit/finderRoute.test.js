/** @jest-environment node */
const mockDocs = new Map();
const mockReads = [];
const mockWrites = [];
const mockCompare = (value, op, expected) => {
    const [a, b] = [value instanceof Date ? +value : value, expected instanceof Date ? +expected : expected];
    return { '==': a === b, in: expected.includes?.(value), '>=': a >= b, '<': a < b }[op];
};
// Any write method records the attempt, so a test can prove there were none.
const mockWrite = name => (...args) => { mockWrites.push(name); return { args }; };
const mockRef = (collection, id) => ({ id, get: async () => ({ id, exists: mockDocs.has(`${collection}/${id}`), data: () => mockDocs.get(`${collection}/${id}`) }),
    set: mockWrite('set'), update: mockWrite('update'), delete: mockWrite('delete'), create: mockWrite('create') });
const mockQuery = (collection, filters = [], max = Infinity) => ({
    doc: id => mockRef(collection, id),
    add: mockWrite('add'),
    where: (field, op, value) => mockQuery(collection, [...filters, [field, op, value]], max),
    limit: count => mockQuery(collection, filters, count),
    get: async () => {
        mockReads.push({ collection, filters, max });
        const docs = [...mockDocs.entries()].filter(([path]) => path.startsWith(`${collection}/`))
            .map(([path, data]) => ({ id: path.slice(collection.length + 1), data: () => data }))
            .filter(doc => filters.every(([field, op, value]) => mockCompare(doc.data()[field], op, value))).slice(0, max);
        return { docs, empty: !docs.length, size: docs.length };
    },
});
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/firestore/firestoreAdmin', () => ({
    adminDb: { collection: name => mockQuery(name), runTransaction: mockWrite('runTransaction'), batch: mockWrite('batch'), bulkWriter: mockWrite('bulkWriter') },
}));
jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }));
jest.mock('@/lib/security/authConfig', () => ({ authOptions: {} }));
jest.mock('@/lib/security/accountState', () => ({
    getCachedCurrentAccount: jest.fn(),
    accountRoles: jest.requireActual('@/lib/security/accountState').accountRoles,
}));
jest.mock('@/lib/security/accountDirectory', () => ({
    readAccountDirectory: async () => [...mockDocs.entries()].filter(([path]) => path.startsWith('users/')).map(([path, data]) => ({ id: path.slice(6), ...data })),
}));
jest.mock('@/lib/schools/schoolDirectory', () => ({ readSchoolDirectory: jest.fn() }));
jest.mock('@/lib/canvas/canvasReference', () => ({
    readClassDirectory: jest.fn(),
    readStudentEligibility: async email => ({ eligibleTutorEmails: mockDocs.get(`studentTutorEligibility/${email}`)?.eligibleTutorEmails || [] }),
}));
jest.mock('@/lib/scheduling/readAvailability', () => ({ readAvailability: jest.fn() }));
jest.mock('@/lib/scheduling/availabilityCache', () => ({ availabilityCache: jest.fn() }));
jest.mock('@/lib/scheduling/tutorDirectory', () => ({ readTutorDirectory: async () => [{ email: 'una@kings.test', name: 'Una Tutor', roles: ['tutor'] }] }));

const { getServerSession } = require('next-auth/next');
const { getCachedCurrentAccount } = require('@/lib/security/accountState');
const { readSchoolDirectory } = require('@/lib/schools/schoolDirectory');
const { readClassDirectory } = require('@/lib/canvas/canvasReference');
const { readAvailability } = require('@/lib/scheduling/readAvailability');
const route = require('@/app/api/finder/route');

// Term 1 2027 from Wednesday 3 February; the week of 8 February is Week B.
const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }], weekOverrides: {},
    bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } };
const calendar = { id: 'cal', name: '2027', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }] };
const at = time => new Date(`2027-02-08T${time}:00+11:00`);
const entry = (day, periodLabel, kind, label) => ({ week: 'B', day, period: periodLabel, kind, ...(label && { label }) });
const timetable = (studentEmail, entries, changes = {}) => ({ studentEmail, schoolId: 'partner', validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', entries, ...changes });

const signIn = (defaultRole, userRoles = []) => {
    const email = `${defaultRole}@kings.test`;
    getServerSession.mockResolvedValue({ user: { email } });
    getCachedCurrentAccount.mockResolvedValue({ email, defaultRole, userRoles, profileId: email, authVersion: '' });
};
const get = query => route.GET(new Request(`http://localhost/api/finder?${query}`));
const QUERY = 'schoolId=partner&week=2027-02-10';

beforeEach(() => {
    mockDocs.clear();
    mockReads.length = 0;
    mockWrites.length = 0;
    jest.clearAllMocks();
    readSchoolDirectory.mockResolvedValue({ schools: [school], calendars: [calendar] });
    readClassDirectory.mockResolvedValue([
        { id: 101, name: '12 Enterprise Computing', courseCode: '12ENT', students: [{ email: 'Ana@School.test' }, { email: 'ben@school.test' }] },
        { id: 102, name: '10 Maths', courseCode: '', students: [{ email: 'zoe@elsewhere.test' }] },
    ]);
    readAvailability.mockResolvedValue({
        tutors: ['una@kings.test'],
        shifts: [{ id: 's1', title: 'Physics', start: at('09:40'), end: at('10:40'), staff: [{ value: 'other@kings.test' }], students: [{ value: 'ben@school.test' }], workType: 'work', approvalStatus: 'approved' }],
        availability: [{ id: 'a1', tutor: 'una@kings.test', start: at('08:00'), end: at('12:00'), workType: ['work'], locationType: 'onsite' }],
    });
    mockDocs.set('users/ana@school.test', { name: 'Ana', defaultRole: 'student', schoolId: 'partner', yearLevel: 12 });
    mockDocs.set('users/ben@school.test', { name: 'Ben', defaultRole: 'student', schoolId: 'partner', yearLevel: 12 });
    mockDocs.set('users/cat@school.test', { name: 'Cat', defaultRole: 'student', schoolId: 'partner', yearLevel: 11 });
    mockDocs.set('users/gone@school.test', { name: 'Gone', defaultRole: 'student', schoolId: 'partner', disabled: true });
    mockDocs.set('users/tutor@school.test', { name: 'Tutor', defaultRole: 'tutor', schoolId: 'partner' });
    mockDocs.set('users/zoe@elsewhere.test', { name: 'Zoe', defaultRole: 'student', schoolId: 'other' });
    mockDocs.set('studentTimetables/ana', timetable('ana@school.test', [entry('monday', 'Period 1', 'study', 'Study'), entry('monday', 'Period 2', 'study')]));
    mockDocs.set('studentTimetables/ben', timetable('ben@school.test', [entry('monday', 'Period 1', 'tutored', 'Enterprise'), entry('monday', 'Period 2', 'study')]));
    mockDocs.set('studentTimetables/cat', timetable('cat@school.test', [entry('monday', 'Period 1', 'study')], { status: 'draft' }));
    mockDocs.set('studentTimetables/zoe', timetable('zoe@elsewhere.test', [entry('monday', 'Period 1', 'study')], { schoolId: 'other' }));
    mockDocs.set('studentTutorEligibility/ana@school.test', { eligibleTutorEmails: ['una@kings.test'] });
    signIn('teacher');
});

test.each([['tutor'], ['coach'], ['student'], ['coach', ['tutor']]])('a %s is refused', async (role, extraRoles = []) => {
    signIn(role, extraRoles);
    expect((await get(QUERY)).status).toBe(403);
    expect(mockReads).toEqual([]);
    expect(readAvailability).not.toHaveBeenCalled();
});

test('signed-out and revoked accounts are refused', async () => {
    getServerSession.mockResolvedValue(null);
    expect((await get(QUERY)).status).toBe(401);
    getServerSession.mockResolvedValue({ user: { email: 'teacher@kings.test' } });
    getCachedCurrentAccount.mockResolvedValue(null);
    expect((await get(QUERY)).status).toBe(401);
});

test.each([
    ['week=2027-02-10', 'Choose a school.'],
    ['schoolId=../users&week=2027-02-10', 'Choose a school.'],
    ['schoolId=partner', 'Choose a valid week.'],
    ['schoolId=partner&week=2027-02-30', 'Choose a valid week.'],
    ['schoolId=partner&week=1900-01-01', 'Choose a valid week.'],
    [`${QUERY}&year=13`, 'Year level must be from 7 to 12.'],
    [`${QUERY}&year=twelve`, 'Year level must be from 7 to 12.'],
    [`${QUERY}&classId=a/b`, 'Choose a valid class.'],
    [`${QUERY}&free=everything`, 'Choose what counts as free.'],
])('bad parameters are refused: %s', async (query, message) => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe(message);
    expect(readAvailability).not.toHaveBeenCalled();
});

test('an unknown school or class is not found', async () => {
    const school404 = await get('schoolId=missing&week=2027-02-10');
    expect(school404.status).toBe(404);
    expect((await school404.json()).message).toBe('This school no longer exists.');
    const class404 = await get(`${QUERY}&classId=999`);
    expect(class404.status).toBe(404);
    expect((await class404.json()).message).toBe('This class is not synced from Canvas.');
});

test('a teacher sees who is free together, why others are not, and which tutors can take them', async () => {
    const response = await get(QUERY);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json();
    expect(body.school).toEqual({ id: 'partner', name: 'Partner High' });
    expect(body.week).toMatchObject({ weekStart: '2027-02-08', weekEnd: '2027-02-12', status: 'school' });
    expect(body.week.days[0]).toMatchObject({ term: 1, week: 2, letter: 'B' });
    // Active students at this school only: no disabled account, tutor or other school.
    expect(body.students.map(student => [student.email, student.timetable])).toEqual([
        ['ana@school.test', 'confirmed'], ['ben@school.test', 'confirmed'], ['cat@school.test', 'draft'],
    ]);
    expect(body.limit).toEqual({ max: 60, matched: 3, overCap: false });
    expect(body.missing).toEqual([{ email: 'cat@school.test', name: 'Cat', reason: 'draft' }]);
    expect(body.classes).toEqual([{ id: '101', label: '12 Enterprise Computing (12ENT)', studentCount: 2 }]);

    const p1 = body.slots.find(slot => slot.id === '2027-02-08|period 1');
    expect(p1.free).toEqual([{ email: 'ana@school.test', kind: 'study', label: 'Study' }, { email: 'ben@school.test', kind: 'tutored', label: 'Enterprise' }]);
    expect(p1.unavailable).toEqual([{ email: 'cat@school.test', reason: 'noTimetable' }]);
    // Una covers the period but is eligible only for Ana.
    expect(p1.tutors).toEqual([{ email: 'una@kings.test', name: 'Una Tutor', status: 'available', eligible: false, notEligibleFor: ['ben@school.test'], locations: ['onsite'], overlap: [] }]);
    const p2 = body.slots.find(slot => slot.id === '2027-02-08|period 2');
    expect(p2.unavailable[0]).toMatchObject({ email: 'ben@school.test', reason: 'booked', booking: { title: 'Physics' } });
    expect(p2.tutors[0]).toMatchObject({ eligible: true });
    expect(body.bestTimes).toEqual(['2027-02-08|period 1', '2027-02-08|period 2']);
    expect(body.tutors).toEqual([{ email: 'una@kings.test', name: 'Una Tutor', roles: ['tutor'] }]);
    expect(Object.keys(body.tutorDays['una@kings.test'])).toEqual(['2027-02-08']);

    // The schedule is read for the Sydney week and the chosen students only.
    expect(readAvailability).toHaveBeenCalledWith(expect.anything(), at('00:00'), new Date('2027-02-13T00:00:00+11:00'), null,
        ['ana@school.test', 'ben@school.test', 'cat@school.test'], { cache: expect.any(Function) });
    expect(mockReads).toEqual([
        { collection: 'studentTimetables', filters: [['studentEmail', 'in', ['ana@school.test', 'ben@school.test', 'cat@school.test']]], max: 500 },
        { collection: 'studentEventRequests', filters: [['approvalStatus', '==', 'pending'], ['start', '>=', new Date('2027-02-07T00:00:00+11:00')], ['start', '<', new Date('2027-02-13T00:00:00+11:00')]], max: 1000 },
    ]);
});

test('periods that have started by the time of the request are marked and left out of the best times', async () => {
    jest.useFakeTimers({ now: new Date('2027-02-08T09:00:00+11:00'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval'] });
    try {
        const body = await (await get(QUERY)).json();
        expect(body.slots.find(slot => slot.id === '2027-02-08|period 1')).toMatchObject({ started: true, past: false });
        expect(body.slots.find(slot => slot.id === '2027-02-08|period 2')).toMatchObject({ started: false, past: false });
        expect(body.bestTimes).toEqual(['2027-02-08|period 2']);
    } finally {
        jest.useRealTimers();
    }
});

test('a closed day in the school\'s calendar is shown as closed and has no periods', async () => {
    readSchoolDirectory.mockResolvedValue({ schools: [school], calendars: [{ ...calendar, closedDays: [{ date: '2027-02-08', label: 'Pupil-free day' }] }] });
    const body = await (await get(QUERY)).json();
    expect(body.week.days[0]).toMatchObject({ status: 'closed', closedLabel: 'Pupil-free day', week: 2, letter: 'B' });
    expect(body.slots.some(slot => slot.date === '2027-02-08')).toBe(false);
});

test('the route never writes', async () => {
    mockDocs.set('studentEventRequests/r1', { students: [{ value: 'ana@school.test' }], start: at('09:00'), end: at('09:30'), approvalStatus: 'pending' });
    const before = JSON.stringify([...mockDocs.entries()]);
    const body = await (await get(`${QUERY}&free=study`)).json();
    expect(body.slots[0].free).toEqual([{ email: 'ana@school.test', kind: 'study', label: 'Study', pendingRequest: { start: at('09:00').toISOString(), end: at('09:30').toISOString() } }]);
    await get(`${QUERY}&year=12&classId=101`);
    await get('schoolId=partner&week=2027-04-14');
    expect(mockWrites).toEqual([]);
    expect(JSON.stringify([...mockDocs.entries()])).toBe(before);
    expect(Object.keys(route)).toEqual(['GET']);
});

test('year level and class narrow the students', async () => {
    const body = await (await get(`${QUERY}&year=12&classId=101`)).json();
    expect(body.students.map(student => student.email)).toEqual(['ana@school.test', 'ben@school.test']);
    expect((await (await get(`${QUERY}&year=11`)).json()).students.map(student => student.email)).toEqual(['cat@school.test']);
});

test('a week outside term, or more students than the cap, skips the schedule reads and says so', async () => {
    const holiday = await (await get('schoolId=partner&week=2027-04-14')).json();
    expect(holiday.week.status).toBe('holiday');
    expect(holiday).toMatchObject({ slots: [], students: [], limit: { matched: 3, overCap: false } });
    for (let index = 0; index < 60; index++) mockDocs.set(`users/s${index}@school.test`, { name: `S${index}`, defaultRole: 'student', schoolId: 'partner' });
    const crowded = await (await get(QUERY)).json();
    expect(crowded.limit).toEqual({ max: 60, matched: 63, overCap: true });
    expect(crowded.slots).toEqual([]);
    expect(readAvailability).not.toHaveBeenCalled();
    expect(mockReads).toEqual([]);
});

test('the answer also carries a suggested plan and its name-free facts, and the smallest group can be raised', async () => {
    const body = await (await get(QUERY)).json();
    // Ben already has an approved session this week (Physics), so only Ana is suggested.
    expect(body.plan).toEqual({
        minGroup: 1, truncated: false,
        proposals: [expect.objectContaining({ slotId: '2027-02-08|period 1', tutor: { email: 'una@kings.test', name: 'Una Tutor' }, students: [{ email: 'ana@school.test', name: 'Ana' }], warnings: [] })],
        unplaced: [{ email: 'ben@school.test', name: 'Ben', reason: 'bookedThisWeek' }, { email: 'cat@school.test', name: 'Cat', reason: 'noTimetable' }],
        reasons: { bookedThisWeek: 1, noTimetable: 1, noFreePeriod: 0, noTutor: 0, groupTooSmall: 0, planFull: 0 },
    });
    expect(body.facts).toMatchObject({ school: 'Partner High', students: 3, studentsWithoutTimetable: 1, smallestGroup: 1,
        proposals: [{ day: 'Monday', period: 'Period 1', startTime: '08:40', endTime: '09:40', studentCount: 1, tutorNumber: 1 }] });
    expect(JSON.stringify(body.facts)).not.toMatch(/@|Ana|Ben|Cat|Una/);
    // A key of the facts, so a summary can tell when the page is out of date: the same for the same figures only.
    expect(body.factsKey).toMatch(/^[0-9a-f]{64}$/);
    expect((await (await get(QUERY)).json()).factsKey).toBe(body.factsKey);
    expect((await (await get(`${QUERY}&classId=101`)).json()).facts.filters).toEqual({ yearLevel: null, oneClass: true, countsAsFree: 'study and tutored periods' });

    const raised = await (await get(`${QUERY}&minGroup=2`)).json();
    expect(raised.plan).toMatchObject({ minGroup: 2, proposals: [] });
    expect(raised.plan.unplaced.find(item => item.email === 'ana@school.test').reason).toBe('groupTooSmall');
    expect(raised.factsKey).not.toBe(body.factsKey);
    // The rest of the answer does not depend on the smallest group.
    expect(raised.slots).toEqual(body.slots);
    expect((await get(`${QUERY}&minGroup=4`)).status).toBe(400);
});

test('a week with nothing to compare still answers with an empty plan', async () => {
    const holiday = await (await get('schoolId=partner&week=2027-04-14')).json();
    expect(holiday.plan).toMatchObject({ proposals: [], unplaced: [] });
    expect(holiday.facts).toMatchObject({ students: 0, proposals: [] });
});

test('a failed read is reported calmly without details', async () => {
    readAvailability.mockRejectedValue(new Error('Availability result needs a smaller date range.'));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const response = await get(QUERY);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ message: 'Unable to find free times. Please retry.' });
    spy.mockRestore();
});
