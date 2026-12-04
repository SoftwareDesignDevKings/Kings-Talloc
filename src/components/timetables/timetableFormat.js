import { isoDay } from '@/lib/schools/schoolCalendar';
import { formatDisplayDate } from '@/utils/displayDate';

export const DAY_NAMES = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };
export const DAY_SHORT = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri' };

// Each kind has its own words and key, so colour is never the only difference.
export const KIND_OPTIONS = [
    { id: 'study', label: 'Study', key: 's', hint: 'Free. A study or free period.' },
    { id: 'tutored', label: 'Tutored', key: 't', hint: 'Free for in-class support, e.g. Enterprise Computing.' },
    { id: 'class', label: 'Class', key: 'c', hint: 'Not available. Any other lesson.' },
];
export const KIND_LABELS = Object.fromEntries(KIND_OPTIONS.map(kind => [kind.id, kind.label]));

export const STATUS_BADGES = {
    noSchool: { label: 'No school set', color: 'gray' },
    none: { label: 'Not entered', color: 'gray' },
    draft: { label: 'Draft', color: 'warning' },
    confirmed: { label: 'Confirmed', color: 'success' },
    expired: { label: 'Out of date', color: 'error' },
};
export const STATUS_FILTERS = [
    { id: 'all', label: 'Any status' },
    ...['none', 'draft', 'confirmed', 'expired'].map(id => ({ id, label: STATUS_BADGES[id].label })),
];

export const formatRange = ({ validFrom, validTo }) => `${formatDisplayDate(validFrom)} – ${formatDisplayDate(validTo)}`;

/** One-click validity ranges from the school's term calendar: each term, the whole year and the rest of it. */
export const rangePresets = (calendar, today) => {
    const terms = calendar?.terms || [];
    if (!terms.length) return [];
    const first = terms[0].start;
    const last = terms[terms.length - 1].end;
    const day = isoDay(today);
    return [
        ...terms.map(term => ({ id: `term-${term.term}`, label: `Term ${term.term}`, validFrom: term.start, validTo: term.end })),
        { id: 'year', label: `All of ${calendar.year}`, validFrom: first, validTo: last },
        ...(day > first && day < last ? [{ id: 'rest', label: 'Rest of the year', validFrom: day, validTo: last }] : []),
    ];
};

/** A new timetable starts at the current (or next) term and runs to the end of the school year. */
export const defaultRange = (calendar, today) => {
    const terms = calendar?.terms || [];
    const day = isoDay(today);
    const term = terms.find(item => item.end >= day);
    return term ? { validFrom: term.start, validTo: terms[terms.length - 1].end } : { validFrom: null, validTo: null };
};
