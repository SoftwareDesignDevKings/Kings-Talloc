/** @jest-environment node */
const mockDocs = new Map();
let mockIds = 0;
const mockReads = [];
const mockRef = (collection, id) => {
    const path = `${collection}/${id}`;
    return { id, path, get: async () => ({ id, ref: mockRef(collection, id), exists: mockDocs.has(path), data: () => mockDocs.get(path) }) };
};
const mockMatches = (value, op, expected) => (op === 'in' ? expected.includes(value) : value === expected);
const mockQuery = (collection, filters = [], max = Infinity) => ({
    doc: id => mockRef(collection, id ?? `auto${++mockIds}`),
    where: (field, op, value) => mockQuery(collection, [...filters, [field, op, value]], max),
    limit: count => mockQuery(collection, filters, count),
    get: async () => {
        mockReads.push({ collection, filters, max });
        const ids = [...mockDocs.keys()].filter(path => path.startsWith(`${collection}/`)).map(path => path.slice(collection.length + 1))
            .filter(id => filters.every(([field, op, value]) => mockMatches(mockDocs.get(`${collection}/${id}`)[field], op, value))).slice(0, max);
        const docs = await Promise.all(ids.map(id => mockRef(collection, id).get()));
        return { docs, empty: !docs.length, size: docs.length };
    },
});
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => ({ toDate: () => new Date('2027-02-01T00:00:00Z') }) } }));
jest.mock('@/firestore/firestoreAdmin', () => ({
    adminDb: {
        collection: name => mockQuery(name),
        // Writes apply only when the callback succeeds, as in Firestore.
        runTransaction: async callback => {
            const writes = [];
            const result = await callback({
                get: target => target.get(),
                set: (ref, data) => writes.push(() => mockDocs.set(ref.path, { ...data })),
                delete: ref => writes.push(() => mockDocs.delete(ref.path)),
            });
            writes.forEach(write => write());
            return result;
        },
    },
}));
// The real role check runs; only the session and the account behind it are faked.
jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }));
jest.mock('@/lib/security/authConfig', () => ({ authOptions: {} }));
jest.mock('@/lib/security/accountState', () => ({
    getCachedCurrentAccount: jest.fn(),
    accountRoles: jest.requireActual('@/lib/security/accountState').accountRoles,
    validAccountEmail: email => typeof email === 'string' && /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email),
    findAccountProfile: async (email, read) => { const doc = await read(mockRef('users', email.toLowerCase())); return doc.exists ? doc : null; },
}));
jest.mock('@/lib/security/accountDirectory', () => ({
    readAccountDirectory: async () => [...mockDocs.entries()].filter(([path]) => path.startsWith('users/')).map(([path, data]) => ({ id: path.slice(6), ...data })),
}));

const { getServerSession } = require('next-auth/next');
const { getCachedCurrentAccount } = require('@/lib/security/accountState');
const route = require('@/app/api/timetables/route');

const signIn = (defaultRole, userRoles = []) => {
    const email = `${defaultRole}@school.test`;
    getServerSession.mockResolvedValue({ user: { email } });
    getCachedCurrentAccount.mockResolvedValue({ email, defaultRole, userRoles, profileId: email, authVersion: '' });
};
const send = (method, body, origin = 'http://localhost') => route[method](new Request('http://localhost/api/timetables', {
    method, headers: { 'Content-Type': 'application/json', ...(origin && { origin }) }, body: JSON.stringify(body),
}));
const get = query => route.GET(new Request(`http://localhost/api/timetables?${query}`));
const period = (label, start, end) => ({ label, start, end });
const entry = (week, day, periodLabel, kind, label) => ({ week, day, period: periodLabel, kind, ...(label && { label }) });
const timetable = (changes = {}) => ({ schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09',
    entries: [entry('A', 'monday', 'period 1', 'study', 'Study'), entry('B', 'friday', 'Period 2', 'tutored', 'Enterprise Computing')], ...changes });
const save = (changes = {}, body = {}) => send('POST', { mode: 'create', studentEmail: 'Ana@School.test', timetable: timetable(changes), ...body });
const stored = () => [...mockDocs.entries()].filter(([path]) => path.startsWith('studentTimetables/'));

// Statuses are worked out for "today", so fix it inside Term 1 of the fixtures.
beforeAll(() => jest.useFakeTimers({ now: new Date('2027-03-01T00:00:00Z'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval'] }));
afterAll(() => jest.useRealTimers());
beforeEach(() => {
    mockDocs.clear();
    mockReads.length = 0;
    jest.clearAllMocks();
    mockDocs.set('schools/partner', { name: 'Partner High', calendarId: 'cal', bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } });
    mockDocs.set('schools/other', { name: 'Other High', calendarId: 'cal', bellTimes: { periods: [period('Period 1', '08:40', '09:40')], weekdays: {} } });
    mockDocs.set('users/ana@school.test', { email: 'ana@school.test', name: 'Ana', defaultRole: 'student', schoolId: 'partner', yearLevel: 10 });
    mockDocs.set('users/ben@school.test', { email: 'ben@school.test', name: 'Ben', defaultRole: 'student', schoolId: 'partner' });
    mockDocs.set('users/cat@school.test', { email: 'cat@school.test', name: 'Cat', defaultRole: 'student' });
    signIn('teacher');
});

test.each([['tutor'], ['coach'], ['student'], ['coach', ['tutor']]])('a %s gets nothing', async (role, extraRoles = []) => {
    mockDocs.set('studentTimetables/t1', { studentEmail: 'ana@school.test', ...timetable() });
    signIn(role, extraRoles);
    expect((await get('schoolId=partner')).status).toBe(403);
    expect((await get('id=t1')).status).toBe(403);
    expect((await save()).status).toBe(403);
    expect((await send('DELETE', { id: 't1' })).status).toBe(403);
    expect(stored()).toHaveLength(1);
});

test('signed-out and revoked accounts get nothing', async () => {
    getServerSession.mockResolvedValue(null);
    expect((await get('schoolId=partner')).status).toBe(401);
    getServerSession.mockResolvedValue({ user: { email: 'teacher@school.test' } });
    getCachedCurrentAccount.mockResolvedValue(null);
    expect((await save()).status).toBe(401);
    expect(stored()).toHaveLength(0);
});

test.each([['teacher', []], ['admin', []], ['tutor', ['admin']], ['student', ['teacher']]])('a %s with %j saves, confirms, lists, reads and deletes', async (role, extraRoles) => {
    signIn(role, extraRoles);
    const draft = await save();
    expect(draft.status).toBe(200);
    const { id, message } = await draft.json();
    expect(message).toBe('Draft saved.');
    // Stored with the school's spelling of each period, in week, day and time order.
    expect(mockDocs.get(`studentTimetables/${id}`)).toEqual({
        studentEmail: 'ana@school.test', schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'draft', source: 'manual',
        entries: [entry('A', 'monday', 'Period 1', 'study', 'Study'), entry('B', 'friday', 'Period 2', 'tutored', 'Enterprise Computing')],
        confirmedByEmail: null, confirmedAt: null, revision: 1, updatedAt: expect.anything(), updatedByEmail: `${role}@school.test`,
    });

    const confirmed = await save({ status: 'confirmed' }, { mode: 'update', id, expectedRevision: 1 });
    expect(await confirmed.json()).toEqual({ message: 'Timetable confirmed.', id });
    expect(mockDocs.get(`studentTimetables/${id}`)).toMatchObject({ status: 'confirmed', confirmedByEmail: `${role}@school.test`, revision: 2 });

    const listed = await (await get('schoolId=partner')).json();
    expect(listed.students.map(student => [student.email, student.status])).toEqual([['ana@school.test', 'confirmed'], ['ben@school.test', 'none']]);
    expect(listed.students[0]).toMatchObject({ name: 'Ana', yearLevel: 10, schoolId: 'partner', timetableId: id,
        timetables: [{ id, schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'confirmed', source: 'manual', entryCount: 2, revision: 2 }] });

    const read = await (await get(`id=${id}`)).json();
    expect(read.timetable).toMatchObject({ id, studentEmail: 'ana@school.test', status: 'confirmed', confirmedByEmail: `${role}@school.test`, entries: expect.any(Array) });
    expect(typeof read.timetable.updatedAt).toBe('string');

    // Saving a confirmed timetable as a draft clears the confirmation.
    await save({}, { mode: 'update', id, expectedRevision: 2 });
    expect(mockDocs.get(`studentTimetables/${id}`)).toMatchObject({ status: 'draft', confirmedByEmail: null, confirmedAt: null, revision: 3 });

    expect((await send('DELETE', { id, expectedRevision: 3 })).status).toBe(200);
    expect(stored()).toHaveLength(0);
    expect((await send('DELETE', { id, expectedRevision: 3 })).status).toBe(404);
});

test('students without a school are listed on their own, without reading timetables', async () => {
    mockDocs.set('users/teacher@school.test', { name: 'Teacher', defaultRole: 'teacher' });
    mockDocs.set('users/gone@school.test', { name: 'Gone', defaultRole: 'student', disabled: true });
    const { students } = await (await get('schoolId=none')).json();
    expect(students).toEqual([{ email: 'cat@school.test', name: 'Cat', yearLevel: null, schoolId: null, status: 'noSchool', timetableId: null, timetables: [] }]);
    expect((await get('schoolId=../users')).status).toBe(400);
    expect((await get('id=missing')).status).toBe(404);
});

test('cross-site writes are refused before anything is read or saved', async () => {
    mockDocs.set('studentTimetables/t1', { studentEmail: 'ana@school.test', ...timetable() });
    expect((await send('POST', { mode: 'create', studentEmail: 'ana@school.test', timetable: timetable() }, 'https://elsewhere.test')).status).toBe(403);
    expect((await send('DELETE', { id: 't1' }, 'https://elsewhere.test')).status).toBe(403);
    expect(stored()).toHaveLength(1);
});

test.each([
    [{ mode: 'replace' }, {}, 400, 'Choose a valid timetable action.'],
    [{ mode: 'update', id: '../users/ana' }, {}, 400, 'Choose a valid timetable action.'],
    [{ studentEmail: 'not an email' }, {}, 400, 'Choose a student.'],
    [{}, { entries: [entry('A', 'monday', 'Period 1', 'free')] }, 400, 'must be study, tutored or class'],
    [{}, { entries: [entry('A', 'monday', 'Period 7', 'study')] }, 400, 'Period 7 is not a Monday period at this school.'],
    [{}, { validFrom: '2027-04-10' }, 400, 'The timetable cannot end before it starts.'],
    [{}, { status: 'confirmed', entries: [] }, 400, 'Enter at least one period before confirming.'],
    [{}, { source: 'claude' }, 400, 'Unknown timetable source.'],
    [{ studentEmail: 'nobody@school.test' }, {}, 404, 'This student has no account yet.'],
    [{ studentEmail: 'cat@school.test' }, {}, 409, 'not linked to this school'],
    [{}, { schoolId: 'other' }, 409, 'not linked to this school'],
    [{}, { schoolId: 'missing' }, 404, 'This school no longer exists.'],
    [{ mode: 'update', id: 'missing' }, {}, 404, 'This timetable no longer exists.'],
    [{ mode: 'update', id: 'bens' }, {}, 409, 'This timetable belongs to another student.'],
])('invalid saves change nothing %#', async (body, changes, status, message) => {
    mockDocs.set('studentTimetables/bens', { studentEmail: 'ben@school.test', ...timetable({ validFrom: '2027-01-01', validTo: '2027-12-31' }) });
    const before = JSON.stringify(stored());
    const response = await save(changes, body);
    expect(response.status).toBe(status);
    expect((await response.json()).message).toMatch(message);
    expect(JSON.stringify(stored())).toBe(before);
});

test('a student\'s timetables at one school cannot overlap', async () => {
    const { id } = await (await save()).json();
    const overlap = await save({ validFrom: '2027-04-09', validTo: '2027-07-02' });
    expect(overlap.status).toBe(409);
    expect((await overlap.json()).message).toBe('These dates overlap this student\'s other timetable for 03/02/2027 – 09/04/2027. Change the dates of one of them.');
    // A timetable kept from a previous school is not listed and gives no availability, so it does not block.
    mockDocs.set('studentTimetables/old', { studentEmail: 'ana@school.test', ...timetable({ schoolId: 'other', validFrom: '2027-07-20', validTo: '2027-09-24' }) });
    expect((await save({ validFrom: '2027-09-01', validTo: '2027-12-01' })).status).toBe(200);
    // The next day is fine, and a timetable never clashes with itself.
    expect((await save({ validFrom: '2027-04-10', validTo: '2027-07-02' })).status).toBe(200);
    expect((await save({ validTo: '2027-04-08' }, { mode: 'update', id, expectedRevision: 1 })).status).toBe(200);
    // Another student's dates are their own.
    expect((await save({}, { studentEmail: 'ben@school.test' })).status).toBe(200);
    expect(stored()).toHaveLength(5);
});

test('a save or delete based on an older revision is refused, so another person\'s confirmation is never lost', async () => {
    const { id } = await (await save()).json();
    // B confirms the draft that A also has open.
    expect((await save({ status: 'confirmed' }, { mode: 'update', id, expectedRevision: 1 })).status).toBe(200);
    const confirmedByB = JSON.stringify(stored());
    const staleSave = await save({ entries: [] }, { mode: 'update', id, expectedRevision: 1 });
    expect(staleSave.status).toBe(409);
    expect(await staleSave.json()).toEqual({ code: 'stale', message: expect.stringMatching(/^Someone else changed this timetable after you opened it\./) });
    const staleDelete = await send('DELETE', { id, expectedRevision: 1 });
    expect(staleDelete.status).toBe(409);
    expect((await staleDelete.json()).code).toBe('stale');
    // Changes must say which revision they are based on.
    expect((await save({}, { mode: 'update', id })).status).toBe(400);
    expect((await send('DELETE', { id })).status).toBe(400);
    expect(JSON.stringify(stored())).toBe(confirmedByB);
    // A timetable stored before revisions counts as revision 0.
    mockDocs.set('studentTimetables/legacy', { studentEmail: 'ben@school.test', ...timetable({ validFrom: '2027-08-01', validTo: '2027-09-01' }) });
    expect((await save({ validFrom: '2027-08-01', validTo: '2027-09-01' }, { mode: 'update', id: 'legacy', studentEmail: 'ben@school.test', expectedRevision: 0 })).status).toBe(200);
    expect(mockDocs.get('studentTimetables/legacy').revision).toBe(1);
});

test('only enabled accounts with the student role have timetables, whatever school they hold', async () => {
    mockDocs.set('users/tutor@school.test', { name: 'Tutor', defaultRole: 'tutor', userRoles: [], schoolId: 'partner' });
    mockDocs.set('users/gone@school.test', { name: 'Gone', defaultRole: 'student', disabled: true, schoolId: 'partner' });
    mockDocs.set('users/dual@school.test', { name: 'Dual', defaultRole: 'coach', userRoles: ['student'], schoolId: 'partner' });
    const { students } = await (await get('schoolId=partner')).json();
    expect(students.map(student => student.email)).toEqual(['ana@school.test', 'ben@school.test', 'dual@school.test']);
    for (const email of ['tutor@school.test', 'gone@school.test']) {
        const response = await save({}, { studentEmail: email });
        expect(response.status).toBe(409);
        expect((await response.json()).message).toBe('Timetables can only be saved for active student accounts.');
    }
    expect(stored()).toHaveLength(0);
    expect((await save({}, { studentEmail: 'dual@school.test' })).status).toBe(200);
});

test('a school\'s list reads its timetables in one bounded query on the school', async () => {
    mockDocs.set('studentTimetables/here', { studentEmail: 'ana@school.test', ...timetable() });
    mockDocs.set('studentTimetables/before', { studentEmail: 'ana@school.test', ...timetable({ schoolId: 'other', validFrom: '2026-02-01', validTo: '2026-12-01' }) });
    mockReads.length = 0;
    const { students } = await (await get('schoolId=partner')).json();
    expect(mockReads).toEqual([{ collection: 'studentTimetables', filters: [['schoolId', '==', 'partner']], max: 1000 }]);
    expect(students[0].timetables.map(item => item.id)).toEqual(['here']);
});
