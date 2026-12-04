import { DateTime } from 'luxon';
import { WEEK_LETTERS, WEEKDAYS, periodKey } from './schoolCalendar';
import { SCHOOL_LIMITS, SchoolInputError, validDocumentId, validIsoDate } from './schoolValidation';
import { TIMETABLE_KINDS, TIMETABLE_SOURCES, TIMETABLE_STATUSES, entryKey, periodsForWeekday } from './studentTimetable';

// Every cell of both weeks at most once, and labels short enough for a grid cell.
// A year bounds the range so a typo cannot create a timetable for decades.
export const TIMETABLE_LIMITS = { label: 60, entries: WEEK_LETTERS.length * WEEKDAYS.length * SCHOOL_LIMITS.periods, days: 366 };
const DAY_NAMES = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };

const fail = (condition, message) => { if (condition) throw new SchoolInputError(message); };
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * A timetable's school, validity range, status, source and entries. Period labels
 * are checked against the school's bell times by matchPeriods, once the school is read.
 */
export function cleanTimetable(input) {
    fail(!isObject(input), 'Invalid timetable.');
    fail(!validDocumentId(input.schoolId), 'Choose a valid school.');
    fail(!validIsoDate(input.validFrom) || !validIsoDate(input.validTo), 'Enter the dates this timetable applies from and to.');
    fail(input.validFrom > input.validTo, 'The timetable cannot end before it starts.');
    fail(DateTime.fromISO(input.validTo).diff(DateTime.fromISO(input.validFrom), 'days').days >= TIMETABLE_LIMITS.days,
        'A timetable can cover at most a year. Enter another one for the next year.');
    const status = input.status ?? 'draft';
    fail(!TIMETABLE_STATUSES.includes(status), 'A timetable is either a draft or confirmed.');
    const source = input.source ?? 'manual';
    fail(!TIMETABLE_SOURCES.includes(source), 'Unknown timetable source.');
    fail(!Array.isArray(input.entries) || input.entries.length > TIMETABLE_LIMITS.entries, 'Invalid timetable periods.');
    const seen = new Set();
    const entries = input.entries.map(entry => {
        fail(!isObject(entry) || !WEEK_LETTERS.includes(entry.week) || !WEEKDAYS.includes(entry.day), 'Each period needs Week A or B and a day from Monday to Friday.');
        fail(typeof entry.period !== 'string' || !entry.period.trim() || entry.period.trim().length > SCHOOL_LIMITS.periodLabel, 'Each entry needs a period.');
        fail(!TIMETABLE_KINDS.includes(entry.kind), `Week ${entry.week} ${DAY_NAMES[entry.day]} ${entry.period.trim()} must be study, tutored or class.`);
        const label = entry.label ?? '';
        fail(typeof label !== 'string' || label.trim().length > TIMETABLE_LIMITS.label, `Labels can be up to ${TIMETABLE_LIMITS.label} characters.`);
        fail(seen.has(entryKey(entry)), `Week ${entry.week} ${DAY_NAMES[entry.day]} ${entry.period.trim()} is entered more than once.`);
        seen.add(entryKey(entry));
        return { week: entry.week, day: entry.day, period: entry.period.trim(), kind: entry.kind, ...(label.trim() && { label: label.trim() }) };
    });
    // A confirmed timetable with no entries would look finished while saying nothing.
    fail(status === 'confirmed' && !entries.length, 'Enter at least one period before confirming.');
    return { schoolId: input.schoolId, validFrom: input.validFrom, validTo: input.validTo, status, source, entries };
}

/**
 * Entries matched to the school's bell times for their weekday, spelt as the school
 * spells each period and sorted by week, day and start time. An unknown period is
 * an error, so a renamed period is fixed in the editor rather than stored.
 */
export function matchPeriods(entries, school) {
    return entries.map(entry => {
        const periods = periodsForWeekday(school, entry.day);
        const index = periods.findIndex(period => periodKey(period.label) === periodKey(entry.period));
        fail(index < 0, `${entry.period} is not a ${DAY_NAMES[entry.day]} period at this school. Remove it, or check the school's bell times.`);
        return { entry: { ...entry, period: periods[index].label }, start: periods[index].start };
    }).sort((a, b) => a.entry.week.localeCompare(b.entry.week)
        || WEEKDAYS.indexOf(a.entry.day) - WEEKDAYS.indexOf(b.entry.day) || a.start.localeCompare(b.start)).map(item => item.entry);
}
