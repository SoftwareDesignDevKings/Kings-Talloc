/** @jest-environment node */
const mockDocs = new Map();
const mockDeleted = Symbol('deleted');
let mockIds = 0, mockClasses = [];
const mockWrite = (path, data, merge = false) => {
    const next = merge ? { ...mockDocs.get(path), ...data } : { ...data };
    Object.keys(next).forEach(key => { if (next[key] === mockDeleted) delete next[key]; });
    mockDocs.set(path, next);
};
const mockRef = (collection, id) => {
    const path = `${collection}/${id}`;
    return { id, path, get: async () => ({ id, ref: mockRef(collection, id), exists: mockDocs.has(path), data: () => mockDocs.get(path) }) };
};
const mockQuery = (collection, filters = [], max = Infinity) => {
    const ids = () => [...mockDocs.keys()].filter(path => path.startsWith(`${collection}/`)).map(path => path.slice(collection.length + 1))
        .filter(id => filters.every(([field, value]) => mockDocs.get(`${collection}/${id}`)[field] === value)).slice(0, max);
    return {
        doc: id => mockRef(collection, id ?? `auto${++mockIds}`),
        where: (field, op, value) => mockQuery(collection, [...filters, [field, value]], max),
        limit: count => mockQuery(collection, filters, count),
        count: () => ({ get: async () => ({ data: () => ({ count: ids().length }) }) }),
        get: async () => {
            const docs = await Promise.all(ids().map(id => mockRef(collection, id).get()));
            return { docs, empty: !docs.length, size: docs.length };
        },
    };
};
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => mockDeleted, serverTimestamp: () => 'server-time' } }));
jest.mock('@/firestore/firestoreAdmin', () => ({
    adminDb: {
        collection: name => mockQuery(name),
        // Writes apply only when the callback succeeds, as in Firestore.
        runTransaction: async callback => {
            const writes = [];
            const result = await callback({
                get: target => target.get(),
                set: (ref, data) => writes.push(() => mockWrite(ref.path, data)),
                update: (ref, data) => writes.push(() => mockWrite(ref.path, data, true)),
                delete: ref => writes.push(() => mockDocs.delete(ref.path)),
            });
            writes.forEach(write => write());
            return result;
        },
    },
}));
jest.mock('@/lib/security/serverAuth', () => ({ getRequiredAdminSession: jest.fn(), getRequiredAdminOrTeacherSession: jest.fn() }));
jest.mock('@/lib/security/accountState', () => ({
    validAccountEmail: email => typeof email === 'string' && /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email),
    findAccountProfile: async (email, read) => {
        if (email === 'dup@school.test') throw new Error('Multiple profiles have this email; contact an administrator.');
        const doc = await read(mockRef('users', email.toLowerCase())); return doc.exists ? doc : null;
    },
}));
jest.mock('@/lib/security/accountDirectory', () => ({ invalidateAccountDirectory: jest.fn() }));
jest.mock('@/lib/canvas/canvasReference', () => ({ readClassDirectory: async () => mockClasses }));

const { getRequiredAdminSession, getRequiredAdminOrTeacherSession } = require('@/lib/security/serverAuth');
// Pin "today" so date-based pruning of saved letters and overrides keeps these fixtures.
require('luxon').Settings.now = () => Date.parse('2027-02-01T00:00:00+11:00');
const schoolsRoute = require('@/app/api/schools/route');
const calendarsRoute = require('@/app/api/schools/calendars/route');
const studentsRoute = require('@/app/api/schools/students/route');

const admin = { session: { user: { email: 'admin@school.test', defaultRole: 'admin', userRoles: [] } } };
const forbidden = { error: Response.json({ message: 'Forbidden' }, { status: 403 }) };
const send = (route, method, body, origin = 'http://localhost') => route[method](new Request('http://localhost/api/schools', {
    method, headers: { 'Content-Type': 'application/json', ...(origin && { origin }) }, body: JSON.stringify(body),
}));
const calendar = { name: 'Partner calendar', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }] };
const school = calendarId => ({ name: 'Partner High', calendarId, firstWeekLetters: [{ year: 2027, term: 1, letter: 'B' }],
    bellTimes: { periods: [{ label: 'Period 1', start: '08:40', end: '09:40' }] } });
const createCalendar = async () => (await (await send(calendarsRoute, 'POST', { mode: 'create', calendar })).json()).id;

beforeEach(() => {
    mockDocs.clear(); mockClasses = [];
    getRequiredAdminSession.mockResolvedValue(admin);
    getRequiredAdminOrTeacherSession.mockResolvedValue(admin);
});

test('only admins change schools and calendars; admins and teachers read them', async () => {
    getRequiredAdminSession.mockResolvedValue(forbidden);
    for (const [route, body] of [[calendarsRoute, { mode: 'create', calendar }], [schoolsRoute, { mode: 'create', school: school('x') }], [studentsRoute, { courseId: '1', schoolId: 'x' }]]) {
        expect((await send(route, 'POST', body)).status).toBe(403);
    }
    expect((await send(schoolsRoute, 'DELETE', { id: 'x' })).status).toBe(403);
    expect((await send(calendarsRoute, 'DELETE', { id: 'x' })).status).toBe(403);
    expect(mockDocs.size).toBe(0);
    getRequiredAdminOrTeacherSession.mockResolvedValue({ session: { user: { email: 'teacher@school.test', defaultRole: 'teacher' } } });
    expect((await schoolsRoute.GET()).status).toBe(200);
    getRequiredAdminOrTeacherSession.mockResolvedValue(forbidden);
    expect((await schoolsRoute.GET()).status).toBe(403);
    expect((await calendarsRoute.GET()).status).toBe(403);
});

test('cross-site writes are refused before anything is read or saved', async () => {
    expect((await send(calendarsRoute, 'POST', { mode: 'create', calendar }, 'https://elsewhere.test')).status).toBe(403);
    expect((await send(schoolsRoute, 'DELETE', { id: 'x' }, 'https://elsewhere.test')).status).toBe(403);
    expect((await send(studentsRoute, 'POST', { courseId: '1', schoolId: 'x' }, 'https://elsewhere.test')).status).toBe(403);
    expect(mockDocs.size).toBe(0);
});

test('admins create, update and list calendars and schools as cleaned, bounded data', async () => {
    const calendarId = await createCalendar();
    expect(mockDocs.get(`schoolCalendars/${calendarId}`)).toEqual({ ...calendar, closedDays: [], updatedAt: 'server-time', updatedByEmail: 'admin@school.test' });
    const created = await send(schoolsRoute, 'POST', { mode: 'create', school: { ...school(calendarId), name: '  Partner High  ', weekOverrides: { '2027-03-08': 'A' } } });
    const { id } = await created.json();
    expect(created.status).toBe(200);
    expect(mockDocs.get(`schools/${id}`)).toMatchObject({ name: 'Partner High', calendarId, weekOverrides: { '2027-03-08': 'A' } });
    // Updates replace the whole school, so a removed override does not linger.
    expect((await send(schoolsRoute, 'POST', { mode: 'update', id, school: school(calendarId) })).status).toBe(200);
    expect(mockDocs.get(`schools/${id}`).weekOverrides).toEqual({});
    mockDocs.set('users/student@school.test', { schoolId: id });
    const listed = await (await schoolsRoute.GET()).json();
    expect(listed.calendars).toEqual([{ id: calendarId, ...calendar, closedDays: [] }]);
    expect(listed.schools).toEqual([{ id, ...school(calendarId), weekOverrides: {}, bellTimes: { ...school(calendarId).bellTimes, weekdays: {} }, studentCount: 1 }]);
    expect((await (await calendarsRoute.GET()).json()).calendars).toEqual(listed.calendars);
});

test.each([
    [{ mode: 'create', school: { name: { nested: true }, calendarId: 'cal' } }, 'School name must be text of up to 120 characters.'],
    [{ mode: 'create', school: { name: 'School', calendarId: 'missing' } }, 'The chosen term calendar no longer exists.'],
    [{ mode: 'update', id: 'missing', school: { name: 'School', calendarId: 'cal' } }, 'This school no longer exists.'],
    [{ mode: 'remove', school: { name: 'School', calendarId: 'cal' } }, 'Choose a valid school action.'],
    [{ mode: 'update', id: '../users/admin', school: { name: 'School', calendarId: 'cal' } }, 'Choose a valid school action.'],
])('invalid school saves are rejected without writing %#', async (body, message) => {
    mockDocs.set('schoolCalendars/cal', calendar);
    const response = await send(schoolsRoute, 'POST', body);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect((await response.json()).message).toBe(message);
    expect([...mockDocs.keys()]).toEqual(['schoolCalendars/cal']);
});

test('closed days are saved cleaned, listed, replaced in full and refused outside a term', async () => {
    const closedDays = [{ date: '2027-03-08', label: ' Canberra Day ' }, { date: '2027-02-05' }];
    const created = await send(calendarsRoute, 'POST', { mode: 'create', calendar: { ...calendar, closedDays } });
    const { id } = await created.json();
    expect(mockDocs.get(`schoolCalendars/${id}`).closedDays).toEqual([{ date: '2027-02-05', label: '' }, { date: '2027-03-08', label: 'Canberra Day' }]);
    expect((await (await calendarsRoute.GET()).json()).calendars[0].closedDays).toEqual(mockDocs.get(`schoolCalendars/${id}`).closedDays);
    // Saving without them removes them, as every calendar save is a full replace.
    expect((await send(calendarsRoute, 'POST', { mode: 'update', id, calendar })).status).toBe(200);
    expect(mockDocs.get(`schoolCalendars/${id}`).closedDays).toEqual([]);
    const outside = await send(calendarsRoute, 'POST', { mode: 'update', id, calendar: { ...calendar, closedDays: [{ date: '2027-04-14' }] } });
    expect(outside.status).toBe(400);
    expect((await outside.json()).message).toBe('14/04/2027 is not in a term, so it is already a holiday.');
    expect(mockDocs.get(`schoolCalendars/${id}`).closedDays).toEqual([]);
});

test('calendars in use and schools with linked students cannot be deleted', async () => {
    const calendarId = await createCalendar();
    const { id } = await (await send(schoolsRoute, 'POST', { mode: 'create', school: school(calendarId) })).json();
    mockDocs.set('users/student@school.test', { schoolId: id });
    const used = await send(calendarsRoute, 'DELETE', { id: calendarId });
    expect(used.status).toBe(409);
    expect((await used.json()).message).toMatch('A school still uses this term calendar');
    const linked = await send(schoolsRoute, 'DELETE', { id });
    expect(linked.status).toBe(409);
    expect((await linked.json()).message).toMatch('Students are still linked');
    mockDocs.delete('users/student@school.test');
    // Timetables drawn from the school's bell times are removed with it.
    mockDocs.set('studentTimetables/kept', { studentEmail: 'student@school.test', schoolId: id });
    expect((await send(schoolsRoute, 'DELETE', { id })).status).toBe(200);
    expect((await send(calendarsRoute, 'DELETE', { id: calendarId })).status).toBe(200);
    expect(mockDocs.size).toBe(0);
    expect((await send(calendarsRoute, 'DELETE', { id: calendarId })).status).toBe(404);
});

test('a class links its signed-in students to a school and reports those not yet signed in', async () => {
    mockDocs.set('schools/partner', { name: 'Partner High' });
    mockDocs.set('users/ana@school.test', { name: 'Ana', yearLevel: 9 });
    mockDocs.set('users/ben@school.test', { name: 'Ben' });
    mockClasses = [{ id: '101', students: [{ email: 'Ana@School.test' }, { email: 'ben@school.test' }, { email: 'new@school.test' }, { email: 'ana@school.test' }, { email: '' }] }];
    const response = await send(studentsRoute, 'POST', { courseId: '101', schoolId: 'partner', yearLevel: 10 });
    expect(await response.json()).toEqual({ linked: 2, notSignedIn: ['new@school.test'], duplicates: [] });
    expect(mockDocs.get('users/ana@school.test')).toEqual({ name: 'Ana', schoolId: 'partner', yearLevel: 10 });
    expect(mockDocs.has('users/new@school.test')).toBe(false);
    // Without a year level, each student's own year is kept; null unlinks the class.
    await send(studentsRoute, 'POST', { courseId: '101', schoolId: null });
    expect(mockDocs.get('users/ana@school.test')).toEqual({ name: 'Ana', yearLevel: 10 });
    // Only an explicit null clears year levels while unlinking.
    await send(studentsRoute, 'POST', { courseId: '101', schoolId: null, yearLevel: null });
    expect(mockDocs.get('users/ana@school.test')).toEqual({ name: 'Ana' });
});

test('a student with two profiles is reported and the rest of the class is still linked', async () => {
    mockDocs.set('schools/partner', { name: 'Partner High' });
    mockDocs.set('users/ana@school.test', { name: 'Ana' });
    mockClasses = [{ id: '101', students: [{ email: 'ana@school.test' }, { email: 'dup@school.test' }] }];
    const response = await send(studentsRoute, 'POST', { courseId: '101', schoolId: 'partner' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linked: 1, notSignedIn: [], duplicates: ['dup@school.test'] });
    expect(mockDocs.get('users/ana@school.test')).toEqual({ name: 'Ana', schoolId: 'partner' });
});

test.each([
    [{ courseId: '101' }, 400, 'Choose a school, or none to unlink the class.'],
    [{ courseId: '101', schoolId: 'partner', yearLevel: 13 }, 400, 'Year level must be from 7 to 12.'],
    [{ courseId: '101', schoolId: null, yearLevel: 10 }, 400, 'Unlinking a class cannot set a year level.'],
    [{ courseId: 101, schoolId: 'partner' }, 400, 'Choose a Canvas class.'],
    [{ courseId: '999', schoolId: 'partner' }, 404, 'This Canvas class is not synced.'],
    [{ courseId: '101', schoolId: 'missing' }, 404, 'This school no longer exists.'],
])('invalid class links change no student %#', async (body, status, message) => {
    mockDocs.set('schools/partner', { name: 'Partner High' });
    mockDocs.set('users/ana@school.test', { name: 'Ana' });
    mockClasses = [{ id: '101', students: [{ email: 'ana@school.test' }] }];
    const response = await send(studentsRoute, 'POST', body);
    expect(response.status).toBe(status);
    expect((await response.json()).message).toBe(message);
    expect(mockDocs.get('users/ana@school.test')).toEqual({ name: 'Ana' });
});
