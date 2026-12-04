import { DateTime } from 'luxon';
import { SYDNEY_ZONE, asDate, emailOf, isApproved, isStudentSession, studentEmails } from '@/lib/scheduling/eventRules';

/*
 * A suggested set of tutoring sessions for one finder week, worked out from what
 * findFreeTime already found. Plain data in, plain data out: nothing is read,
 * written or booked here, and the same input always gives the same plan.
 */

// The smallest group a teacher can ask for, and how many sessions one plan suggests.
export const PLAN_LIMITS = { minGroup: { min: 1, max: 3, default: 1 }, proposals: 12 };
// How many of the best times the facts carry.
export const FACT_LIMITS = { bestTimes: 5 };
// Why a student is not in any suggested session, in the order they are checked.
export const UNPLACED_REASONS = ['bookedThisWeek', 'noTimetable', 'noFreePeriod', 'noTutor', 'groupTooSmall', 'planFull'];

const DAY_LABELS = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };
const FREE_LABELS = { both: 'study and tutored periods', study: 'study periods only' };
const byName = (a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
const overlap = (a, b) => +asDate(a.start) < +asDate(b.end) && +asDate(a.end) > +asDate(b.start);

/**
 * Students with an approved tutoring session (Work with students) anywhere in the
 * Monday-to-Friday week. They are not suggested again, so once a teacher books a
 * suggestion and the finder reloads, those students drop out of the next plan.
 */
export const studentsBookedThisWeek = (week, bookings = []) => {
    if (!week?.weekStart) return [];
    const range = {
        start: DateTime.fromISO(week.weekStart, { zone: SYDNEY_ZONE }).toJSDate(),
        end: DateTime.fromISO(week.weekEnd, { zone: SYDNEY_ZONE }).plus({ days: 1 }).toJSDate(),
    };
    return [...new Set(bookings.filter(item => isApproved(item) && isStudentSession(item) && overlap(item, range)).flatMap(studentEmails))].sort();
};

// A period can be suggested only on a school day (not closed or in the holidays) and before it starts.
const usableSlots = result => {
    const schoolDays = new Set((result.week?.days || []).filter(day => day.status === 'school').map(day => day.date));
    return (result.slots || []).filter(slot => schoolDays.has(slot.date) && !slot.started && !slot.past)
        .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
};

/**
 * The suggested sessions. Each one is a period, one tutor available for the whole
 * period (as findFreeTime marked them) and eligible for every student in it, and
 * the students free then. Greedy and deterministic: each step takes the
 * period-and-tutor pair that places the most students not yet placed; ties go to
 * the earlier period, then the tutor with fewer suggestions so far, then by name
 * and email. A student is in at most one suggestion, a tutor is never in two that
 * overlap, and students already booked this week are left out.
 *
 * `booked`: emails from studentsBookedThisWeek. `minGroup`: the plan stops when no
 * pair places at least this many students (1 to 3).
 */
export function buildPlan(result, { booked = [], minGroup = PLAN_LIMITS.minGroup.default } = {}) {
    const smallest = Math.min(PLAN_LIMITS.minGroup.max, Math.max(PLAN_LIMITS.minGroup.min, Math.trunc(Number(minGroup)) || PLAN_LIMITS.minGroup.default));
    const students = new Map((result.students || []).map(student => [student.email, student]));
    const bookedSet = new Set(booked.map(emailOf));
    const missing = new Set((result.missing || []).map(item => item.email));
    const slots = usableSlots(result);
    const order = new Map(slots.map((slot, index) => [slot.id, index]));
    // A student can be suggested only if they are not booked this week already.
    const open = email => students.has(email) && !bookedSet.has(email);
    // A tutor who is also a student is never their own student.
    // Times as numbers once, so the greedy loop below never re-parses dates.
    const span = new Map(slots.map(slot => [slot.id, { start: +asDate(slot.start), end: +asDate(slot.end) }]));
    const pairs = slots.flatMap(slot => slot.tutors.filter(tutor => tutor.status === 'available').map(tutor => {
        const notEligible = new Set(tutor.notEligibleFor);
        return { slot, tutor, span: span.get(slot.id),
            students: slot.free.map(item => item.email).filter(email => email !== tutor.email && open(email) && !notEligible.has(email)) };
    })).filter(pair => pair.students.length);

    const placed = new Set();
    const proposals = [];
    const tutorCount = new Map();
    // Busy across roles: someone tutoring or being tutored in an overlapping suggestion can do neither again then.
    // Each person's suggested times are kept as they are added, instead of scanning every suggestion.
    const taken = new Map();
    const take = (email, times) => (taken.get(email) || taken.set(email, []).get(email)).push(times);
    const busy = (email, times) => (taken.get(email) || []).some(item => item.start < times.end && item.end > times.start);
    const remaining = pair => (busy(pair.tutor.email, pair.span) ? [] : pair.students.filter(email => !placed.has(email) && !busy(email, pair.span)));
    const better = (a, b) => b.count - a.count || order.get(a.pair.slot.id) - order.get(b.pair.slot.id)
        || (tutorCount.get(a.pair.tutor.email) || 0) - (tutorCount.get(b.pair.tutor.email) || 0)
        || a.pair.tutor.name.localeCompare(b.pair.tutor.name) || a.pair.tutor.email.localeCompare(b.pair.tutor.email);

    let truncated = false;
    for (;;) {
        const best = pairs.map(pair => ({ pair, emails: remaining(pair) })).map(item => ({ ...item, count: item.emails.length }))
            .filter(item => item.count >= smallest).sort(better)[0];
        if (!best) break;
        if (proposals.length >= PLAN_LIMITS.proposals) { truncated = true; break; }
        const { slot, tutor } = best.pair;
        best.emails.forEach(email => { placed.add(email); take(email, best.pair.span); });
        take(tutor.email, best.pair.span);
        tutorCount.set(tutor.email, (tutorCount.get(tutor.email) || 0) + 1);
        const free = new Map(slot.free.map(item => [item.email, item]));
        const chosen = best.emails.map(email => ({ email, name: students.get(email).name })).sort(byName);
        proposals.push({
            id: `${slot.id}|${tutor.email}`, slotId: slot.id, date: slot.date, day: slot.day, period: slot.period,
            startTime: slot.startTime, endTime: slot.endTime, start: slot.start, end: slot.end,
            tutor: { email: tutor.email, name: tutor.name }, students: chosen,
            // Booking over a pending request declines it, as the period's own detail warns.
            warnings: [
                ...chosen.filter(student => free.get(student.email).pendingRequest).map(student => ({
                    type: 'pendingRequest', student, start: free.get(student.email).pendingRequest.start, end: free.get(student.email).pendingRequest.end,
                })),
                // So does booking a tutor over a pending request they are on.
                ...(tutor.pendingRequest ? [{ type: 'pendingRequest', student: { email: tutor.email, name: tutor.name }, start: tutor.pendingRequest.start, end: tutor.pendingRequest.end }] : []),
            ],
        });
    }

    // Why everyone else is left out, checked in UNPLACED_REASONS order.
    const freeSomewhere = new Set(slots.flatMap(slot => slot.free.map(item => item.email)));
    // Still placeable with a tutor not yet given an overlapping suggestion: one pass over the pairs,
    // keeping for each student the largest group they could still join.
    const largestGroup = new Map();
    pairs.forEach(pair => {
        const emails = remaining(pair);
        emails.forEach(email => largestGroup.set(email, Math.max(largestGroup.get(email) || 0, emails.length)));
    });
    const reasonFor = email => {
        if (bookedSet.has(email)) return 'bookedThisWeek';
        if (missing.has(email)) return 'noTimetable';
        if (!freeSomewhere.has(email)) return 'noFreePeriod';
        if (!largestGroup.has(email)) return 'noTutor';
        return truncated && largestGroup.get(email) >= smallest ? 'planFull' : 'groupTooSmall';
    };
    const unplaced = [...students.values()].filter(student => !placed.has(student.email))
        .map(student => ({ email: student.email, name: student.name, reason: reasonFor(student.email) }))
        .sort((a, b) => UNPLACED_REASONS.indexOf(a.reason) - UNPLACED_REASONS.indexOf(b.reason) || byName(a, b));
    proposals.sort((a, b) => a.start.localeCompare(b.start) || byName(a.tutor, b.tutor));
    const reasons = Object.fromEntries(UNPLACED_REASONS.map(reason => [reason, unplaced.filter(item => item.reason === reason).length]));
    return { minGroup: smallest, proposals, unplaced, reasons, truncated };
}

// The only staff-typed text sent: the school's name and its period labels, kept short and dropped if they hold an email.
// Class and closed-day names are never included, as they can name a person.
const label = (text, max) => (typeof text === 'string' && text.trim() && !text.includes('@') ? text.trim().slice(0, max) : null);
const slotFacts = slot => ({ day: DAY_LABELS[slot.day] || slot.day, period: label(slot.period, 40), startTime: slot.startTime, endTime: slot.endTime });
// Tutors free for the whole period and eligible for at least one of the students free then.
const tutorsForSome = slot => slot.tutors.filter(tutor => tutor.status === 'available' && slot.free.some(item => !tutor.notEligibleFor.includes(item.email))).length;

/**
 * The plan's figures without any student, tutor or class name or email: the "At a
 * glance" block on the page, and the only thing ever sent to Claude for a summary.
 * Tutors are numbered 1, 2, … in the order they first appear in the plan.
 *
 * `context`: { schoolName, oneClass, yearLevel, free } for the filters in use;
 * `oneClass` only says whether one class was chosen, never which.
 */
export function planFacts(result, plan, { schoolName = null, oneClass = false, yearLevel = null, free = 'both' } = {}) {
    const days = result.week?.days || [];
    const first = days.find(day => day.term != null) || null;
    const slots = new Map((result.slots || []).map(slot => [slot.id, slot]));
    const total = (result.students || []).length;
    const tutorNumbers = new Map();
    (plan?.proposals || []).forEach(item => { if (!tutorNumbers.has(item.tutor.email)) tutorNumbers.set(item.tutor.email, tutorNumbers.size + 1); });
    const schoolDays = days.filter(day => day.status === 'school');
    return {
        school: label(schoolName, 120),
        filters: { yearLevel: yearLevel ?? null, oneClass: Boolean(oneClass), countsAsFree: FREE_LABELS[free] || FREE_LABELS.both },
        week: {
            start: result.week?.weekStart ?? null, end: result.week?.weekEnd ?? null,
            term: first?.term ?? null, weekOfTerm: first?.week ?? null, letter: first?.letter ?? null,
            closedDays: days.filter(day => day.status === 'closed').map(day => ({ day: DAY_LABELS[day.day], date: day.date })),
            holidayDays: days.filter(day => day.status === 'holiday').map(day => DAY_LABELS[day.day]),
        },
        students: total,
        studentsWithoutTimetable: (result.missing || []).length,
        bestTimes: (result.bestTimes || []).slice(0, FACT_LIMITS.bestTimes).map(id => slots.get(id)).filter(Boolean)
            .map(slot => ({ ...slotFacts(slot), freeCount: slot.free.length, of: total, tutorsForEveryone: slot.tutorsReady, tutorsForSome: tutorsForSome(slot) })),
        bestTimesTotal: result.bestTimesTotal ?? 0,
        smallestGroup: plan?.minGroup ?? PLAN_LIMITS.minGroup.default,
        proposals: (plan?.proposals || []).map(item => ({ ...slotFacts(item), studentCount: item.students.length, tutorNumber: tutorNumbers.get(item.tutor.email) })),
        studentsPlaced: (plan?.proposals || []).reduce((sum, item) => sum + item.students.length, 0),
        planFull: Boolean(plan?.truncated),
        notPlaced: { ...Object.fromEntries(UNPLACED_REASONS.map(reason => [reason, 0])), ...(plan?.reasons || {}) },
        // School days on which no tutor has any time in any period.
        daysWithNoTutor: schoolDays.filter(day => ![...slots.values()].some(slot => slot.date === day.date && slot.tutors.some(tutor => ['available', 'partial'].includes(tutor.status))))
            .map(day => DAY_LABELS[day.day]),
        pendingRequestWarnings: (plan?.proposals || []).reduce((sum, item) => sum + item.warnings.length, 0),
    };
}
