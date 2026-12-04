import { DateTime } from 'luxon';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';

export const WEEK_LETTERS = ['A', 'B'];
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
export const YEAR_LEVELS = [7, 8, 9, 10, 11, 12];

/**
 * The Sydney calendar day of a 'YYYY-MM-DD' string, Date or luxon DateTime.
 * Instants are converted first, so 11pm UTC on Sunday is Monday at school.
 */
export const sydneyDay = value => {
    if (value == null || value === '') return null;
    const day = typeof value === 'string' ? DateTime.fromISO(value, { zone: SYDNEY_ZONE })
        : DateTime.isDateTime(value) ? value.setZone(SYDNEY_ZONE)
            : DateTime.fromJSDate(value instanceof Date ? value : new Date(value), { zone: SYDNEY_ZONE });
    return day.isValid ? day.startOf('day') : null;
};
export const isoDay = value => sydneyDay(value)?.toISODate() ?? null;
// Luxon weeks run Monday to Sunday, as school weeks do.
export const weekStartOf = value => sydneyDay(value)?.startOf('week').toISODate() ?? null;

/** The calendar's term containing the date, or null in the holidays. */
export const termFor = (calendar, date) => {
    const day = isoDay(date);
    if (!day) return null;
    // ISO dates compare correctly as text.
    return (calendar?.terms || []).find(term => term.start <= day && day <= term.end) || null;
};

/**
 * The calendar's closed day on a date, such as a public holiday inside a term, or
 * null. A closed day keeps its place in the week numbering and the Week A/B cycle;
 * it just has no lessons.
 */
export const closedDayFor = (calendar, date) => {
    const day = isoDay(date);
    return day ? (calendar?.closedDays || []).find(item => item.date === day) || null : null;
};

export const firstWeekLetter = (school, year, term) =>
    (school?.firstWeekLetters || []).find(item => item.year === year && item.term === term)?.letter || null;

/**
 * Term, week of term and Week A/B letter for a date at a school. Week 1 is the
 * Monday-to-Sunday week containing the term's first day, even when the term
 * starts mid-week. Returns null outside every term; `letter` is null when the
 * school has no first-week letter for that term and no override for the week.
 */
export const schoolWeek = (school, calendar, date) => {
    const term = termFor(calendar, date);
    if (!term) return null;
    const weekStart = weekStartOf(date);
    const firstWeek = DateTime.fromISO(weekStartOf(term.start), { zone: SYDNEY_ZONE });
    // Calendar-unit diff, so a daylight-saving change never makes a week 167 or 169 hours.
    const week = Math.round(DateTime.fromISO(weekStart, { zone: SYDNEY_ZONE }).diff(firstWeek, 'weeks').weeks) + 1;
    const overrides = school?.weekOverrides || {};
    const first = firstWeekLetter(school, calendar.year, term.term);
    const letter = Object.hasOwn(overrides, weekStart) ? overrides[weekStart]
        : first ? (week % 2 === 1 ? first : first === 'A' ? 'B' : 'A') : null;
    return { term: term.term, week, weekStart, letter };
};

export const weekLetterFor = (school, calendar, date) => schoolWeek(school, calendar, date)?.letter ?? null;

/** The day's periods: the weekday's own bell times when set, otherwise the default day. None at weekends. */
export const periodsFor = (school, date) => {
    const day = sydneyDay(date);
    if (!day || day.weekday > 5) return [];
    const bellTimes = school?.bellTimes || {};
    return bellTimes.weekdays?.[WEEKDAYS[day.weekday - 1]] || bellTimes.periods || [];
};

export const periodKey = label => String(label ?? '').trim().toLowerCase();

/** Start and end instants of a named period on a date at a school, or null if the day has no such period. */
export const periodTimes = (school, date, label) => {
    const day = sydneyDay(date);
    const period = periodsFor(school, day).find(item => periodKey(item.label) === periodKey(label));
    if (!period) return null;
    const at = time => {
        const [hour, minute] = time.split(':').map(Number);
        return day.set({ hour, minute }).toJSDate();
    };
    return { label: period.label, start: at(period.start), end: at(period.end) };
};
