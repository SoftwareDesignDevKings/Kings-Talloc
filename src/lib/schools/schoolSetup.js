import { isoDay } from './schoolCalendar';

/**
 * What a school still needs before the finder can rely on it, as short labels.
 * An empty list means it is ready. `missingTimetables` is how many linked students
 * have no confirmed timetable that is still current (null while it is loading).
 */
export function setupIssues(school, calendar, { missingTimetables = null, today = new Date() } = {}) {
    const issues = [];
    const year = Number(isoDay(today)?.slice(0, 4));
    if (!calendar) issues.push('No term calendar');
    else if (!calendar.terms?.length) issues.push('No term dates');
    else {
        if (calendar.year < year) issues.push(`${calendar.year} calendar`);
        else if (calendar.terms.length < 4) issues.push('Terms missing');
        const letters = new Set((school.firstWeekLetters || []).filter(item => item.year === calendar.year).map(item => item.term));
        if (calendar.terms.some(term => !letters.has(term.term))) issues.push('Week A/B not set');
        if (!calendar.closedDays?.length) issues.push('No holidays');
    }
    if (!school.bellTimes?.periods?.length) issues.push('No bell times');
    if (!school.studentCount) issues.push('No students');
    else if (missingTimetables > 0) issues.push(`${missingTimetables} ${missingTimetables === 1 ? 'timetable' : 'timetables'}`);
    return issues;
}

/** Linked students without a confirmed timetable that ends today or later. */
export function countMissingTimetables(linkedEmails, timetables, today = new Date()) {
    const day = isoDay(today);
    const covered = new Set(timetables.filter(item => item.status === 'confirmed' && item.validTo >= day).map(item => String(item.studentEmail).toLowerCase()));
    return linkedEmails.filter(email => !covered.has(String(email).toLowerCase())).length;
}
