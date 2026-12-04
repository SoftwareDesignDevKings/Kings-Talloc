import { FACT_LIMITS, PLAN_LIMITS, UNPLACED_REASONS, buildPlan, planFacts, studentsBookedThisWeek } from '@/lib/schools/finderPlan';
import { findFreeTime } from '@/lib/schools/freeTimeFinder';

// Hand-built finder results, shaped as findFreeTime returns them, so each rule is
// tested on its own. Monday 8 February 2027 (Term 1 week 2, Week B), Sydney time.
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const dateOf = day => `2027-02-${String(8 + DAYS.indexOf(day)).padStart(2, '0')}`;
const instant = (day, time) => new Date(`${dateOf(day)}T${time}:00+11:00`).toISOString();
const person = name => ({ email: `${name.toLowerCase()}@school.test`, name, yearLevel: 12, timetable: 'confirmed', coveredDays: [], stale: [] });
const tutor = (name, changes = {}) => ({ email: `${name.toLowerCase()}@kings.test`, name, status: 'available', eligible: true, notEligibleFor: [], locations: ['onsite'], overlap: [], ...changes });
const slot = (day, period, startTime, endTime, free, tutors, changes = {}) => ({
    id: `${dateOf(day)}|${period.toLowerCase()}`, date: dateOf(day), day, term: 1, week: 2, letter: 'B', period, startTime, endTime,
    start: instant(day, startTime), end: instant(day, endTime), past: false, started: false,
    free: free.map(item => (typeof item === 'string' ? { email: `${item.toLowerCase()}@school.test`, kind: 'study', label: null } : item)),
    unavailable: [], tutors, tutorsReady: tutors.filter(item => item.status === 'available' && item.eligible).length, ...changes,
});
const week = (statuses = {}) => ({ weekStart: '2027-02-08', weekEnd: '2027-02-12', status: 'school',
    days: DAYS.map(day => ({ day, date: dateOf(day), term: 1, week: 2, letter: 'B', status: statuses[day] || 'school', periods: [] })) });
const result = (names, slots, changes = {}) => ({ week: week(), students: names.map(person), missing: [], slots, bestTimes: slots.map(item => item.id), bestTimesTotal: slots.length, tutorDays: {}, ...changes });
const summary = plan => plan.proposals.map(item => `${item.day} ${item.period} ${item.tutor.name}: ${item.students.map(student => student.name).join(', ')}`);
const reasons = plan => Object.fromEntries(plan.unplaced.map(item => [item.name, item.reason]));

describe('the suggested plan', () => {
    test('takes the period and tutor that place the most students, places each student once, and says why the rest are left out', () => {
        const plan = buildPlan(result(['Ana', 'Ben', 'Cat', 'Dan'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Una')]),
            slot('tuesday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben', 'Cat'], [tutor('Una')]),
            slot('wednesday', 'Period 1', '09:30', '10:30', ['Cat', 'Dan'], [tutor('Una')]),
        ]));
        expect(summary(plan)).toEqual(['tuesday Period 1 Una: Ana, Ben, Cat', 'wednesday Period 1 Una: Dan']);
        expect(plan.proposals[0]).toEqual({
            id: '2027-02-09|period 1|una@kings.test', slotId: '2027-02-09|period 1', date: '2027-02-09', day: 'tuesday', period: 'Period 1',
            startTime: '08:40', endTime: '09:40', start: instant('tuesday', '08:40'), end: instant('tuesday', '09:40'),
            tutor: { email: 'una@kings.test', name: 'Una' },
            students: [{ email: 'ana@school.test', name: 'Ana' }, { email: 'ben@school.test', name: 'Ben' }, { email: 'cat@school.test', name: 'Cat' }],
            warnings: [],
        });
        expect(plan).toMatchObject({ minGroup: 1, unplaced: [], truncated: false, reasons: Object.fromEntries(UNPLACED_REASONS.map(reason => [reason, 0])) });
    });

    test('ties go to the earlier period, then the tutor with fewer suggestions, then the tutor\'s name, then email', () => {
        // Same size everywhere: the earlier period wins even when listed later.
        const earlier = buildPlan(result(['Ana', 'Ben'], [
            slot('tuesday', 'Period 1', '08:40', '09:40', ['Ben'], [tutor('Una')]),
            slot('monday', 'Period 2', '09:40', '10:40', ['Ana'], [tutor('Una')]),
            slot('monday', 'Period 1', '08:40', '09:40', ['Ben'], [tutor('Una')]),
        ]));
        expect(summary(earlier)).toEqual(['monday Period 1 Una: Ben', 'monday Period 2 Una: Ana']);

        // Una already has one, so the next equal choice goes to Vic, though Una sorts first.
        const fewer = buildPlan(result(['Ana', 'Ben'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Una')]),
            slot('monday', 'Period 2', '09:40', '10:40', ['Ben'], [tutor('Una'), tutor('Vic')]),
        ]));
        expect(summary(fewer)).toEqual(['monday Period 1 Una: Ana', 'monday Period 2 Vic: Ben']);

        // Otherwise by name, then by email when names match.
        const byName = buildPlan(result(['Ana'], [slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Vic'), tutor('Una')])]));
        expect(summary(byName)).toEqual(['monday Period 1 Una: Ana']);
        const twins = [tutor('Sam', { email: 'sam.b@kings.test' }), tutor('Sam', { email: 'sam.a@kings.test' })];
        expect(buildPlan(result(['Ana'], [slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], twins)])).proposals[0].tutor.email).toBe('sam.a@kings.test');
    });

    test('the same input always gives the same plan, whatever order it arrives in', () => {
        const slots = [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben'], [tutor('Una'), tutor('Vic')]),
            slot('monday', 'Period 2', '09:40', '10:40', ['Cat', 'Dan'], [tutor('Vic'), tutor('Una')]),
            slot('tuesday', 'Period 1', '08:40', '09:40', ['Ana', 'Cat', 'Eve'], [tutor('Una')]),
        ];
        const first = buildPlan(result(['Ana', 'Ben', 'Cat', 'Dan', 'Eve'], slots));
        const shuffled = buildPlan(result(['Eve', 'Dan', 'Cat', 'Ben', 'Ana'], [...slots].reverse().map(item => ({ ...item, tutors: [...item.tutors].reverse(), free: [...item.free].reverse() }))));
        expect(shuffled).toEqual(first);
        expect(buildPlan(result(['Ana', 'Ben', 'Cat', 'Dan', 'Eve'], slots))).toEqual(first);
        expect(summary(first)).toEqual(['monday Period 1 Vic: Ben', 'monday Period 2 Una: Dan', 'tuesday Period 1 Una: Ana, Cat, Eve']);
    });

    test('a tutor is never in two suggestions that overlap, but can take back-to-back periods', () => {
        const plan = buildPlan(result(['Ana', 'Ben', 'Cat'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben'], [tutor('Una')]),
            // Overlaps Period 1 (unusual bell times, but possible).
            slot('monday', 'Sport', '09:00', '10:00', ['Cat'], [tutor('Una')]),
        ]));
        expect(summary(plan)).toEqual(['monday Period 1 Una: Ana, Ben']);
        expect(reasons(plan)).toEqual({ Cat: 'noTutor' });

        const backToBack = buildPlan(result(['Ana', 'Cat'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Una')]),
            slot('monday', 'Period 2', '09:40', '10:40', ['Cat'], [tutor('Una')]),
        ]));
        expect(summary(backToBack)).toEqual(['monday Period 1 Una: Ana', 'monday Period 2 Una: Cat']);
    });

    test('a tutor must be eligible for every student in the suggestion and available for the whole period', () => {
        const plan = buildPlan(result(['Ana', 'Ben', 'Cat'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben', 'Cat'], [
                tutor('Una', { eligible: false, notEligibleFor: ['ben@school.test'] }),
                tutor('Vic', { eligible: false, notEligibleFor: ['ana@school.test', 'cat@school.test'] }),
                // Partly free or already booked never counts, whoever they are eligible for.
                tutor('Pat', { status: 'partial' }), tutor('Bea', { status: 'booked' }),
            ]),
        ]));
        expect(summary(plan)).toEqual(['monday Period 1 Una: Ana, Cat', 'monday Period 1 Vic: Ben']);

        const onlyPartial = buildPlan(result(['Ana'], [slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Pat', { status: 'partial' })])]));
        expect(onlyPartial.proposals).toEqual([]);
        expect(reasons(onlyPartial)).toEqual({ Ana: 'noTutor' });
    });

    test('someone who is both a student and a tutor is never in two overlapping suggestions, nor their own student', () => {
        // Pia (a student) also tutors. She takes Ana and Ben; Una, eligible only for Pia, cannot also tutor Pia then.
        const pia = tutor('Pia', { email: 'pia@school.test' });
        const both = buildPlan(result(['Ana', 'Ben', 'Pia'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben', 'Pia'], [pia, tutor('Una', { eligible: false, notEligibleFor: ['ana@school.test', 'ben@school.test'] })]),
        ]));
        expect(summary(both)).toEqual(['monday Period 1 Pia: Ana, Ben']);
        expect(reasons(both)).toEqual({ Pia: 'noTutor' });

        // Placed as a student first, she is not then picked to tutor an overlapping period.
        const student = buildPlan(result(['Ana', 'Ben', 'Pia', 'Cat'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben', 'Pia'], [tutor('Una')]),
            slot('monday', 'Sport', '09:00', '10:00', ['Cat'], [pia]),
        ]));
        expect(summary(student)).toEqual(['monday Period 1 Una: Ana, Ben, Pia']);
        expect(reasons(student)).toEqual({ Cat: 'noTutor' });

        // Tutoring first, she is not then placed as a student in an overlapping period.
        const tutoring = buildPlan(result(['Ana', 'Ben', 'Cat', 'Pia'], [
            slot('monday', 'Sport', '09:00', '10:00', ['Ana', 'Ben', 'Cat'], [pia]),
            slot('monday', 'Period 1', '08:40', '09:40', ['Pia'], [tutor('Una')]),
        ]));
        expect(summary(tutoring)).toEqual(['monday Sport Pia: Ana, Ben, Cat']);
        expect(reasons(tutoring)).toEqual({ Pia: 'noTutor' });
    });

    test('periods under way, over, or on a closed day are never suggested', () => {
        const base = result(['Ana', 'Ben', 'Cat'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana'], [tutor('Una')], { started: true, past: true }),
            slot('monday', 'Period 2', '09:40', '10:40', ['Ben'], [tutor('Una')], { started: true }),
            slot('tuesday', 'Period 1', '08:40', '09:40', ['Cat'], [tutor('Una')]),
        ], { week: week({ tuesday: 'closed' }) });
        const plan = buildPlan(base);
        expect(plan.proposals).toEqual([]);
        expect(reasons(plan)).toEqual({ Ana: 'noFreePeriod', Ben: 'noFreePeriod', Cat: 'noFreePeriod' });
    });

    test('the smallest group leaves out groups below it, and is kept from 1 to 3', () => {
        const slots = [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben'], [tutor('Una')]),
            slot('monday', 'Period 2', '09:40', '10:40', ['Cat'], [tutor('Una')]),
        ];
        const two = buildPlan(result(['Ana', 'Ben', 'Cat'], slots), { minGroup: 2 });
        expect(summary(two)).toEqual(['monday Period 1 Una: Ana, Ben']);
        expect(reasons(two)).toEqual({ Cat: 'groupTooSmall' });
        expect(two.reasons.groupTooSmall).toBe(1);
        expect(buildPlan(result(['Ana', 'Ben', 'Cat'], slots), { minGroup: 3 }).proposals).toEqual([]);
        expect(buildPlan(result(['Ana'], slots), { minGroup: 0 }).minGroup).toBe(1);
        expect(buildPlan(result(['Ana'], slots), { minGroup: 9 }).minGroup).toBe(PLAN_LIMITS.minGroup.max);
        expect(PLAN_LIMITS).toEqual({ minGroup: { min: 1, max: 3, default: 1 }, proposals: 12 });
    });

    test(`stops at ${PLAN_LIMITS.proposals} suggestions and says the rest did not fit`, () => {
        const names = Array.from({ length: 14 }, (_, index) => `S${String(index).padStart(2, '0')}`);
        const periods = DAYS.flatMap(day => ['1', '2', '3'].map((label, index) => ({ day, period: `Period ${label}`, from: `${8 + index}:00`.padStart(5, '0'), to: `${9 + index}:00`.padStart(5, '0') })));
        const slots = names.map((name, index) => slot(periods[index].day, periods[index].period, periods[index].from, periods[index].to, [name], [tutor('Una')]));
        const plan = buildPlan(result(names, slots));
        expect(plan.proposals).toHaveLength(12);
        expect(plan.truncated).toBe(true);
        expect(plan.unplaced.map(item => `${item.name}:${item.reason}`)).toEqual(['S12:planFull', 'S13:planFull']);
        // Exactly the limit is not cut off.
        expect(buildPlan(result(names.slice(0, 12), slots.slice(0, 12))).truncated).toBe(false);
    });

    test('each reason a student is left out', () => {
        const plan = buildPlan(result(['Ana', 'Ben', 'Cat', 'Dan', 'Eve'], [
            slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Dan', 'Eve'], [tutor('Una', { eligible: false, notEligibleFor: ['dan@school.test'] })]),
        ], { missing: [{ email: 'ben@school.test', name: 'Ben', reason: 'draft' }] }), { booked: ['EVE@school.test'] });
        expect(summary(plan)).toEqual(['monday Period 1 Una: Ana']);
        expect(plan.unplaced).toEqual([
            { email: 'eve@school.test', name: 'Eve', reason: 'bookedThisWeek' },
            { email: 'ben@school.test', name: 'Ben', reason: 'noTimetable' },
            { email: 'cat@school.test', name: 'Cat', reason: 'noFreePeriod' },
            { email: 'dan@school.test', name: 'Dan', reason: 'noTutor' },
        ]);
        expect(plan.reasons).toEqual({ bookedThisWeek: 1, noTimetable: 1, noFreePeriod: 1, noTutor: 1, groupTooSmall: 0, planFull: 0 });
    });

    test('a student with a pending request then is still suggested, with a warning that booking declines it', () => {
        const pending = { start: instant('monday', '09:00'), end: instant('monday', '09:30') };
        const plan = buildPlan(result(['Ana', 'Ben'], [
            slot('monday', 'Period 1', '08:40', '09:40', [{ email: 'ana@school.test', kind: 'study', label: null, pendingRequest: pending }, 'Ben'], [tutor('Una')]),
        ]));
        expect(plan.proposals[0].students.map(student => student.name)).toEqual(['Ana', 'Ben']);
        expect(plan.proposals[0].warnings).toEqual([{ type: 'pendingRequest', student: { email: 'ana@school.test', name: 'Ana' }, ...pending }]);
    });

    test('an empty finder answer (holidays, too many students) gives an empty plan', () => {
        expect(buildPlan({ week: { ...week(), status: 'holiday' }, students: [], missing: [], slots: [], bestTimes: [] }))
            .toEqual({ minGroup: 1, proposals: [], unplaced: [], reasons: Object.fromEntries(UNPLACED_REASONS.map(reason => [reason, 0])), truncated: false });
    });
});

describe('students booked this week', () => {
    const at = (day, time) => new Date(instant(day, time));
    const session = changes => ({ id: 's', start: at('monday', '08:40'), end: at('monday', '09:40'), staff: [{ value: 'una@kings.test' }],
        students: [{ value: 'Ana@School.test' }], workType: 'work', ...changes });
    test('approved tutoring sessions anywhere in the week count; pending requests, general Work, coaching and other weeks do not', () => {
        expect(studentsBookedThisWeek(week(), [
            session(),
            session({ id: 'friday', students: [{ value: 'ben@school.test' }], start: at('friday', '15:00'), end: at('friday', '16:00') }),
            session({ id: 'pending', students: [{ value: 'cat@school.test' }], createdByStudent: true, approvalStatus: 'pending' }),
            session({ id: 'approvedRequest', students: [{ value: 'dan@school.test' }], createdByStudent: true, approvalStatus: 'approved' }),
            session({ id: 'work', students: [] }),
            session({ id: 'coaching', students: [{ value: 'eve@school.test' }], workType: 'coaching' }),
            session({ id: 'lastWeek', students: [{ value: 'fay@school.test' }], start: new Date('2027-02-05T09:00:00+11:00'), end: new Date('2027-02-05T10:00:00+11:00') }),
            session({ id: 'saturday', students: [{ value: 'gus@school.test' }], start: new Date('2027-02-13T09:00:00+11:00'), end: new Date('2027-02-13T10:00:00+11:00') }),
        ])).toEqual(['ana@school.test', 'ben@school.test', 'dan@school.test']);
        expect(studentsBookedThisWeek(null, [session()])).toEqual([]);
    });
});

describe('with the real finder', () => {
    // As in freeTimeFinder.test.js: Term 1 2027 from Wednesday 3 February.
    const calendar = { id: 'cal', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }] };
    const school = { id: 'partner', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }], weekOverrides: {},
        bellTimes: { periods: [{ label: 'Period 1', start: '08:40', end: '09:40' }, { label: 'Period 2', start: '09:40', end: '10:40' }], weekdays: {} } };
    const entry = (day, periodLabel) => ({ week: 'B', day, period: periodLabel, kind: 'study' });
    const timetable = (email, entries) => ({ studentEmail: email, schoolId: 'partner', validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', entries });
    const students = ['Ana', 'Ben', 'Cat'].map(name => ({ email: `${name.toLowerCase()}@school.test`, name, yearLevel: 12 }));
    const run = (bookings = []) => {
        const found = findFreeTime({ school, calendar, weekStart: '2027-02-08', students, now: new Date('2027-02-07T10:00:00+11:00'), bookings,
            timetables: students.map(student => timetable(student.email, [entry('monday', 'Period 1'), entry('tuesday', 'Period 2')])),
            tutors: [{ email: 'una@kings.test', name: 'Una Tutor' }],
            availability: [{ id: 'a', tutor: 'una@kings.test', start: new Date('2027-02-08T08:00:00+11:00'), end: new Date('2027-02-09T12:00:00+11:00'), workType: ['work'] }],
            eligibility: Object.fromEntries(students.map(student => [student.email, ['una@kings.test']])) });
        return buildPlan(found, { booked: studentsBookedThisWeek(found.week, bookings) });
    };

    test('after a suggestion is booked, those students are not suggested again anywhere in the week', () => {
        const before = run();
        expect(summary(before)).toEqual(['monday Period 1 Una Tutor: Ana, Ben, Cat']);
        const saved = { id: 'new', start: new Date(before.proposals[0].start), end: new Date(before.proposals[0].end), staff: [{ value: 'una@kings.test' }],
            students: before.proposals[0].students.map(student => ({ value: student.email })), workType: 'work', approvalStatus: 'approved' };
        const after = run([saved]);
        // They are all still free on Tuesday, but already have their session this week.
        expect(after.proposals).toEqual([]);
        expect(after.unplaced.map(item => item.reason)).toEqual(['bookedThisWeek', 'bookedThisWeek', 'bookedThisWeek']);
    });
});

describe('the facts', () => {
    // Distinctive names and emails, so any leak is easy to find.
    const students = [
        { ...person('Zephyrine Quartermaine'), email: 'zephyrine.q@pupils.example' },
        { ...person('Bartholomew Okonkwo'), email: 'b.okonkwo@pupils.example' },
        { ...person('Ottoline Vasquez-Hale'), email: 'ottoline@pupils.example' },
    ];
    const tutors = [tutor('Thaddeus Wolfenden', { email: 'thaddeus.w@tutors.example' }), tutor('Marisol Featherstonehaugh', { email: 'marisol.f@tutors.example' })];
    const fixture = () => {
        const [zep, bart, otto] = students.map(student => student.email);
        const slots = [
            slot('monday', 'Period 1', '08:40', '09:40', [{ email: zep, kind: 'study', label: 'Study with Mr Wolfenden', pendingRequest: { start: instant('monday', '09:00'), end: instant('monday', '09:30') } }, { email: bart, kind: 'study', label: null }],
                [tutors[0], { ...tutors[1], status: 'partial' }]),
            slot('tuesday', 'Period 2', '09:40', '10:40', [{ email: otto, kind: 'tutored', label: 'Enterprise Computing' }], [tutors[1]]),
            slot('wednesday', 'Period 1', '09:30', '10:30', [], []),
        ];
        return result([], slots, {
            students, missing: [], bestTimes: [slots[0].id, slots[1].id], bestTimesTotal: 2,
            week: { ...week({ thursday: 'closed', friday: 'holiday' }),
                // A closed day named after a person, as staff may type it.
                days: week({ thursday: 'closed', friday: 'holiday' }).days.map(day => ({ ...day, ...(day.day === 'thursday' && { closedLabel: 'Farewell for Thaddeus Wolfenden' }), ...(day.day === 'friday' && { term: null, week: null, letter: null }) })) },
            tutorDays: { 'thaddeus.w@tutors.example': { '2027-02-08': [] } },
        });
    };
    // Also a class named after a student, as Canvas allows: only whether a class was chosen may be sent.
    const CONTEXT = { schoolName: 'Partner High', oneClass: true, classLabel: 'Tutoring - Bartholomew Okonkwo (TUT-OKONKWO)', yearLevel: 12, free: 'study' };

    test('carry the figures the page and the summary need, with tutors numbered and no names', () => {
        const found = fixture();
        const plan = buildPlan(found);
        const facts = planFacts(found, plan, CONTEXT);
        expect(facts).toEqual({
            school: 'Partner High',
            filters: { yearLevel: 12, oneClass: true, countsAsFree: 'study periods only' },
            week: { start: '2027-02-08', end: '2027-02-12', term: 1, weekOfTerm: 2, letter: 'B',
                closedDays: [{ day: 'Thursday', date: '2027-02-11' }], holidayDays: ['Friday'] },
            students: 3, studentsWithoutTimetable: 0,
            bestTimes: [
                { day: 'Monday', period: 'Period 1', startTime: '08:40', endTime: '09:40', freeCount: 2, of: 3, tutorsForEveryone: 1, tutorsForSome: 1 },
                { day: 'Tuesday', period: 'Period 2', startTime: '09:40', endTime: '10:40', freeCount: 1, of: 3, tutorsForEveryone: 1, tutorsForSome: 1 },
            ],
            bestTimesTotal: 2, smallestGroup: 1,
            proposals: [
                { day: 'Monday', period: 'Period 1', startTime: '08:40', endTime: '09:40', studentCount: 2, tutorNumber: 1 },
                { day: 'Tuesday', period: 'Period 2', startTime: '09:40', endTime: '10:40', studentCount: 1, tutorNumber: 2 },
            ],
            studentsPlaced: 3, planFull: false,
            notPlaced: { bookedThisWeek: 0, noTimetable: 0, noFreePeriod: 0, noTutor: 0, groupTooSmall: 0, planFull: 0 },
            daysWithNoTutor: ['Wednesday'],
            pendingRequestWarnings: 1,
        });
    });

    test('contain no student, tutor, class or closed-day name and no email address anywhere', () => {
        const found = fixture();
        const facts = planFacts(found, buildPlan(found), CONTEXT);
        const strings = [];
        const walk = value => {
            if (typeof value === 'string') strings.push(value);
            else if (Array.isArray(value)) value.forEach(walk);
            else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => { strings.push(key); walk(item); });
        };
        walk(facts);
        expect(strings.length).toBeGreaterThan(20);
        const forbidden = [...[...students, ...tutors].flatMap(item => [item.email, ...item.name.split(/[\s-]+/)]), 'Tutoring', 'TUT-OKONKWO', 'Farewell']
            .map(text => text.toLowerCase());
        for (const text of strings) {
            expect(text).not.toContain('@');
            for (const word of forbidden) expect(text.toLowerCase()).not.toContain(word);
        }
        expect(facts.bestTimes.length).toBeLessThanOrEqual(FACT_LIMITS.bestTimes);
    });

    test('keep the school\'s name, cut period labels to 40 characters, and drop either if it holds an email', () => {
        const long = `Period 1 ${'x'.repeat(60)}`;
        const found = result(['Ana'], [slot('monday', long, '08:40', '09:40', ['Ana'], [tutor('Una')])]);
        const facts = planFacts(found, buildPlan(found), { schoolName: 'Partner High' });
        expect(facts.school).toBe('Partner High');
        expect(facts.bestTimes[0].period).toBe(long.slice(0, 40));
        expect(facts.proposals[0].period).toHaveLength(40);
        expect(planFacts(found, buildPlan(found), { schoolName: 'Ask jo@school.test' }).school).toBeNull();
        expect(facts.filters.oneClass).toBe(false);
    });

    test('count tutors for everyone free and for some of them, so mixed eligibility never reads as no tutor', () => {
        // Ana and Ben are free; Una suits only Ana and Vic only Ben.
        const found = result(['Ana', 'Ben'], [slot('monday', 'Period 1', '08:40', '09:40', ['Ana', 'Ben'], [
            tutor('Una', { eligible: false, notEligibleFor: ['ben@school.test'] }), tutor('Vic', { eligible: false, notEligibleFor: ['ana@school.test'] }),
            tutor('Pat', { status: 'partial' }),
        ])]);
        const plan = buildPlan(found);
        expect(summary(plan)).toEqual(['monday Period 1 Una: Ana', 'monday Period 1 Vic: Ben']);
        expect(planFacts(found, plan).bestTimes[0]).toMatchObject({ freeCount: 2, tutorsForEveryone: 0, tutorsForSome: 2 });
    });
});
