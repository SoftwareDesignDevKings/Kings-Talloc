import { DateTime } from 'luxon';
import { closedDayFor, periodTimes, periodsFor, schoolWeek, termFor, weekLetterFor, weekStartOf } from '@/lib/schools/schoolCalendar';
import { cleanBellTimes, cleanCalendar, cleanPeriods, cleanSchool, cleanStudentLink } from '@/lib/schools/schoolValidation';
import { DateTime, Settings } from 'luxon';

// Pin "today" so date-based pruning of saved letters and overrides keeps these fixtures.
Settings.now = () => Date.parse('2027-02-01T00:00:00+11:00');

// Fixture dates only. Term 1 starts on a Wednesday; Sydney daylight saving ends
// on Sunday 4 April 2027 and starts on Sunday 3 October 2027.
const calendar = { year: 2027, terms: [
    { term: 1, start: '2027-02-03', end: '2027-04-09' },
    { term: 2, start: '2027-04-27', end: '2027-07-02' },
    { term: 4, start: '2027-09-29', end: '2027-12-10' },
] };
const school = { firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }, { year: 2027, term: 4, letter: 'B' }], weekOverrides: {} };
const period = (label, start, end) => ({ label, start, end });

describe('terms and Week A/B', () => {
    test('a date belongs to the term whose inclusive range contains it, otherwise to none', () => {
        expect(termFor(calendar, '2027-02-03').term).toBe(1);
        expect(termFor(calendar, '2027-04-09').term).toBe(1);
        expect(termFor(calendar, '2027-02-02')).toBeNull();
        expect(termFor(calendar, '2027-04-20')).toBeNull();
        expect(termFor(calendar, 'not a date')).toBeNull();
        expect(termFor(null, '2027-02-03')).toBeNull();
    });

    test('a term starting mid-week makes that whole Monday-to-Sunday week week 1', () => {
        expect(schoolWeek(school, calendar, '2027-02-03')).toEqual({ term: 1, week: 1, weekStart: '2027-02-01', letter: 'A' });
        expect(weekLetterFor(school, calendar, '2027-02-07')).toBe('A');
        expect(schoolWeek(school, calendar, '2027-02-08')).toMatchObject({ week: 2, letter: 'B' });
        expect(schoolWeek(school, calendar, '2027-02-15')).toMatchObject({ week: 3, letter: 'A' });
        // The Monday and Tuesday before the term starts are still holidays.
        expect(schoolWeek(school, calendar, '2027-02-01')).toBeNull();
        expect(weekLetterFor(school, calendar, '2027-02-02')).toBeNull();
    });

    test('week counting is unaffected by the daylight-saving changes in April and October', () => {
        expect(schoolWeek(school, calendar, '2027-04-04')).toMatchObject({ week: 9, letter: 'A' });
        expect(schoolWeek(school, calendar, '2027-04-05')).toMatchObject({ week: 10, letter: 'B' });
        expect(schoolWeek(school, calendar, '2027-10-03')).toMatchObject({ term: 4, week: 1, letter: 'B' });
        expect(schoolWeek(school, calendar, '2027-10-04')).toMatchObject({ week: 2, letter: 'A' });
        expect(schoolWeek(school, calendar, '2027-10-11')).toMatchObject({ week: 3, letter: 'B' });
    });

    test('instants are read as Sydney dates, not UTC dates', () => {
        // Sunday 14:00 UTC is 1am Monday in Sydney (AEDT).
        expect(schoolWeek(school, calendar, new Date('2027-02-07T14:00:00Z'))).toMatchObject({ week: 2, letter: 'B' });
        expect(weekStartOf(new Date('2027-02-07T12:59:00Z'))).toBe('2027-02-01');
    });

    test('an explicit override wins for its week only', () => {
        const withOverride = { ...school, weekOverrides: { '2027-02-08': 'A' } };
        expect(weekLetterFor(withOverride, calendar, '2027-02-10')).toBe('A');
        expect(weekLetterFor(withOverride, calendar, '2027-02-15')).toBe('A');
        expect(weekLetterFor(withOverride, calendar, '2027-02-22')).toBe('B');
        // An override never gives a holiday a letter.
        expect(weekLetterFor({ ...school, weekOverrides: { '2027-04-19': 'A' } }, calendar, '2027-04-20')).toBeNull();
    });

    test('a term without a configured first letter, or another year, has no letter rather than a guess', () => {
        expect(schoolWeek(school, calendar, '2027-05-03')).toEqual({ term: 2, week: 2, weekStart: '2027-05-03', letter: null });
        expect(weekLetterFor({ firstWeekLetters: [{ year: 2026, term: 1, letter: 'A' }] }, calendar, '2027-02-03')).toBeNull();
        expect(weekLetterFor({ weekOverrides: { '2027-05-03': 'B' } }, calendar, '2027-05-04')).toBe('B');
        expect(weekLetterFor({}, calendar, '2027-02-03')).toBeNull();
    });

    test('schools sharing a calendar keep their own letters', () => {
        const partner = { firstWeekLetters: [{ year: 2027, term: 1, letter: 'B' }] };
        expect(weekLetterFor(school, calendar, '2027-03-01')).toBe('A');
        expect(weekLetterFor(partner, calendar, '2027-03-01')).toBe('B');
    });
});

describe('bell times', () => {
    const bells = { bellTimes: {
        periods: [period('Period 1', '08:40', '09:40'), period('Period 3', '11:20', '12:20')],
        weekdays: { wednesday: [period('Period 1', '09:30', '10:30')] },
    } };

    test('a weekday with its own bell times replaces the default day', () => {
        expect(periodTimes(bells, '2027-02-03', ' period 1 ')).toEqual({ label: 'Period 1', start: new Date('2027-02-02T22:30:00Z'), end: new Date('2027-02-02T23:30:00Z') });
        expect(periodTimes(bells, '2027-02-03', 'Period 3')).toBeNull();
        expect(periodTimes(bells, '2027-02-04', 'Period 3')).toEqual({ label: 'Period 3', start: new Date('2027-02-04T00:20:00Z'), end: new Date('2027-02-04T01:20:00Z') });
    });

    test('times follow Sydney daylight saving on either side of each change', () => {
        expect(periodTimes(bells, '2027-04-02', 'Period 1').start).toEqual(new Date('2027-04-01T21:40:00Z'));
        expect(periodTimes(bells, '2027-04-05', 'Period 1').start).toEqual(new Date('2027-04-04T22:40:00Z'));
        expect(periodTimes(bells, '2027-10-01', 'Period 1').start).toEqual(new Date('2027-09-30T22:40:00Z'));
        expect(periodTimes(bells, '2027-10-04', 'Period 1').start).toEqual(new Date('2027-10-03T21:40:00Z'));
    });

    test('weekends, unknown periods and schools without bell times have no times', () => {
        expect(periodsFor(bells, '2027-02-06')).toEqual([]);
        expect(periodTimes(bells, '2027-02-07', 'Period 1')).toBeNull();
        expect(periodTimes(bells, '2027-02-04', 'Period 9')).toBeNull();
        expect(periodTimes({}, '2027-02-04', 'Period 1')).toBeNull();
        expect(periodTimes(bells, 'not a date', 'Period 1')).toBeNull();
    });
});

describe('closed days', () => {
    const closed = { ...calendar, closedDays: [{ date: '2027-06-14', label: "King's Birthday" }] };

    test('a closed Monday is found by date, keeps its week number and letter, and leaves the days around it alone', () => {
        expect(closedDayFor(closed, '2027-06-14')).toEqual({ date: '2027-06-14', label: "King's Birthday" });
        expect(closedDayFor(closed, '2027-06-15')).toBeNull();
        expect(closedDayFor(calendar, '2027-06-14')).toBeNull();
        expect(closedDayFor(closed, 'not a date')).toBeNull();
        // Week numbering and the Week A/B cycle are the same with or without the closed day, all term.
        for (let day = DateTime.fromISO('2027-04-27'); day.toISODate() <= '2027-07-02'; day = day.plus({ days: 1 })) {
            expect(schoolWeek(school, closed, day.toISODate())).toEqual(schoolWeek(school, calendar, day.toISODate()));
        }
        expect(schoolWeek(school, closed, '2027-06-14')).toMatchObject({ term: 2, week: 8 });
    });
});

describe('validation', () => {
    const expectError = (run, message) => expect(run).toThrow(message);
    const terms = [{ term: 2, start: '2027-04-27', end: '2027-07-02' }, { term: 1, start: '2027-02-03', end: '2027-04-09' }];

    test('calendars keep trimmed names and terms in order', () => {
        expect(cleanCalendar({ name: '  Partner schools  ', year: 2027, terms, extra: 'ignored' }))
            .toEqual({ name: 'Partner schools', year: 2027, terms: [...terms].reverse(), closedDays: [] });
        const oneDay = [{ term: 1, start: '2027-02-03', end: '2027-02-03' }];
        expect(cleanCalendar({ name: 'One day', year: 2027, terms: oneDay }).terms).toEqual(oneDay);
        expect(termFor({ terms: oneDay }, '2027-02-03').term).toBe(1);
    });

    test('closed days are optional, trimmed, sorted and must be weekdays inside a term', () => {
        // A calendar saved before closed days existed has none.
        expect(cleanCalendar({ name: 'Old', year: 2027, terms }).closedDays).toEqual([]);
        expect(cleanCalendar({ name: 'Old', year: 2027, terms, closedDays: null }).closedDays).toEqual([]);
        expect(cleanCalendar({ name: 'Holidays', year: 2027, terms, closedDays: [
            { date: '2027-06-14', label: "  King's Birthday  " }, { date: '2027-04-28', label: '' }, { date: '2027-02-05' },
        ] }).closedDays).toEqual([
            { date: '2027-02-05', label: '' }, { date: '2027-04-28', label: '' }, { date: '2027-06-14', label: "King's Birthday" },
        ]);
        const many = Array.from({ length: 41 }, (_, index) => ({ date: `2027-05-${String((index % 28) + 1).padStart(2, '0')}` }));
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: many }), 'Enter up to 40 closed days.');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: 'none' }), 'Enter up to 40 closed days.');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-02-30' }] }), 'Each closed day needs a valid date.');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: ['2027-02-05'] }), 'Each closed day needs a valid date.');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-04-14' }] }), '14/04/2027 is not in a term, so it is already a holiday.');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-02-06' }] }), '06/02/2027 is a weekend');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-02-05' }, { date: '2027-02-05', label: 'Again' }] }), 'more than once');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-02-05', label: 'x'.repeat(61) }] }), 'up to 60 characters');
        expectError(() => cleanCalendar({ name: 'C', year: 2027, terms, closedDays: [{ date: '2027-02-05', label: 7 }] }), 'up to 60 characters');
    });

    test('first-week letters keep last year onward, so the current year is never dropped and saves never hit the cap', () => {
        const letters = years => years.flatMap(year => [1, 2, 3, 4].map(term => ({ year, term, letter: 'A' })));
        let saved = { name: 'School', calendarId: 'cal', firstWeekLetters: letters([2027]) };
        // Each year the form re-sends the stored letters plus the new year's four.
        for (let year = 2028; year < 2050; year++) {
            saved = cleanSchool({ ...saved, firstWeekLetters: [...saved.firstWeekLetters, ...letters([year])] }, { today: DateTime.fromISO(`${year}-03-01`) });
        }
        expect(saved.firstWeekLetters).toEqual(letters([2048, 2049]));
        // Letters for several later years, entered early, never push out the current year.
        const early = cleanSchool({ name: 'School', calendarId: 'cal', firstWeekLetters: letters([2026, 2027, 2028, 2029]) }, { today: DateTime.fromISO('2026-06-01') });
        expect(early.firstWeekLetters).toEqual(letters([2026, 2027, 2028, 2029]));
    });

    test('week overrides more than a year old are dropped before the cap, so an old school stays saveable', () => {
        const mondays = (from, count) => Array.from({ length: count }, (_, index) => [DateTime.fromISO(from).plus({ weeks: index }).toISODate(), 'A']);
        const overrides = Object.fromEntries([...mondays('2022-01-03', 150), ...mondays('2027-01-04', 3)]);
        const saved = cleanSchool({ name: 'School', calendarId: 'cal', weekOverrides: overrides }, { today: DateTime.fromISO('2027-02-01') });
        expect(Object.keys(saved.weekOverrides)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', weekOverrides: Object.fromEntries(mondays('2027-01-04', 101)) }, { today: DateTime.fromISO('2027-02-01') }), 'up to 100 week overrides');
    });

    test.each([
        [{ name: { text: 'object' }, year: 2027, terms }, 'Calendar name must be text of up to 120 characters.'],
        [{ name: 'x'.repeat(121), year: 2027, terms }, 'Calendar name must be text of up to 120 characters.'],
        [{ name: 'Calendar', year: '2027', terms }, 'Year must be a whole number'],
        [{ name: 'Calendar', year: 2027, terms: [] }, 'at least one term'],
        [{ name: 'Calendar', year: 2027, terms: [...terms, ...terms, terms[0]] }, 'no more than four'],
        [{ name: 'Calendar', year: 2027, terms: [{ term: 5, start: '2027-02-03', end: '2027-04-09' }] }, 'number from 1 to 4'],
        [{ name: 'Calendar', year: 2027, terms: [{ term: 1, start: '2027-02-30', end: '2027-04-09' }] }, 'valid start and end date'],
        [{ name: 'Calendar', year: 2027, terms: [{ term: 1, start: '2027-04-09', end: '2027-04-08' }] }, 'cannot end before it starts'],
        [{ name: 'Calendar', year: 2027, terms: [{ term: 1, start: '2026-12-01', end: '2027-04-09' }] }, 'must fall in 2027'],
        [{ name: 'Calendar', year: 2027, terms: [terms[1], terms[1]] }, 'entered more than once'],
        [{ name: 'Calendar', year: 2027, terms: [terms[1], { term: 2, start: '2027-04-09', end: '2027-07-02' }] }, 'must start after Term 1 ends'],
    ])('rejects an invalid calendar %#', (input, message) => expectError(() => cleanCalendar(input), message));

    test('periods are sorted, trimmed and checked for clashes', () => {
        expect(cleanPeriods([period(' Period 2 ', '09:40', '10:40'), period('Period 1', '08:40', '09:40')]))
            .toEqual([period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')]);
        expectError(() => cleanPeriods([period('Period 1', '08:40', '09:41'), period('Period 2', '09:40', '10:40')]), 'Period 2 overlaps Period 1');
        expectError(() => cleanPeriods([period('Period 1', '08:40', '09:40'), period('period 1', '10:40', '11:40')]), 'listed more than once');
        expectError(() => cleanPeriods([period('Period 1', '9:00', '10:00')]), 'start and end time');
        expectError(() => cleanPeriods([period('Period 1', '24:00', '24:30')]), 'start and end time');
        expectError(() => cleanPeriods([period('Period 1', '10:00', '10:00')]), 'must start before it ends');
        expectError(() => cleanPeriods([period('x'.repeat(41), '10:00', '11:00')]), 'up to 40 characters');
        expectError(() => cleanPeriods(Array.from({ length: 21 }, (_, i) => period(`P${i}`, '10:00', '11:00'))), 'up to 20 periods');
    });

    test('bell times only vary for weekdays, and a weekday variant needs periods', () => {
        expect(cleanBellTimes({ periods: [], weekdays: { friday: [period('Sport', '13:00', '15:00')] } }))
            .toEqual({ periods: [], weekdays: { friday: [period('Sport', '13:00', '15:00')] } });
        expect(cleanBellTimes()).toEqual({ periods: [], weekdays: {} });
        expectError(() => cleanBellTimes({ periods: [], weekdays: { saturday: [period('Sport', '09:00', '10:00')] } }), 'Monday to Friday');
        expectError(() => cleanBellTimes({ periods: [], weekdays: { monday: [] } }), 'Monday needs at least one period');
        expectError(() => cleanBellTimes({ weekdays: { tuesday: [period('A', '09:00', '10:00'), period('B', '09:30', '10:30')] } }), 'Tuesday: B overlaps A');
    });

    test('schools keep a sorted Week A/B rule keyed by Monday', () => {
        expect(cleanSchool({ name: ' Partner High ', calendarId: 'cal_1', firstWeekLetters: [{ year: 2027, term: 2, letter: 'B' }, { year: 2027, term: 1, letter: 'A' }], weekOverrides: { '2027-03-08': 'A' } }))
            .toEqual({ name: 'Partner High', calendarId: 'cal_1', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }, { year: 2027, term: 2, letter: 'B' }],
                weekOverrides: { '2027-03-08': 'A' }, bellTimes: { periods: [], weekdays: {} } });
        expectError(() => cleanSchool({ name: 'School', calendarId: 'a/b' }), 'Choose a term calendar');
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', weekOverrides: { '2027-03-09': 'A' } }), 'must start on a Monday');
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', weekOverrides: { '2027-03-08': 'C' } }), 'must be A or B');
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', weekOverrides: ['2027-03-08'] }), 'week overrides');
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'a' }] }), 'letter A or B');
        expectError(() => cleanSchool({ name: 'School', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }, { year: 2027, term: 1, letter: 'B' }] }), 'more than one first-week letter');
    });

    test('student links leave absent fields alone and accept only Years 7 to 12', () => {
        expect(cleanStudentLink({})).toEqual({ schoolId: undefined, yearLevel: undefined });
        expect(cleanStudentLink({ schoolId: null, yearLevel: null })).toEqual({ schoolId: null, yearLevel: null });
        expect(cleanStudentLink({ schoolId: 'school_1', yearLevel: 12 })).toEqual({ schoolId: 'school_1', yearLevel: 12 });
        expectError(() => cleanStudentLink({ yearLevel: 6 }), 'Year level must be from 7 to 12.');
        expectError(() => cleanStudentLink({ yearLevel: '10' }), 'Year level must be from 7 to 12.');
        expectError(() => cleanStudentLink({ schoolId: '' }), 'Choose a valid school.');
    });
});
