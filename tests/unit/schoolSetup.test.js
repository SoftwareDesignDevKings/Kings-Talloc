import { countMissingTimetables, setupIssues } from '@/lib/schools/schoolSetup';

const today = new Date('2027-03-01T00:00:00+11:00');
const terms = [1, 2, 3, 4].map(term => ({ term, start: `2027-0${term * 2}-01`, end: `2027-0${term * 2}-20` }));
const calendar = { year: 2027, terms, closedDays: [{ date: '2027-04-26', label: 'Anzac Day' }] };
const school = { firstWeekLetters: terms.map(term => ({ year: 2027, term: term.term, letter: 'A' })), bellTimes: { periods: [{ label: 'P1' }] }, studentCount: 3 };

test('a fully set up school with every timetable in is ready', () => {
    expect(setupIssues(school, calendar, { missingTimetables: 0, today })).toEqual([]);
});

test('each missing piece is one short label', () => {
    expect(setupIssues(school, null, { today })).toEqual(['No term calendar']);
    expect(setupIssues(school, { ...calendar, terms: [] }, { today })).toEqual(['No term dates']);
    expect(setupIssues(school, { ...calendar, year: 2026 }, { today })).toContain('2026 calendar');
    expect(setupIssues(school, { ...calendar, terms: terms.slice(0, 2) }, { today })).toEqual(['Terms missing']);
    expect(setupIssues({ ...school, firstWeekLetters: school.firstWeekLetters.slice(1) }, calendar, { today })).toEqual(['Week A/B not set']);
    expect(setupIssues(school, { ...calendar, closedDays: [] }, { today })).toEqual(['No holidays']);
    expect(setupIssues({ ...school, bellTimes: { periods: [] } }, calendar, { today })).toEqual(['No bell times']);
    expect(setupIssues({ ...school, studentCount: 0 }, calendar, { missingTimetables: 0, today })).toEqual(['No students']);
    expect(setupIssues(school, calendar, { missingTimetables: 1, today })).toEqual(['1 timetable']);
    expect(setupIssues(school, calendar, { missingTimetables: 7, today })).toEqual(['7 timetables']);
    // While the counts load, timetables are not reported either way.
    expect(setupIssues(school, calendar, { today })).toEqual([]);
});

test('a student counts as covered only by a confirmed timetable that has not ended', () => {
    const emails = ['ana@x.test', 'Ben@x.test', 'cat@x.test', 'dan@x.test'];
    const timetables = [
        { studentEmail: 'ana@x.test', status: 'confirmed', validTo: '2027-12-01' },
        { studentEmail: 'ben@x.test', status: 'confirmed', validTo: '2027-03-01' },
        { studentEmail: 'cat@x.test', status: 'draft', validTo: '2027-12-01' },
        { studentEmail: 'dan@x.test', status: 'confirmed', validTo: '2027-02-28' },
    ];
    expect(countMissingTimetables(emails, timetables, today)).toBe(2);
});
