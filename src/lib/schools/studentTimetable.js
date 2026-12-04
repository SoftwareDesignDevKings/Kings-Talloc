import { DateTime } from 'luxon';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';
import { WEEKDAYS, closedDayFor, isoDay, periodKey, periodTimes, schoolWeek } from './schoolCalendar';

// Study periods are free; tutored classes are subjects we support in class. Any other class is not available.
export const TIMETABLE_KINDS = ['study', 'tutored', 'class'];
export const AVAILABLE_KINDS = ['study', 'tutored'];
export const TIMETABLE_STATUSES = ['draft', 'confirmed'];
// Where the entries came from: typed in, or filled from an uploaded file and then checked by staff.
export const TIMETABLE_SOURCES = ['manual', 'upload'];
// Bounds the day-by-day walk, whatever range a caller asks for.
const MAX_RANGE_DAYS = 400;

/** A weekday's periods: its own bell times when set, otherwise the default day, as periodsFor does for a date. */
export const periodsForWeekday = (school, day) => {
    if (!WEEKDAYS.includes(day)) return [];
    const bellTimes = school?.bellTimes || {};
    return bellTimes.weekdays?.[day] || bellTimes.periods || [];
};

/** One cell of the timetable: a week, a weekday and a period, however the period is spelt. */
export const entryKey = ({ week, day, period }) => `${week}|${day}|${periodKey(period)}`;

/** Entries whose period is no longer in the school's bell times for that weekday, such as after a rename. */
export const staleEntries = (timetable, school) => (timetable?.entries || []).filter(entry =>
    !periodsForWeekday(school, entry.day).some(period => periodKey(period.label) === periodKey(entry.period)));

/** Inclusive 'YYYY-MM-DD' ranges, compared as text. */
export const rangesOverlap = (a, b) => a.validFrom <= b.validTo && b.validFrom <= a.validTo;

/**
 * The instants a student is available from a timetable, between two dates inclusive.
 * Only study and tutored entries of a confirmed timetable count; a period with no
 * entry was not entered, so it is never treated as free. Days outside the validity
 * range or term, closed days in term, weekends and weeks without a Week A/B letter
 * are skipped. Entries whose period no longer exists that weekday are skipped and returned in
 * `staleEntries`, so a renamed period shows up instead of giving wrong times.
 *
 * `from` and `to` are whole Sydney calendar days, both inclusive: 'YYYY-MM-DD'
 * strings, or Dates/DateTimes read as the Sydney date they fall on.
 * `school` and `calendar` must carry their document `id`, as readSchoolDirectory
 * returns them: nothing is returned unless the school is the timetable's own and
 * the calendar is that school's, since other bell times would give confident but
 * wrong times.
 */
export function availableIntervals(timetable, school, calendar, { from, to } = {}) {
    const none = { intervals: [], staleEntries: [] };
    if (timetable?.status !== 'confirmed' || !timetable.schoolId || !school?.id || !calendar?.id) return none;
    if (school.id !== timetable.schoolId || calendar.id !== school.calendarId) return none;
    const [rangeFrom, rangeTo] = [isoDay(from), isoDay(to)];
    if (!rangeFrom || !rangeTo) return none;
    const first = rangeFrom > timetable.validFrom ? rangeFrom : timetable.validFrom;
    const last = rangeTo < timetable.validTo ? rangeTo : timetable.validTo;
    if (first > last) return none;

    const stale = staleEntries(timetable, school);
    const staleKeys = new Set(stale.map(entryKey));
    const available = (timetable.entries || []).filter(entry => AVAILABLE_KINDS.includes(entry.kind) && !staleKeys.has(entryKey(entry)));
    const intervals = [];
    let day = DateTime.fromISO(first, { zone: SYDNEY_ZONE });
    for (let count = 0; count < MAX_RANGE_DAYS && day.toISODate() <= last; count++, day = day.plus({ days: 1 })) {
        const weekday = WEEKDAYS[day.weekday - 1];
        const date = day.toISODate();
        const week = weekday ? schoolWeek(school, calendar, date) : null;
        // A closed day in term (a public holiday) has no lessons, so nobody is free then.
        if (!week?.letter || closedDayFor(calendar, date)) continue;
        available.filter(entry => entry.week === week.letter && entry.day === weekday).forEach(entry => {
            const times = periodTimes(school, date, entry.period);
            if (!times) return;
            intervals.push({ start: times.start, end: times.end, date, term: week.term, week: week.letter, day: weekday,
                period: times.label, kind: entry.kind, label: entry.label || null });
        });
    }
    return { intervals: intervals.sort((a, b) => a.start - b.start), staleEntries: stale };
}

/**
 * Where a student's timetables stand at their current school on a date: the one in
 * force, else the next to start, else the most recent (which has ended). Timetables
 * kept from a previous school do not count.
 */
export function timetableStatus(timetables, schoolId, today) {
    if (!schoolId) return { status: 'noSchool', timetable: null };
    const day = isoDay(today);
    const own = (timetables || []).filter(item => item.schoolId === schoolId);
    const current = own.find(item => item.validFrom <= day && day <= item.validTo)
        || own.filter(item => item.validFrom > day).sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0];
    if (current) return { status: current.status, timetable: current };
    const latest = [...own].sort((a, b) => b.validTo.localeCompare(a.validTo))[0];
    return latest ? { status: 'expired', timetable: latest } : { status: 'none', timetable: null };
}
