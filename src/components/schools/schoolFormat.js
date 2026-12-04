import { schoolWeek, sydneyDay } from '@/lib/schools/schoolCalendar';
import { formatDisplayDate } from '@/utils/displayDate';

// The date pickers work in local wall-clock Dates; stored dates are 'YYYY-MM-DD'.
export const toIsoDate = date => date
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : null;
export const fromIsoDate = iso => {
    if (!iso) return null;
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(year, month - 1, day);
};
export const formatTermRange = term => `${formatDisplayDate(term.start)} – ${formatDisplayDate(term.end)}`;

/** What an admin sees as the sanity check for a school: this week's letter, term and week. */
export const describeWeek = (school, calendar, date) => {
    if (!calendar) return { label: 'No term calendar', color: 'error', detail: 'Choose a term calendar for this school.' };
    const week = schoolWeek(school, calendar, date);
    if (!week) {
        const inYear = calendar.year === sydneyDay(date)?.year;
        return { label: 'Not in term', color: 'gray', detail: inYear ? 'School holidays' : `Calendar is for ${calendar.year}` };
    }
    const detail = `Term ${week.term}, week ${week.week}`;
    return week.letter ? { label: `Week ${week.letter}`, color: 'brand', detail } : { label: 'Letter not set', color: 'warning', detail };
};
