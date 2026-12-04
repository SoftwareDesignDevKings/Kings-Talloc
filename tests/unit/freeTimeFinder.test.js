import { FINDER_LIMITS, defaultFinderWeek, findFreeTime, finderWeek, selectStudents } from '@/lib/schools/freeTimeFinder';

// Fixture dates only, as in studentTimetable.test.js. Term 1 starts on Wednesday
// 3 February 2027 (week 1 is Week A) and ends on Friday 9 April; Term 2 starts on
// Tuesday 27 April as Week B. February is daylight-saving time (UTC+11).
const calendar = { id: 'cal', year: 2027, terms: [
    { term: 1, start: '2027-02-03', end: '2027-04-09' },
    { term: 2, start: '2027-04-27', end: '2027-07-02' },
] };
const period = (label, start, end) => ({ label, start, end });
const school = {
    id: 'partner', calendarId: 'cal',
    firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }, { year: 2027, term: 2, letter: 'B' }],
    weekOverrides: {},
    bellTimes: {
        periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40'), period('Period 3', '11:20', '12:20')],
        weekdays: { wednesday: [period('Period 1', '09:30', '10:30'), period('Period 2', '10:30', '11:30')] },
    },
};
const entry = (week, day, periodLabel, kind, label) => ({ week, day, period: periodLabel, kind, ...(label && { label }) });
const timetable = (studentEmail, entries, changes = {}) => ({ id: `${studentEmail}-tt`, studentEmail, schoolId: 'partner',
    validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', source: 'manual', entries, ...changes });
const student = (name, yearLevel = 12) => ({ email: `${name.toLowerCase()}@school.test`, name, yearLevel });
const ana = student('Ana');
const ben = student('Ben');
const cat = student('Cat');
const dan = student('Dan', 11);
const tutor = name => ({ email: `${name.toLowerCase()}@kings.test`, name });
// Monday 8 February 2027 (Term 1 week 2, Week B), Sydney time.
const at = (time, date = '2027-02-08') => new Date(`${date}T${time}:00+11:00`);
const availability = (name, from, to, changes = {}) => ({ id: `${name}-${from}`, tutor: `${name.toLowerCase()}@kings.test`,
    start: at(from, changes.date), end: at(to, changes.date), workType: ['work'], locationType: 'onsite', ...changes });
const booking = (from, to, changes = {}) => ({ id: `b-${from}`, title: 'Maths help', start: at(from, changes.date), end: at(to, changes.date),
    staff: [{ value: 'other@kings.test' }], students: [{ value: ana.email }], workType: 'work', approvalStatus: 'approved', ...changes });

const find = (changes = {}) => findFreeTime({ school, calendar, weekStart: '2027-02-08', students: [ana, ben],
    timetables: [timetable(ana.email, [entry('B', 'monday', 'Period 1', 'study', 'Study')]), timetable(ben.email, [entry('B', 'monday', 'Period 1', 'tutored', 'Enterprise Computing')])],
    ...changes });
const slot = (result, id) => result.slots.find(item => item.id === id);
const MON_P1 = '2027-02-08|period 1';

describe('the school week', () => {
    test('a week in term gives each day its term, week number, Week A/B letter and own bell times', () => {
        const week = finderWeek(school, calendar, '2027-02-10');
        expect(week).toMatchObject({ weekStart: '2027-02-08', weekEnd: '2027-02-12', status: 'school' });
        expect(week.days.map(day => [day.date, day.term, day.week, day.letter, day.status, day.periods.length])).toEqual([
            ['2027-02-08', 1, 2, 'B', 'school', 3], ['2027-02-09', 1, 2, 'B', 'school', 3], ['2027-02-10', 1, 2, 'B', 'school', 2],
            ['2027-02-11', 1, 2, 'B', 'school', 3], ['2027-02-12', 1, 2, 'B', 'school', 3],
        ]);
        expect(week.days[2].periods[0]).toEqual({ id: '2027-02-10|period 1', label: 'Period 1', start: '09:30', end: '10:30' });
    });

    test('a week outside term has no school days and no slots', () => {
        expect(finderWeek(school, calendar, '2027-04-14')).toMatchObject({ status: 'holiday' });
        const result = find({ weekStart: '2027-04-12' });
        expect(result.slots).toEqual([]);
        expect(result.bestTimes).toEqual([]);
        // Nobody is reported missing a timetable for a week with no school.
        expect(result.missing).toEqual([]);
    });

    test('a week spanning the start of term only has slots on the term days', () => {
        const week = finderWeek(school, calendar, '2027-02-01');
        expect(week.days.map(day => day.status)).toEqual(['holiday', 'holiday', 'school', 'school', 'school']);
        expect(week.days[2]).toMatchObject({ term: 1, week: 1, letter: 'A' });
        const result = find({ weekStart: '2027-02-01', timetables: [timetable(ana.email, [entry('A', 'monday', 'Period 1', 'study'), entry('A', 'friday', 'Period 1', 'study')])] });
        expect(new Set(result.slots.map(item => item.date))).toEqual(new Set(['2027-02-03', '2027-02-04', '2027-02-05']));
        expect(result.bestTimes).toEqual(['2027-02-05|period 1']);
        // A term starting on a Tuesday after a holiday Monday.
        expect(finderWeek(school, calendar, '2027-04-26').days.map(day => `${day.status}:${day.letter}`)).toEqual(['holiday:null', 'school:B', 'school:B', 'school:B', 'school:B']);
    });

    test('a term with no Week A/B letter, a school with no bell times and a missing calendar are told apart', () => {
        expect(finderWeek({ ...school, firstWeekLetters: [] }, calendar, '2027-02-08').status).toBe('noLetter');
        expect(finderWeek({ ...school, bellTimes: { periods: [], weekdays: {} } }, calendar, '2027-02-08').status).toBe('noBellTimes');
        expect(finderWeek(school, null, '2027-02-08').status).toBe('noCalendar');
    });
});

describe('who is free', () => {
    test('Week A and Week B entries apply only in their own weeks', () => {
        const timetables = [timetable(ana.email, [entry('A', 'monday', 'Period 1', 'study', 'Study'), entry('B', 'monday', 'Period 1', 'tutored', 'Enterprise')])];
        expect(slot(find({ timetables, students: [ana] }), MON_P1).free).toEqual([{ email: ana.email, kind: 'tutored', label: 'Enterprise' }]);
        const weekA = find({ timetables, students: [ana], weekStart: '2027-02-15' });
        expect(slot(weekA, '2027-02-15|period 1').free).toEqual([{ email: ana.email, kind: 'study', label: 'Study' }]);
    });

    test('two students free in the same period with different kinds, at real instants', () => {
        const result = slot(find(), MON_P1);
        expect(result).toMatchObject({ date: '2027-02-08', day: 'monday', term: 1, week: 2, letter: 'B', period: 'Period 1',
            startTime: '08:40', endTime: '09:40', start: '2027-02-07T21:40:00.000Z', end: '2027-02-07T22:40:00.000Z' });
        expect(result.free).toEqual([
            { email: ana.email, kind: 'study', label: 'Study' },
            { email: ben.email, kind: 'tutored', label: 'Enterprise Computing' },
        ]);
    });

    test('study only leaves out tutored periods and says why', () => {
        const result = slot(find({ free: 'study' }), MON_P1);
        expect(result.free.map(item => item.email)).toEqual([ana.email]);
        expect(result.unavailable).toEqual([{ email: ben.email, reason: 'tutoredExcluded', label: 'Enterprise Computing' }]);
    });

    test('a class period and a period not filled in are not free, each with its reason', () => {
        const timetables = [timetable(ana.email, [entry('B', 'monday', 'Period 1', 'class', 'Maths Adv')]), timetable(ben.email, [])];
        expect(slot(find({ timetables }), MON_P1).unavailable).toEqual([
            { email: ana.email, reason: 'class', label: 'Maths Adv' }, { email: ben.email, reason: 'unset' },
        ]);
    });

    test('a draft or expired timetable never counts and the student is reported missing', () => {
        const full = [entry('B', 'monday', 'Period 1', 'study')];
        const result = find({ students: [ana, ben, cat, dan], timetables: [
            timetable(ana.email, full),
            timetable(ben.email, full, { status: 'draft' }),
            timetable(cat.email, full, { validTo: '2027-02-05' }),
            // Another school's timetable does not count either.
            timetable(dan.email, full, { schoolId: 'other' }),
        ] });
        expect(slot(result, MON_P1).free.map(item => item.email)).toEqual([ana.email]);
        expect(slot(result, MON_P1).unavailable.map(item => `${item.email}:${item.reason}`)).toEqual([
            `${ben.email}:noTimetable`, `${cat.email}:noTimetable`, `${dan.email}:noTimetable`,
        ]);
        expect(result.missing).toEqual([
            { email: ben.email, name: 'Ben', reason: 'draft' }, { email: cat.email, name: 'Cat', reason: 'expired' }, { email: dan.email, name: 'Dan', reason: 'none' },
        ]);
        expect(result.students.map(item => item.timetable)).toEqual(['confirmed', 'draft', 'expired', 'none']);
    });

    test('a timetable that ends mid-week covers only its days', () => {
        const result = find({ students: [ana], timetables: [timetable(ana.email, [entry('B', 'monday', 'Period 1', 'study'), entry('B', 'friday', 'Period 1', 'study')], { validTo: '2027-02-10' })] });
        expect(result.students[0]).toMatchObject({ timetable: 'partial', coveredDays: ['2027-02-08', '2027-02-09', '2027-02-10'] });
        expect(result.missing).toEqual([]);
        expect(slot(result, '2027-02-12|period 1').unavailable).toEqual([{ email: ana.email, reason: 'noTimetable' }]);
        expect(slot(result, MON_P1).free).toHaveLength(1);
    });

    test('a period the school no longer has is skipped and reported', () => {
        const result = find({ students: [ana], timetables: [timetable(ana.email, [entry('B', 'monday', 'Period 1', 'study'), entry('B', 'monday', 'Period 9', 'study', 'Old')])] });
        expect(result.students[0].stale).toEqual([entry('B', 'monday', 'Period 9', 'study', 'Old')]);
        expect(result.slots.some(item => item.period === 'Period 9')).toBe(false);
        expect(result.bestTimes).toEqual([MON_P1]);
    });

    test('a student already booked then is not free; touching sessions and pending bookings do not clash', () => {
        const reasons = bookings => slot(find({ bookings }), MON_P1).unavailable.map(item => item.reason);
        expect(reasons([booking('09:00', '10:00')])).toEqual(['booked']);
        expect(slot(find({ bookings: [booking('09:00', '10:00')] }), MON_P1).unavailable[0]).toEqual({ email: ana.email, reason: 'booked',
            booking: { title: 'Maths help', start: at('09:00').toISOString(), end: at('10:00').toISOString() } });
        // Ends exactly as the period starts, or starts exactly as it ends.
        expect(reasons([booking('07:40', '08:40'), booking('09:40', '10:40')])).toEqual([]);
        // A student's unapproved booking does not hold the time.
        expect(reasons([booking('09:00', '10:00', { createdByStudent: true, approvalStatus: 'pending' })])).toEqual([]);
    });

    test('a student who is staff on an approved session then is not free either', () => {
        // Ana also tutors: she is staff on another student's session.
        const tutoring = booking('09:00', '10:00', { title: 'Year 8 help', staff: [{ value: ana.email }], students: [{ value: 'other@school.test' }] });
        const result = slot(find({ bookings: [tutoring] }), MON_P1);
        expect(result.unavailable).toEqual([{ email: ana.email, reason: 'booked', booking: { title: 'Year 8 help', start: at('09:00').toISOString(), end: at('10:00').toISOString() } }]);
        expect(result.free.map(item => item.email)).toEqual([ben.email]);
        // Not while it is unapproved.
        expect(slot(find({ bookings: [{ ...tutoring, createdByStudent: true, approvalStatus: 'pending' }] }), MON_P1).free).toHaveLength(2);
    });

    test('a pending request does not block but is reported, as booking over it declines it', () => {
        const result = slot(find({ pendingRequests: [booking('09:00', '09:30', { createdByStudent: true, approvalStatus: 'pending' })] }), MON_P1);
        expect(result.free[0]).toEqual({ email: ana.email, kind: 'study', label: 'Study', pendingRequest: { start: at('09:00').toISOString(), end: at('09:30').toISOString() } });
    });
});

describe('tutors', () => {
    const tutors = [tutor('Una'), tutor('Vic'), tutor('Wes'), tutor('Xia')];
    const withTutors = changes => find({ tutors, ...changes });

    test('full cover, part cover and already booked are told apart, and tutors with nothing then are left out', () => {
        const result = slot(withTutors({
            availability: [availability('Una', '08:00', '12:00'), availability('Vic', '09:00', '10:00', { locationType: 'remote' }), availability('Wes', '08:00', '12:00')],
            bookings: [booking('08:30', '09:45', { staff: [{ value: 'wes@kings.test' }], students: [{ value: 'someone@school.test' }] })],
            eligibility: { [ana.email]: ['una@kings.test', 'vic@kings.test', 'wes@kings.test'], [ben.email]: ['una@kings.test', 'vic@kings.test', 'wes@kings.test'] },
        }), MON_P1);
        expect(result.tutors.map(item => [item.name, item.status, item.locations])).toEqual([
            ['Una', 'available', ['onsite']], ['Vic', 'partial', ['remote']], ['Wes', 'booked', []],
        ]);
        expect(result.tutors[1].overlap).toEqual([{ start: at('09:00').toISOString(), end: at('09:40').toISOString() }]);
        expect(result.tutorsReady).toBe(1);
    });

    test("a tutor's pending request from a student outside the group is reported, as booking the tutor declines it", () => {
        const result = slot(withTutors({
            availability: [availability('Una', '08:00', '12:00')],
            pendingRequests: [booking('09:00', '09:30', { staff: [{ value: 'una@kings.test' }], students: [{ value: 'zed@school.test' }], createdByStudent: true, approvalStatus: 'pending' })],
        }), MON_P1);
        expect(result.tutors[0]).toMatchObject({ name: 'Una', status: 'available', pendingRequest: { start: at('09:00').toISOString(), end: at('09:30').toISOString() } });
        // The group's own students are not flagged by someone else's request.
        expect(result.free.every(item => !item.pendingRequest)).toBe(true);
    });

    test('a peer tutor in their own approved session as a student is not available then', () => {
        const result = slot(withTutors({
            availability: [availability('Una', '08:00', '12:00')],
            bookings: [booking('08:40', '09:40', { staff: [{ value: 'other@kings.test' }], students: [{ value: 'una@kings.test' }] })],
        }), MON_P1);
        expect(result.tutors.find(item => item.name === 'Una')?.status).not.toBe('available');
    });

    test('a tutor rostered on general Work is available, and coaching-only availability is not', () => {
        const result = slot(withTutors({
            availability: [availability('Vic', '08:00', '12:00', { workType: ['coaching'] })],
            bookings: [booking('08:00', '12:00', { staff: [{ value: 'xia@kings.test' }], students: [] })],
        }), MON_P1);
        expect(result.tutors.map(item => [item.name, item.status])).toEqual([['Xia', 'available']]);
    });

    test('each tutor’s bookable time that day is listed so staff can match it up', () => {
        const result = withTutors({ availability: [availability('Una', '08:00', '09:00'), availability('Una', '11:00', '13:00'), availability('Una', '08:00', '09:00', { date: '2027-02-09' })],
            bookings: [booking('11:30', '12:00', { staff: [{ value: 'una@kings.test' }] })] });
        expect(result.tutorDays['una@kings.test']['2027-02-08']).toEqual([
            { start: at('08:00').toISOString(), end: at('09:00').toISOString(), locationType: 'onsite' },
            { start: at('11:00').toISOString(), end: at('11:30').toISOString(), locationType: 'onsite' },
            { start: at('12:00').toISOString(), end: at('13:00').toISOString(), locationType: 'onsite' },
        ]);
        expect(Object.keys(result.tutorDays['una@kings.test'])).toEqual(['2027-02-08', '2027-02-09']);
    });

    test('available tutors who are not eligible for every free student are kept and say for whom', () => {
        const result = slot(withTutors({
            availability: [availability('Una', '08:00', '12:00'), availability('Vic', '08:00', '12:00')],
            eligibility: { [ana.email]: ['una@kings.test', 'vic@kings.test'], [ben.email]: ['UNA@kings.test'] },
        }), MON_P1);
        expect(result.tutors.map(item => [item.name, item.eligible, item.notEligibleFor])).toEqual([
            ['Una', true, []], ['Vic', false, [ben.email]],
        ]);
        expect(result.tutorsReady).toBe(1);
        // With nobody free there is no one to be eligible for.
        const empty = slot(withTutors({ availability: [availability('Una', '13:00', '15:00'), availability('Una', '11:00', '12:30')] }), '2027-02-08|period 3');
        expect(empty.free).toEqual([]);
        expect(empty.tutors[0]).toMatchObject({ status: 'available', eligible: false, notEligibleFor: [] });
    });
});

describe('best times', () => {
    test('most students free first, then times with an eligible tutor, then earliest; empty periods are left out', () => {
        const timetables = [
            timetable(ana.email, [entry('B', 'monday', 'Period 1', 'study'), entry('B', 'monday', 'Period 2', 'study'), entry('B', 'tuesday', 'Period 1', 'study'), entry('B', 'friday', 'Period 3', 'study')]),
            timetable(ben.email, [entry('B', 'friday', 'Period 3', 'study'), entry('B', 'tuesday', 'Period 1', 'tutored')]),
        ];
        const result = find({ timetables, tutors: [tutor('Una')], availability: [availability('Una', '09:00', '11:00')],
            eligibility: { [ana.email]: ['una@kings.test'], [ben.email]: ['una@kings.test'] } });
        expect(result.bestTimes).toEqual([
            // Two free each: Tuesday is earlier, Friday too; neither has a tutor, so earliest first.
            '2027-02-09|period 1', '2027-02-12|period 3',
            // One free each: Monday Period 2 has Una for the whole period, Monday Period 1 only partly.
            '2027-02-08|period 2', MON_P1,
        ]);
        expect(result.bestTimesTotal).toBe(4);
        expect(slot(result, '2027-02-10|period 1').free).toEqual([]);
    });

    test('the list is capped but says how many times there are', () => {
        const all = ['monday', 'tuesday', 'thursday', 'friday'].flatMap(day => ['Period 1', 'Period 2', 'Period 3'].map(label => entry('B', day, label, 'study')));
        const result = find({ students: [ana], timetables: [timetable(ana.email, all)] });
        expect(result.bestTimes).toHaveLength(FINDER_LIMITS.bestTimes);
        expect(result.bestTimesTotal).toBe(12);
        expect(result.bestTimes[0]).toBe(MON_P1);
    });
});

describe('choosing students', () => {
    const accounts = [
        { email: 'Zed@School.test', name: 'Zed', schoolId: 'partner', yearLevel: 12 },
        { email: 'amy@school.test', name: 'Amy', schoolId: 'partner', yearLevel: 11 },
        { email: 'bo@school.test', name: 'Bo', schoolId: 'other', yearLevel: 12 },
    ];

    test('by school, year level and class roster, sorted by name', () => {
        expect(selectStudents(accounts, { schoolId: 'partner' }).students.map(item => item.email)).toEqual(['amy@school.test', 'zed@school.test']);
        expect(selectStudents(accounts, { schoolId: 'partner', yearLevel: 12 }).students).toEqual([{ email: 'zed@school.test', name: 'Zed', yearLevel: 12 }]);
        expect(selectStudents(accounts, { schoolId: 'partner', classEmails: ['ZED@school.test', 'bo@school.test'] }).students.map(item => item.name)).toEqual(['Zed']);
    });

    test('past the cap nobody is compared, and the count says why', () => {
        const many = Array.from({ length: FINDER_LIMITS.students + 1 }, (_, index) => ({ email: `s${index}@school.test`, name: `S${index}`, schoolId: 'partner' }));
        expect(selectStudents(many, { schoolId: 'partner' })).toEqual({ students: [], matched: 61, overCap: true, max: 60 });
        expect(selectStudents(many.slice(1), { schoolId: 'partner' })).toMatchObject({ matched: 60, overCap: false });
        expect(selectStudents(many.slice(1), { schoolId: 'partner' }).students).toHaveLength(60);
    });
});

describe('time', () => {
    const everyPeriod = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].flatMap(day => ['Period 1', 'Period 2', 'Period 3'].map(label => entry('B', day, label, 'study')));
    const run = now => find({ students: [ana], timetables: [timetable(ana.email, everyPeriod)], now });

    test('periods already over, or under way, are marked and never ranked', () => {
        // Tuesday 9 February at 09:00: Tuesday Period 1 (08:40–09:40) is under way.
        const result = run(at('09:00', '2027-02-09'));
        const flags = id => { const { past, started } = slot(result, id); return { past, started }; };
        expect(flags(MON_P1)).toEqual({ past: true, started: true });
        expect(flags('2027-02-09|period 1')).toEqual({ past: false, started: true });
        expect(flags('2027-02-09|period 2')).toEqual({ past: false, started: false });
        expect(result.bestTimes[0]).toBe('2027-02-09|period 2');
        expect(result.bestTimes).not.toContain(MON_P1);
        expect(result.bestTimes).not.toContain('2027-02-09|period 1');
        expect(result.bestTimesTotal).toBe(10);
        // Exactly at a period's start it is under way; exactly at its end it is over.
        expect(slot(run(at('09:40', '2027-02-09')), '2027-02-09|period 2')).toMatchObject({ started: true, past: false });
        expect(slot(run(at('09:40', '2027-02-09')), '2027-02-09|period 1')).toMatchObject({ past: true });
        // Without a time nothing is past, as before.
        expect(slot(run(null), MON_P1)).toMatchObject({ past: false, started: false });
    });

    test('the finder opens on this week, or next week at the weekend in Sydney', () => {
        expect(defaultFinderWeek(at('09:00', '2027-02-12'))).toBe('2027-02-08');
        expect(defaultFinderWeek(at('23:59', '2027-02-12'))).toBe('2027-02-08');
        expect(defaultFinderWeek(at('00:00', '2027-02-13'))).toBe('2027-02-15');
        expect(defaultFinderWeek(at('23:00', '2027-02-14'))).toBe('2027-02-15');
        // 11pm UTC on Sunday is already Monday in Sydney.
        expect(defaultFinderWeek(new Date('2027-02-14T13:30:00Z'))).toBe('2027-02-15');
        expect(defaultFinderWeek(new Date('2027-02-12T12:30:00Z'))).toBe('2027-02-08');
        expect(defaultFinderWeek(new Date('2027-02-12T13:30:00Z'))).toBe('2027-02-15');
    });

    test('daylight saving: periods keep their Sydney wall-clock times either side of each change', () => {
        const withTerm4 = { ...calendar, terms: [...calendar.terms, { term: 4, start: '2027-09-27', end: '2027-12-10' }] };
        const school4 = { ...school, firstWeekLetters: [...school.firstWeekLetters, { year: 2027, term: 4, letter: 'A' }] };
        const both = ['A', 'B'].map(week => ({ ...entry(week, 'monday', 'Period 1', 'study') }));
        const monday = weekStart => slot(findFreeTime({ school: school4, calendar: withTerm4, weekStart, students: [ana], timetables: [timetable(ana.email, both)] }), `${weekStart}|period 1`);
        // Daylight saving ends on Sunday 4 April and starts on Sunday 3 October 2027.
        expect(monday('2027-03-29')).toMatchObject({ start: '2027-03-28T21:40:00.000Z', end: '2027-03-28T22:40:00.000Z' });
        expect(monday('2027-04-05')).toMatchObject({ start: '2027-04-04T22:40:00.000Z', end: '2027-04-04T23:40:00.000Z' });
        expect(monday('2027-09-27')).toMatchObject({ start: '2027-09-26T22:40:00.000Z', end: '2027-09-26T23:40:00.000Z', letter: 'A', week: 1 });
        expect(monday('2027-10-04')).toMatchObject({ start: '2027-10-03T21:40:00.000Z', end: '2027-10-03T22:40:00.000Z', letter: 'B', week: 2 });
        ['2027-03-29', '2027-04-05', '2027-09-27', '2027-10-04'].forEach(week => expect(monday(week).free).toHaveLength(1));
    });

    test('in every period each chosen student is either free or not free, exactly once', () => {
        const people = [ana, ben, cat, dan, student('Eve')];
        const timetables = [
            timetable(ana.email, everyPeriod),
            timetable(ben.email, [entry('B', 'monday', 'Period 1', 'tutored'), entry('B', 'monday', 'Period 2', 'class')]),
            timetable(cat.email, everyPeriod, { status: 'draft' }),
            timetable(dan.email, everyPeriod, { validTo: '2027-02-10' }),
        ];
        for (const [weekStart, free] of [['2027-02-08', 'both'], ['2027-02-08', 'study'], ['2027-03-29', 'both'], ['2027-04-05', 'both'], ['2027-02-01', 'both']]) {
            const result = find({ weekStart, free, students: people, timetables, bookings: [booking('09:00', '10:00')], now: at('09:00') });
            expect(result.slots.length).toBeGreaterThan(0);
            result.slots.forEach(item => {
                const emails = [...item.free, ...item.unavailable].map(person => person.email);
                expect(emails.sort()).toEqual(people.map(person => person.email).sort());
            });
        }
    });
});

describe('closed days', () => {
    const closed = { ...calendar, closedDays: [{ date: '2027-02-08', label: 'Pupil-free day' }] };

    test('a closed Monday has no periods to compare and says why; the rest of the week is unchanged', () => {
        const week = finderWeek(school, closed, '2027-02-08');
        expect(week.days[0]).toMatchObject({ date: '2027-02-08', status: 'closed', closedLabel: 'Pupil-free day', term: 1, week: 2, letter: 'B' });
        expect(week.days.slice(1).map(day => `${day.status}:${day.week}:${day.letter}`)).toEqual(Array(4).fill('school:2:B'));
        const result = find({ calendar: closed, timetables: [timetable(ana.email, [entry('B', 'monday', 'Period 1', 'study'), entry('B', 'tuesday', 'Period 1', 'study')])] });
        expect(result.slots.some(item => item.date === '2027-02-08')).toBe(false);
        expect(result.bestTimes).toEqual(['2027-02-09|period 1']);
    });

    test('a week whose term days are all closed is told apart from the holidays', () => {
        const allClosed = { ...calendar, closedDays: ['2027-02-03', '2027-02-04', '2027-02-05'].map(date => ({ date, label: '' })) };
        expect(finderWeek(school, allClosed, '2027-02-01').status).toBe('closed');
        expect(finderWeek(school, allClosed, '2027-04-12').status).toBe('holiday');
    });
});
