import { DateTime } from 'luxon';
import { WEEK_LETTERS, WEEKDAYS, YEAR_LEVELS, periodKey } from './schoolCalendar';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';

// Names and labels appear in every staff view that lists schools, and later in
// timetables, so only bounded text is stored, whoever sends it.
export const SCHOOL_LIMITS = { name: 120, periodLabel: 40, periods: 20, overrides: 100, firstWeekLetters: 40, letterYears: 3 };
const WEEKDAY_NAMES = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };

export class SchoolInputError extends Error {
    constructor(message) {
        super(message);
        this.status = 400;
    }
}
const fail = (condition, message) => { if (condition) throw new SchoolInputError(message); };
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value, label, max) => {
    fail(typeof value !== 'string' || !value.trim() || value.trim().length > max, `${label} must be text of up to ${max} characters.`);
    return value.trim();
};
export const validDocumentId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
export const validIsoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && DateTime.fromISO(value).isValid;
export const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const validYear = year => Number.isInteger(year) && year >= 2000 && year <= 2100;

/** A calendar's name, year and one to four ordered, non-overlapping terms within that year. */
export function cleanCalendar(input) {
    fail(!isObject(input), 'Invalid calendar.');
    const name = text(input.name, 'Calendar name', SCHOOL_LIMITS.name);
    fail(!validYear(input.year), 'Year must be a whole number from 2000 to 2100.');
    const year = input.year;
    fail(!Array.isArray(input.terms) || input.terms.length < 1 || input.terms.length > 4, 'Enter the dates of at least one term, and no more than four.');
    const terms = input.terms.map(term => {
        fail(!isObject(term) || ![1, 2, 3, 4].includes(term.term), 'Each term needs a number from 1 to 4.');
        fail(!validIsoDate(term.start) || !validIsoDate(term.end), `Term ${term.term} needs a valid start and end date.`);
        fail(term.start > term.end, `Term ${term.term} cannot end before it starts.`);
        fail(!term.start.startsWith(`${year}-`) || !term.end.startsWith(`${year}-`), `Term ${term.term} dates must fall in ${year}.`);
        return { term: term.term, start: term.start, end: term.end };
    }).sort((a, b) => a.term - b.term);
    terms.forEach((term, index) => {
        const previous = terms[index - 1];
        fail(previous?.term === term.term, `Term ${term.term} is entered more than once.`);
        fail(previous && term.start <= previous.end, `Term ${term.term} must start after Term ${previous?.term} ends.`);
    });
    return { name, year, terms };
}

/** One day's periods, sorted by start time; labels unique and times non-overlapping. */
export function cleanPeriods(periods, dayLabel = 'Default day') {
    fail(!Array.isArray(periods) || periods.length > SCHOOL_LIMITS.periods, `${dayLabel} can have up to ${SCHOOL_LIMITS.periods} periods.`);
    const cleaned = periods.map(period => {
        fail(!isObject(period), `${dayLabel} has an invalid period.`);
        const label = text(period.label, `${dayLabel}: each period label`, SCHOOL_LIMITS.periodLabel);
        fail(!validTime(period.start) || !validTime(period.end), `${dayLabel}: ${label} needs a start and end time (HH:mm).`);
        fail(period.start >= period.end, `${dayLabel}: ${label} must start before it ends.`);
        return { label, start: period.start, end: period.end };
    }).sort((a, b) => a.start.localeCompare(b.start));
    const labels = new Set();
    cleaned.forEach((period, index) => {
        fail(labels.has(periodKey(period.label)), `${dayLabel}: ${period.label} is listed more than once.`);
        labels.add(periodKey(period.label));
        const previous = cleaned[index - 1];
        fail(previous && period.start < previous.end, `${dayLabel}: ${period.label} overlaps ${previous?.label}.`);
    });
    return cleaned;
}

/** Default periods plus optional replacements for individual weekdays. */
export function cleanBellTimes(input = {}) {
    fail(!isObject(input), 'Invalid bell times.');
    const weekdays = input.weekdays ?? {};
    fail(!isObject(weekdays) || Object.keys(weekdays).some(day => !WEEKDAYS.includes(day)), 'Bell times can only vary for Monday to Friday.');
    return {
        periods: cleanPeriods(input.periods ?? []),
        weekdays: Object.fromEntries(WEEKDAYS.filter(day => weekdays[day] != null).map(day => {
            fail(!Array.isArray(weekdays[day]) || !weekdays[day].length, `${WEEKDAY_NAMES[day]} needs at least one period, or use the default day.`);
            return [day, cleanPeriods(weekdays[day], WEEKDAY_NAMES[day])];
        })),
    };
}

/** A school's name, calendar, Week A/B rule and bell times. The caller checks the calendar exists. */
export function cleanSchool(input, { today = DateTime.now().setZone(SYDNEY_ZONE) } = {}) {
    fail(!isObject(input), 'Invalid school.');
    const name = text(input.name, 'School name', SCHOOL_LIMITS.name);
    fail(!validDocumentId(input.calendarId), 'Choose a term calendar.');
    const firstWeekLetters = input.firstWeekLetters ?? [];
    fail(!Array.isArray(firstWeekLetters) || firstWeekLetters.length > SCHOOL_LIMITS.firstWeekLetters, 'Invalid first-week letters.');
    const seen = new Set();
    const letters = firstWeekLetters.map(item => {
        fail(!isObject(item) || !validYear(item.year) || ![1, 2, 3, 4].includes(item.term) || !WEEK_LETTERS.includes(item.letter),
            'Each first-week letter needs a year, a term from 1 to 4 and the letter A or B.');
        fail(seen.has(`${item.year}-${item.term}`), `Term ${item.term} ${item.year} has more than one first-week letter.`);
        seen.add(`${item.year}-${item.term}`);
        return { year: item.year, term: item.term, letter: item.letter };
    }).sort((a, b) => a.year - b.year || a.term - b.term);
    // A school reads only its calendar's year, but the form keeps other years' letters.
    // Last year's and the next few years' letters are kept, so the current year is never
    // dropped and repeated saves can never reach the cap.
    const keptYear = year => year >= today.year - 1 && year < today.year - 1 + SCHOOL_LIMITS.letterYears + 2;
    const overrides = input.weekOverrides ?? {};
    fail(!isObject(overrides) || Object.keys(overrides).length > SCHOOL_LIMITS.overrides * 5, `Enter up to ${SCHOOL_LIMITS.overrides} week overrides.`);
    // Overrides more than a year old no longer matter, so they are dropped before the cap.
    const oldest = today.minus({ years: 1 }).toISODate();
    const current = Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b)).map(([weekStart, letter]) => {
        // Overrides are keyed by the week's Monday so one week has exactly one key.
        fail(!validIsoDate(weekStart) || DateTime.fromISO(weekStart).weekday !== 1, 'Each week override must start on a Monday.');
        fail(!WEEK_LETTERS.includes(letter), `The override for the week of ${weekStart} must be A or B.`);
        return [weekStart, letter];
    }).filter(([weekStart]) => weekStart >= oldest);
    fail(current.length > SCHOOL_LIMITS.overrides, `Enter up to ${SCHOOL_LIMITS.overrides} week overrides.`);
    return { name, calendarId: input.calendarId, firstWeekLetters: letters.filter(item => keptYear(item.year)), weekOverrides: Object.fromEntries(current), bellTimes: cleanBellTimes(input.bellTimes ?? {}) };
}

/**
 * A student's school link from an account change. Absent fields are left as they
 * are (undefined); null clears them.
 */
export function cleanStudentLink({ schoolId, yearLevel } = {}) {
    fail(schoolId !== undefined && schoolId !== null && !validDocumentId(schoolId), 'Choose a valid school.');
    fail(yearLevel !== undefined && yearLevel !== null && !YEAR_LEVELS.includes(yearLevel), 'Year level must be from 7 to 12.');
    return { schoolId, yearLevel };
}
