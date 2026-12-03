import { DateTime } from 'luxon';
import {
    SYDNEY_ZONE, asDate, bookableIntervals, emailOf, isAcademicAvailability, isApproved, isGeneralWork, rangeCovered, staffEmails, studentEmails,
} from '@/lib/scheduling/eventRules';
import { WEEKDAYS, closedDayFor, periodKey, periodTimes, periodsFor, schoolWeek, sydneyDay, weekStartOf } from './schoolCalendar';
import { availableIntervals, entryKey, rangesOverlap } from './studentTimetable';

// One school, one week. Past the student cap the finder refuses rather than
// comparing a silently shortened list; staff narrow by year level or class.
export const FINDER_LIMITS = { students: 60, bestTimes: 10 };
// What counts as free: study periods only, or also the student's own tutored classes.
export const FREE_MODES = { both: ['study', 'tutored'], study: ['study'] };

// Why a student is not free in a period, worst first.
export const UNAVAILABLE_REASONS = ['booked', 'class', 'tutoredExcluded', 'unset', 'noTimetable'];

const iso = value => asDate(value).toISOString();
const overlaps = (a, b) => +asDate(a.start) < +asDate(b.end) && +asDate(a.end) > +asDate(b.start);
const byName = (a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
export const slotId = (date, period) => `${date}|${periodKey(period)}`;

/**
 * The week the finder opens on: the current Sydney week, or next week at the weekend,
 * when this week's periods are all over.
 */
export const defaultFinderWeek = now => {
    const day = sydneyDay(now);
    return weekStartOf(day.weekday > 5 ? day.plus({ weeks: 1 }) : day);
};

/**
 * The Monday-to-Friday school week containing `value`: each day's date, term,
 * week of term, Week A/B letter and periods. A day is a school day only when it
 * is in term, is not one of the calendar's closed days, has a Week A/B letter and
 * has bell times. `status` summarises the week for the page: 'school', 'holiday'
 * (no day in term), 'closed' (every term day is closed), 'noLetter', 'noBellTimes'
 * or 'noCalendar' (the school's term calendar is missing).
 */
export function finderWeek(school, calendar, value) {
    const weekStart = weekStartOf(value);
    if (!weekStart) return null;
    const monday = DateTime.fromISO(weekStart, { zone: SYDNEY_ZONE });
    const days = WEEKDAYS.map((day, index) => {
        const date = monday.plus({ days: index }).toISODate();
        const week = calendar ? schoolWeek(school, calendar, date) : null;
        const periods = periodsFor(school, date).map(period => ({ id: slotId(date, period.label), label: period.label, start: period.start, end: period.end }));
        const closed = week ? closedDayFor(calendar, date) : null;
        const status = !week ? 'holiday' : closed ? 'closed' : !week.letter ? 'noLetter' : !periods.length ? 'noBellTimes' : 'school';
        return { day, date, term: week?.term ?? null, week: week?.week ?? null, letter: week?.letter ?? null, status, periods,
            ...(closed && { closedLabel: closed.label || '' }) };
    });
    const open = days.filter(day => !['holiday', 'closed'].includes(day.status));
    const status = !calendar ? 'noCalendar' : days.some(day => day.status === 'school') ? 'school'
        : days.every(day => day.status === 'holiday') ? 'holiday' : !open.length ? 'closed'
            : open.some(day => day.status === 'noLetter') ? 'noLetter' : 'noBellTimes';
    return { weekStart, weekEnd: days[days.length - 1].date, status, days };
}

/**
 * Students of a school, narrowed by year level and class roster, sorted by name.
 * `overCap` is true when more match than FINDER_LIMITS.students; callers then
 * compare nobody rather than an arbitrary subset.
 */
export function selectStudents(accounts, { schoolId, yearLevel = null, classEmails = null, max = FINDER_LIMITS.students } = {}) {
    const roster = classEmails ? new Set([...classEmails].map(emailOf)) : null;
    const students = (accounts || []).filter(account => account.schoolId === schoolId
        && (yearLevel == null || account.yearLevel === yearLevel)
        && (!roster || roster.has(emailOf(account.email))))
        .map(account => ({ email: emailOf(account.email), name: account.name || emailOf(account.email), yearLevel: account.yearLevel ?? null }))
        .sort(byName);
    return { students: students.length > max ? [] : students, matched: students.length, overCap: students.length > max, max };
}

// Where a student's timetables stand for the week's school days.
const timetableState = (own, schoolDays) => {
    const confirmed = own.filter(item => item.status === 'confirmed');
    const covered = schoolDays.filter(day => confirmed.some(item => item.validFrom <= day.date && day.date <= item.validTo)).map(day => day.date);
    if (!schoolDays.length) return { state: 'noSchoolDays', coveredDays: [] };
    if (covered.length === schoolDays.length) return { state: 'confirmed', coveredDays: covered };
    if (covered.length) return { state: 'partial', coveredDays: covered };
    const week = { validFrom: schoolDays[0].date, validTo: schoolDays[schoolDays.length - 1].date };
    const state = own.some(item => item.status !== 'confirmed' && rangesOverlap(item, week)) ? 'draft'
        : own.some(item => item.validTo < week.validFrom) && !own.some(item => item.validFrom > week.validTo) ? 'expired'
            : own.some(item => item.validFrom > week.validTo) ? 'notYet' : 'none';
    return { state, coveredDays: [] };
};

// A tutor's own commitments and support time, as bookableIntervals reads them.
const tutorSources = (email, availability, bookings) => [
    ...availability.filter(item => emailOf(item.tutor) === email && isAcademicAvailability(item)),
    ...bookings.filter(item => staffEmails(item).includes(email) && isApproved(item) && isGeneralWork(item)),
];

/**
 * Who is free together in each period of one school week, and which tutors could
 * take them. Plain data in, plain data out; nothing is read or written here.
 *
 * - `students`: [{ email, name, yearLevel }], already filtered (see selectStudents).
 * - `timetables`: the students' timetables; only confirmed ones at this school count,
 *   through availableIntervals, so unset periods are never free, drafts give
 *   nothing and stale periods are skipped and reported.
 * - `bookings`: saved sessions (recurring ones already expanded). Any approved
 *   session listing a student, as a student or as staff, overlapping a period makes
 *   them busy; one that ends exactly as the period starts does not.
 * - `pendingRequests`: students' pending requests. They do not block, but booking
 *   over one declines it, so it is reported.
 * - `tutors`: [{ email, name }]; `availability`: tutorAvailabilities. A tutor is
 *   available when their bookable time (availability or general Work, less their own
 *   sessions, as the booking form works it out) covers the whole period.
 * - `eligibility`: { studentEmail: [tutorEmail] }, the studentTutorEligibility rule
 *   the scheduling service enforces when a session is saved.
 * - `free`: 'both' (study and tutored periods) or 'study'.
 * - `now`: periods that have started by then are marked and never ranked, as they
 *   can no longer be booked. Without it nothing is treated as past.
 */
export function findFreeTime({
    school, calendar, weekStart, students = [], timetables = [], bookings = [], pendingRequests = [],
    tutors = [], availability = [], eligibility = {}, free = 'both', now = null,
}) {
    const kinds = FREE_MODES[free] || FREE_MODES.both;
    const week = finderWeek(school, calendar, weekStart);
    const schoolDays = week.days.filter(day => day.status === 'school');
    const approved = bookings.filter(isApproved);

    const people = students.map(student => {
        const email = emailOf(student.email);
        const own = timetables.filter(item => emailOf(item.studentEmail) === email && item.schoolId === school.id);
        const confirmed = own.filter(item => item.status === 'confirmed');
        const found = confirmed.map(item => availableIntervals(item, school, calendar, { from: week.weekStart, to: week.weekEnd }));
        const stale = [...new Map(found.flatMap(item => item.staleEntries).map(entry => [entryKey(entry), entry])).values()];
        return {
            ...student, email, confirmed, ...timetableState(own, schoolDays), stale,
            intervals: new Map(found.flatMap(item => item.intervals).map(interval => [slotId(interval.date, interval.period), interval])),
            // Busy in any role: a student who is also staff on a session is not free then either.
            busy: approved.filter(item => studentEmails(item).includes(email) || staffEmails(item).includes(email)),
            pending: pendingRequests.filter(item => studentEmails(item).includes(email)),
        };
    });

    // Each tutor's bookable time this week, worked out once.
    // A peer tutor in their own approved session as a student is busy then too.
    const tutorFree = new Map(tutors.map(tutor => [emailOf(tutor.email), bookableIntervals(tutor.email, availability, bookings, { students: [tutor.email] })]));
    const tutorDays = {};
    tutorFree.forEach((intervals, email) => intervals.forEach(interval => {
        const date = DateTime.fromJSDate(interval.start, { zone: SYDNEY_ZONE }).toISODate();
        ((tutorDays[email] ||= {})[date] ||= []).push({ start: iso(interval.start), end: iso(interval.end), locationType: interval.locationType });
    }));

    const reasonFor = (person, day, period, times) => {
        const timetable = person.confirmed.find(item => item.validFrom <= day.date && day.date <= item.validTo);
        if (!timetable) return { reason: 'noTimetable' };
        const interval = person.intervals.get(slotId(day.date, period.label));
        if (interval && !kinds.includes(interval.kind)) return { reason: 'tutoredExcluded', label: interval.label };
        if (interval) {
            const booking = person.busy.find(item => overlaps(item, times));
            if (booking) return { reason: 'booked', booking: { title: booking.title || '', start: iso(booking.start), end: iso(booking.end) } };
            return null;
        }
        const entry = (timetable.entries || []).find(item => entryKey(item) === entryKey({ week: day.letter, day: day.day, period: period.label }));
        return entry?.kind === 'class' ? { reason: 'class', label: entry.label || null } : { reason: 'unset' };
    };

    const slots = schoolDays.flatMap(day => day.periods.map(period => {
        const times = periodTimes(school, day.date, period.label);
        const freeStudents = [];
        const unavailable = [];
        people.forEach(person => {
            const why = reasonFor(person, day, period, times);
            if (why) { unavailable.push({ email: person.email, ...why }); return; }
            const interval = person.intervals.get(slotId(day.date, period.label));
            const pending = person.pending.find(item => overlaps(item, times));
            freeStudents.push({ email: person.email, kind: interval.kind, label: interval.label,
                ...(pending && { pendingRequest: { start: iso(pending.start), end: iso(pending.end) } }) });
        });
        const freeEmails = freeStudents.map(student => student.email);
        const slotTutors = tutors.flatMap(tutor => {
            const email = emailOf(tutor.email);
            const freeTime = tutorFree.get(email) || [];
            const touching = freeTime.filter(interval => overlaps(interval, times));
            const status = rangeCovered(times.start, times.end, freeTime) ? 'available' : touching.length ? 'partial'
                : tutorSources(email, availability, bookings).some(source => overlaps(source, times)) ? 'booked' : null;
            if (!status) return [];
            const notEligibleFor = freeEmails.filter(student => !(eligibility[student] || []).map(emailOf).includes(email));
            // Booking this tutor declines their overlapping pending requests, as it does a student's.
            const pending = pendingRequests.find(item => overlaps(item, times) && staffEmails(item).includes(email));
            return [{
                email, name: tutor.name || email, status, eligible: freeEmails.length > 0 && !notEligibleFor.length, notEligibleFor,
                ...(pending && { pendingRequest: { start: iso(pending.start), end: iso(pending.end) } }),
                locations: [...new Set(touching.map(interval => interval.locationType))].sort(),
                // The part of the period a partly available tutor covers.
                overlap: status === 'partial' ? touching.map(interval => ({
                    start: iso(Math.max(+interval.start, +times.start)), end: iso(Math.min(+interval.end, +times.end)),
                })) : [],
            }];
        });
        const order = { available: 0, partial: 1, booked: 2 };
        slotTutors.sort((a, b) => order[a.status] - order[b.status] || Number(b.eligible) - Number(a.eligible) || byName(a, b));
        const rank = UNAVAILABLE_REASONS;
        unavailable.sort((a, b) => rank.indexOf(a.reason) - rank.indexOf(b.reason));
        return {
            id: period.id, date: day.date, day: day.day, term: day.term, week: day.week, letter: day.letter,
            period: period.label, startTime: period.start, endTime: period.end, start: iso(times.start), end: iso(times.end),
            // Over, or under way: either way too late to book.
            past: now != null && +times.end <= +asDate(now), started: now != null && +times.start <= +asDate(now),
            free: freeStudents, unavailable, tutors: slotTutors,
            tutorsReady: slotTutors.filter(tutor => tutor.status === 'available' && tutor.eligible).length,
        };
    }));

    // Most students free together first, then times an eligible tutor can take, then earliest.
    const ranked = slots.filter(slot => slot.free.length && !slot.started)
        .sort((a, b) => b.free.length - a.free.length || b.tutorsReady - a.tutorsReady || a.start.localeCompare(b.start));

    return {
        week,
        students: people.map(({ email, name, yearLevel, state, coveredDays, stale }) => ({ email, name, yearLevel, timetable: state, coveredDays, stale })),
        missing: people.filter(person => !['confirmed', 'partial', 'noSchoolDays'].includes(person.state)).map(person => ({ email: person.email, name: person.name, reason: person.state })),
        slots,
        bestTimes: ranked.slice(0, FINDER_LIMITS.bestTimes).map(slot => slot.id),
        bestTimesTotal: ranked.length,
        tutorDays,
    };
}
