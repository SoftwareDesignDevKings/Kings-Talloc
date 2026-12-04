import { availableIntervals, rangesOverlap, staleEntries, timetableStatus } from '@/lib/schools/studentTimetable';
import { cleanTimetable, matchPeriods } from '@/lib/schools/timetableValidation';

// Fixture dates only, as in schoolCalendar.test.js. Term 1 starts on Wednesday
// 3 February 2027 (week 1 is Week A); Sydney daylight saving ends on Sunday 4 April.
const calendar = { id: 'cal', year: 2027, terms: [
    { term: 1, start: '2027-02-03', end: '2027-04-09' },
    { term: 2, start: '2027-04-27', end: '2027-07-02' },
    { term: 3, start: '2027-07-20', end: '2027-09-24' },
] };
const period = (label, start, end) => ({ label, start, end });
const school = {
    id: 'partner', calendarId: 'cal',
    firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }, { year: 2027, term: 2, letter: 'B' }],
    weekOverrides: {},
    bellTimes: {
        periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40'), period('Period 3', '11:20', '12:20')],
        // Wednesdays start later and have no Period 3.
        weekdays: { wednesday: [period('Period 1', '09:30', '10:30'), period('Period 2', '10:30', '11:30')] },
    },
};
const entry = (week, day, periodLabel, kind, label) => ({ week, day, period: periodLabel, kind, ...(label && { label }) });
const timetable = (entries, changes = {}) => ({ schoolId: 'partner', validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', source: 'manual', entries, ...changes });
const intervals = (value, from, to, target = school) => availableIntervals(value, target, calendar, { from, to }).intervals;
const brief = list => list.map(item => `${item.date} ${item.week} ${item.period} ${item.kind}`);

describe('available intervals', () => {
    test('Week A and Week B entries apply only in their own weeks, at real instants', () => {
        const value = timetable([
            entry('A', 'wednesday', 'Period 1', 'tutored', 'Enterprise Computing'),
            entry('B', 'monday', 'Period 1', 'study', 'Study'),
            entry('B', 'monday', 'Period 2', 'class', 'Maths Adv'),
        ]);
        expect(intervals(value, '2027-02-01', '2027-02-14')).toEqual([
            // Wednesday's own bell times, not the default day's.
            { start: new Date('2027-02-02T22:30:00Z'), end: new Date('2027-02-02T23:30:00Z'), date: '2027-02-03', term: 1, week: 'A',
                day: 'wednesday', period: 'Period 1', kind: 'tutored', label: 'Enterprise Computing' },
            { start: new Date('2027-02-07T21:40:00Z'), end: new Date('2027-02-07T22:40:00Z'), date: '2027-02-08', term: 1, week: 'B',
                day: 'monday', period: 'Period 1', kind: 'study', label: 'Study' },
        ]);
        // Week 3 is Week A again, so the Week B Monday entry is skipped.
        expect(brief(intervals(value, '2027-02-15', '2027-02-21'))).toEqual(['2027-02-17 A Period 1 tutored']);
    });

    test('class entries and periods with no entry are never available', () => {
        const value = timetable([entry('A', 'friday', 'Period 2', 'class', 'Maths Adv'), entry('A', 'friday', 'Period 3', 'study')]);
        // Period 1 is not entered and Period 2 is a class: only Period 3 counts.
        expect(brief(intervals(value, '2027-02-05', '2027-02-05'))).toEqual(['2027-02-05 A Period 3 study']);
        expect(intervals(timetable([]), '2027-02-01', '2027-04-09')).toEqual([]);
    });

    test('a draft never counts, however complete', () => {
        const value = timetable([entry('A', 'friday', 'Period 3', 'study')], { status: 'draft' });
        expect(availableIntervals(value, school, calendar, { from: '2027-02-01', to: '2027-04-09' })).toEqual({ intervals: [], staleEntries: [] });
        expect(intervals({ ...value, status: undefined }, '2027-02-01', '2027-04-09')).toEqual([]);
    });

    test('the validity range is inclusive at both ends and clips the requested range', () => {
        const value = timetable([entry('A', 'wednesday', 'Period 1', 'study'), entry('A', 'friday', 'Period 3', 'study')], { validFrom: '2027-02-03', validTo: '2027-02-05' });
        expect(brief(intervals(value, '2027-01-01', '2027-12-31'))).toEqual(['2027-02-03 A Period 1 study', '2027-02-05 A Period 3 study']);
        expect(brief(intervals({ ...value, validFrom: '2027-02-04' }, '2027-02-01', '2027-02-28'))).toEqual(['2027-02-05 A Period 3 study']);
        expect(brief(intervals({ ...value, validTo: '2027-02-04' }, '2027-02-01', '2027-02-28'))).toEqual(['2027-02-03 A Period 1 study']);
        expect(intervals(value, '2027-02-06', '2027-03-01')).toEqual([]);
        // A backwards or unreadable request range has nothing in it.
        expect(intervals(value, '2027-02-05', '2027-02-03')).toEqual([]);
        expect(intervals(value, 'not a date', '2027-02-05')).toEqual([]);
    });

    test('days before, between and after terms, and weekends, are skipped', () => {
        const value = timetable(['monday', 'tuesday', 'friday'].flatMap(day => ['A', 'B'].map(week => entry(week, day, 'Period 1', 'study'))));
        // Term 1 starts on a Wednesday, so the Monday and Tuesday of week 1 are holidays.
        expect(brief(intervals(value, '2027-01-30', '2027-02-07'))).toEqual(['2027-02-05 A Period 1 study']);
        // Term 1 ends Friday 9 April; Term 2 starts Tuesday 27 April as Week B.
        expect(brief(intervals(value, '2027-04-09', '2027-04-30'))).toEqual([
            '2027-04-09 B Period 1 study', '2027-04-27 B Period 1 study', '2027-04-30 B Period 1 study',
        ]);
    });

    test('weeks without a Week A/B letter are skipped rather than guessed', () => {
        const value = timetable([entry('A', 'monday', 'Period 1', 'study'), entry('B', 'monday', 'Period 1', 'study')]);
        // Term 3 has no first-week letter.
        expect(intervals(value, '2027-07-19', '2027-09-24')).toEqual([]);
        expect(brief(intervals(value, '2027-07-26', '2027-08-01', { ...school, weekOverrides: { '2027-07-26': 'B' } }))).toEqual(['2027-07-26 B Period 1 study']);
    });

    test('period times follow Sydney daylight saving on either side of the change', () => {
        const value = timetable([entry('A', 'friday', 'Period 3', 'study'), entry('B', 'friday', 'Period 3', 'study'), entry('B', 'monday', 'Period 1', 'tutored')]);
        const [before, monday, after, extra] = intervals(value, '2027-04-02', '2027-04-09');
        // 11:20 AEDT, then 8:40 and 11:20 AEST after the clocks go back on Sunday 4 April.
        expect(before).toMatchObject({ date: '2027-04-02', week: 'A', start: new Date('2027-04-02T00:20:00Z'), end: new Date('2027-04-02T01:20:00Z') });
        expect(monday).toMatchObject({ date: '2027-04-05', week: 'B', start: new Date('2027-04-04T22:40:00Z'), end: new Date('2027-04-04T23:40:00Z') });
        expect(after).toMatchObject({ date: '2027-04-09', week: 'B', start: new Date('2027-04-09T01:20:00Z') });
        expect(extra).toBeUndefined();
    });

    test('an entry for a period the school renamed is reported, not given wrong times', () => {
        const value = timetable([entry('A', 'friday', 'Period 3', 'study'), entry('A', 'friday', 'Period 2', 'tutored', 'Software Engineering'), entry('A', 'wednesday', 'Period 3', 'class')]);
        const renamed = { ...school, bellTimes: { ...school.bellTimes, periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40'), period('Period 3A', '11:20', '12:20')] } };
        const result = availableIntervals(value, renamed, calendar, { from: '2027-02-05', to: '2027-02-05' });
        expect(brief(result.intervals)).toEqual(['2027-02-05 A Period 2 tutored']);
        // Wednesday never had a Period 3, whatever its kind.
        expect(result.staleEntries).toEqual([entry('A', 'friday', 'Period 3', 'study'), entry('A', 'wednesday', 'Period 3', 'class')]);
        expect(staleEntries(value, school)).toEqual([entry('A', 'wednesday', 'Period 3', 'class')]);
    });

    test('a closed day in term yields nothing, and the days around it and the Week A/B cycle are unchanged', () => {
        const value = timetable(['monday', 'tuesday'].flatMap(day => ['A', 'B'].map(week => entry(week, day, 'Period 1', 'study'))));
        const closed = { ...calendar, closedDays: [{ date: '2027-02-08', label: 'Pupil-free day' }] };
        const run = termCalendar => brief(availableIntervals(value, school, termCalendar, { from: '2027-02-08', to: '2027-02-16' }).intervals);
        expect(run(calendar)).toEqual(['2027-02-08 B Period 1 study', '2027-02-09 B Period 1 study', '2027-02-15 A Period 1 study', '2027-02-16 A Period 1 study']);
        expect(run(closed)).toEqual(['2027-02-09 B Period 1 study', '2027-02-15 A Period 1 study', '2027-02-16 A Period 1 study']);
    });

    test('period labels match regardless of case and spacing, and the school\'s spelling is returned', () => {
        expect(intervals(timetable([entry('A', 'friday', ' period 3 ', 'study')]), '2027-02-05', '2027-02-05')[0].period).toBe('Period 3');
    });

    test('a timetable is only read with its own school\'s bell times and calendar, positively identified', () => {
        const value = timetable([entry('A', 'friday', 'Period 3', 'study')]);
        const run = (target, termCalendar, item = value) => availableIntervals(item, target, termCalendar, { from: '2027-02-05', to: '2027-02-05' }).intervals;
        expect(run(school, calendar)).toHaveLength(1);
        expect(run({ ...school, id: 'another' }, calendar)).toEqual([]);
        // A school read straight from its document has no id, so it cannot be trusted.
        const { id: _schoolId, ...withoutId } = school;
        expect(run(withoutId, calendar)).toEqual([]);
        const { id: _calendarId, ...calendarWithoutId } = calendar;
        expect(run(school, calendarWithoutId)).toEqual([]);
        expect(run(school, { ...calendar, id: 'another-calendar' })).toEqual([]);
        expect(run(school, null)).toEqual([]);
        expect(run(school, calendar, { ...value, schoolId: undefined })).toEqual([]);
    });
});

describe('timetable status', () => {
    const saved = (validFrom, validTo, status = 'confirmed', schoolId = 'partner') => ({ id: `${validFrom}-${schoolId}`, schoolId, validFrom, validTo, status });

    test('the timetable in force wins, then the next to start, then an ended one is out of date', () => {
        const term1 = saved('2027-02-03', '2027-04-09');
        const term2 = saved('2027-04-27', '2027-07-02', 'draft');
        expect(timetableStatus([term2, term1], 'partner', '2027-03-01')).toEqual({ status: 'confirmed', timetable: term1 });
        expect(timetableStatus([term1, term2], 'partner', '2027-04-15')).toEqual({ status: 'draft', timetable: term2 });
        expect(timetableStatus([term1, term2], 'partner', '2027-07-03')).toEqual({ status: 'expired', timetable: term2 });
        expect(timetableStatus([term1], 'partner', '2027-04-09').status).toBe('confirmed');
    });

    test('students with no school or no timetable at their school say so', () => {
        expect(timetableStatus([], null, '2027-03-01')).toEqual({ status: 'noSchool', timetable: null });
        expect(timetableStatus([], 'partner', '2027-03-01')).toEqual({ status: 'none', timetable: null });
        // A timetable from a previous school does not count at the new one.
        expect(timetableStatus([saved('2027-02-03', '2027-12-01', 'confirmed', 'old')], 'partner', '2027-03-01').status).toBe('none');
    });

    test('ranges overlap when they share any day', () => {
        const term1 = { validFrom: '2027-02-03', validTo: '2027-04-09' };
        expect(rangesOverlap(term1, { validFrom: '2027-04-09', validTo: '2027-05-01' })).toBe(true);
        expect(rangesOverlap(term1, { validFrom: '2027-01-01', validTo: '2027-02-03' })).toBe(true);
        expect(rangesOverlap(term1, { validFrom: '2027-04-10', validTo: '2027-05-01' })).toBe(false);
    });
});

describe('validation', () => {
    const input = (changes = {}) => ({ schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', entries: [entry('A', 'monday', 'Period 1', 'study', '  Study ')], ...changes });

    test('timetables keep trimmed entries, default to a manual draft and drop empty labels', () => {
        expect(cleanTimetable({ ...input(), extra: 'ignored', entries: [entry('A', 'monday', ' Period 1 ', 'study', '  Study '), { ...entry('B', 'friday', 'Period 3', 'class'), label: '   ' }] }))
            .toEqual({ schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'draft', source: 'manual',
                entries: [entry('A', 'monday', 'Period 1', 'study', 'Study'), entry('B', 'friday', 'Period 3', 'class')] });
        expect(cleanTimetable(input({ status: 'confirmed' })).status).toBe('confirmed');
        expect(cleanTimetable(input({ source: 'upload' })).source).toBe('upload');
        expect(cleanTimetable(input({ validTo: '2027-02-03', entries: [] })).entries).toEqual([]);
    });

    test.each([
        [null, 'Invalid timetable.'],
        [input({ schoolId: '../schools/x' }), 'Choose a valid school.'],
        [input({ validFrom: '2027-02-30' }), 'Enter the dates this timetable applies from and to.'],
        [input({ validFrom: '2027-04-10' }), 'cannot end before it starts'],
        [input({ validFrom: '2027-01-01', validTo: '2028-01-02' }), 'at most a year'],
        [input({ status: 'approved' }), 'either a draft or confirmed'],
        [input({ source: 'claude' }), 'Unknown timetable source.'],
        [input({ entries: 'all free' }), 'Invalid timetable periods.'],
        [input({ entries: Array.from({ length: 201 }, () => entry('A', 'monday', 'Period 1', 'study')) }), 'Invalid timetable periods.'],
        [input({ entries: [entry('C', 'monday', 'Period 1', 'study')] }), 'Week A or B'],
        [input({ entries: [entry('A', 'saturday', 'Period 1', 'study')] }), 'Monday to Friday'],
        [input({ entries: [entry('A', 'monday', '', 'study')] }), 'Each entry needs a period.'],
        [input({ entries: [entry('A', 'monday', 'Period 1', 'free')] }), 'Week A Monday Period 1 must be study, tutored or class.'],
        [input({ entries: [entry('A', 'monday', 'Period 1', 'study', 'x'.repeat(61))] }), 'up to 60 characters'],
        [input({ entries: [entry('A', 'monday', 'Period 1', 'study'), entry('A', 'monday', 'period 1 ', 'class')] }), 'entered more than once'],
        [input({ status: 'confirmed', entries: [] }), 'Enter at least one period before confirming.'],
    ])('rejects an invalid timetable %#', (value, message) => expect(() => cleanTimetable(value)).toThrow(message));

    test('entries take the school\'s spelling of each weekday\'s periods and are sorted by week, day and time', () => {
        expect(matchPeriods([entry('B', 'monday', 'period 1', 'study'), entry('A', 'friday', 'PERIOD 3', 'class'), entry('A', 'friday', 'Period 1', 'tutored'), entry('A', 'monday', 'Period 2', 'study')], school))
            .toEqual([entry('A', 'monday', 'Period 2', 'study'), entry('A', 'friday', 'Period 1', 'tutored'), entry('A', 'friday', 'Period 3', 'class'), entry('B', 'monday', 'Period 1', 'study')]);
        expect(() => matchPeriods([entry('A', 'wednesday', 'Period 3', 'study')], school)).toThrow('Period 3 is not a Wednesday period at this school.');
        expect(() => matchPeriods([entry('A', 'monday', 'Period 1', 'study')], { bellTimes: { periods: [] } })).toThrow('not a Monday period');
    });
});
