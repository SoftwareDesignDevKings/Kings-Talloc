import { DateTime } from 'luxon';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';
import { DAY_NAMES, DAY_SHORT, KIND_LABELS } from '@/components/timetables/timetableFormat';

export { DAY_NAMES, DAY_SHORT, KIND_LABELS };

// Plain words for why a student is not free in a period.
export const REASON_TEXT = {
    booked: 'Already booked in a session then',
    class: 'In class',
    tutoredExcluded: 'Tutored class, not counted (study periods only)',
    unset: 'Period not filled in',
    noTimetable: 'No confirmed timetable for this day',
};

// Why a student has no confirmed timetable for the week.
export const MISSING_TEXT = {
    draft: 'still a draft',
    expired: 'timetable has ended',
    notYet: 'timetable starts later',
    none: 'no timetable entered',
};

export const LOCATION_TEXT = { onsite: 'onsite', remote: 'remote' };

// Why a student is not in any suggested session, in plain words.
export const UNPLACED_TEXT = {
    bookedThisWeek: 'Already have a tutoring session this week',
    noTimetable: 'No confirmed timetable for this week',
    noFreePeriod: 'Not free in any period still to come this week',
    noTutor: 'Free, but no eligible tutor is available for a whole period then',
    groupTooSmall: 'Only fit a group smaller than the smallest group chosen',
    planFull: 'Left out because the plan already has its full number of sessions',
};

/** 'HH:mm' in Sydney time for an instant. */
export const sydneyTime = value => DateTime.fromISO(value, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('HH:mm');
/** 'Mon 8 Feb' for a 'YYYY-MM-DD' school date. */
export const shortDate = date => DateTime.fromISO(date, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('ccc d LLL');
export const dayMonth = date => DateTime.fromISO(date, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('d LLL');
export const weekdayShort = date => DateTime.fromISO(date, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('ccc');
export const longDate = date => DateTime.fromISO(date, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('cccc d LLLL');

export const count = (value, one, many) => `${value} ${value === 1 ? one : many}`;

/** '8 – 12 Feb 2027', or across months '29 Mar – 2 Apr 2027'. */
export const weekRange = week => {
    const [start, end] = [week.weekStart, week.weekEnd].map(date => DateTime.fromISO(date, { zone: SYDNEY_ZONE, locale: 'en-AU' }));
    if (start.month === end.month) return `${start.toFormat('d')} – ${end.toFormat('d LLL yyyy')}`;
    return start.year === end.year ? `${start.toFormat('d LLL')} – ${end.toFormat('d LLL yyyy')}` : `${start.toFormat('d LLL yyyy')} – ${end.toFormat('d LLL yyyy')}`;
};

/** Term, week of term and Week A/B for a school week, and which days are school days when not all are. */
export const describeWeek = week => {
    if (!week || week.status === 'noCalendar') return 'No term calendar';
    const inTerm = week.days.filter(day => day.status !== 'holiday');
    if (!inTerm.length) return 'Outside term (school holidays)';
    const first = inTerm[0];
    const parts = [`Term ${first.term}, Week ${first.week}`, first.letter ? `Week ${first.letter}` : 'Week A/B not set'];
    if (inTerm.length < week.days.length) {
        const days = inTerm.length === 1 ? DAY_SHORT[first.day] : `${DAY_SHORT[first.day]}–${DAY_SHORT[inTerm[inTerm.length - 1].day]}`;
        parts.push(`in term ${days} only`);
    }
    inTerm.filter(day => day.status === 'closed').forEach(day => parts.push(`${DAY_SHORT[day.day]} closed${day.closedLabel ? ` (${day.closedLabel})` : ''}`));
    return parts.join(' · ');
};

/** Why a week has nothing to compare, in a sentence that says what to do next. */
export const weekProblem = (week, schoolName) => ({
    holiday: `This week is outside term at ${schoolName}. Choose a week in term.`,
    closed: `${schoolName} is closed on every term day this week. Choose another week.`,
    noLetter: `Week A/B is not set for this term at ${schoolName}, so timetables cannot be matched to it. An admin sets the first week's letter in Schools & Terms.`,
    noBellTimes: `${schoolName} has no bell times yet. An admin adds them in Schools & Terms.`,
    noCalendar: `${schoolName}'s term calendar could not be found. An admin can choose one in Schools & Terms.`,
})[week?.status] || null;
