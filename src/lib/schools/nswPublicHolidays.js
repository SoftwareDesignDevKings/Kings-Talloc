import { DateTime } from 'luxon';
import { sydneyDay, termFor } from './schoolCalendar';

// Statewide NSW public holidays under the Public Holidays Act 2010, as listed at
// https://www.nsw.gov.au/about-nsw/public-holidays. The Bank Holiday is not a
// public holiday, and local holidays apply to one area only, so neither is here.
// Every year is worked out by today's standing rules plus the one-off days below. Past
// years (before 2026) may therefore miss a day declared once that is not listed here,
// and years before the Act (2011) followed older rules; calendars only need the
// coming years, which the official list covers.

// Days declared for one year only, which no standing rule produces.
const ONE_OFF = {
    // Easter Monday fell on Anzac Day, so Tuesday was proclaimed for it:
    // https://gazette.nsw.gov.au/gazette/2010/6/2010-75.pdf
    2011: [{ date: '2011-04-26', label: 'Easter Monday (additional day)' }],
    // https://www.nsw.gov.au/about-nsw/state-services/vale-her-majesty-queen-elizabeth/tributes-nsw
    2022: [{ date: '2022-09-22', label: 'National Day of Mourning' }],
    // A trial; a review starting in 2027 decides whether it continues. Sources:
    // https://www.nsw.gov.au/about-nsw/public-holidays and
    // https://www.nsw.gov.au/ministerial-releases/minns-labor-government-announces-extra-public-holiday-year
    2026: [{ date: '2026-04-27', label: 'Anzac Day (additional day)' }],
    2027: [{ date: '2027-04-26', label: 'Anzac Day (additional day)' }],
};

// UTC dates, so the answer is the same calendar day whatever the computer's time zone.
const day = (year, month, date) => DateTime.utc(year, month, date);
const isWeekend = date => date.weekday > 5;
const nextMonday = date => date.plus({ days: 8 - date.weekday });
const nthMonday = (year, month, n) => nextMonday(day(year, month, 1).minus({ days: 1 })).plus({ weeks: n - 1 });

/** Easter Sunday in the Gregorian calendar (the anonymous Gregorian algorithm). */
export function easterSunday(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    return day(year, month, ((h + l - 7 * m + 114) % 31) + 1);
}

/** NSW public holidays in a year from 2000 to 2100, as [{ date: 'YYYY-MM-DD', label }] sorted by date. */
export function nswPublicHolidays(year) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return [];
    const newYear = day(year, 1, 1), australiaDay = day(year, 1, 26), easter = easterSunday(year);
    const christmas = day(year, 12, 25), boxingDay = day(year, 12, 26);
    const holidays = [
        [newYear, "New Year's Day"],
        // A New Year's Day at the weekend adds the following Monday.
        isWeekend(newYear) && [nextMonday(newYear), "New Year's Day (additional day)"],
        // Australia Day at the weekend moves to the Monday; the weekend day itself is not a holiday.
        [isWeekend(australiaDay) ? nextMonday(australiaDay) : australiaDay, 'Australia Day'],
        [easter.minus({ days: 2 }), 'Good Friday'],
        [easter.minus({ days: 1 }), 'Easter Saturday'],
        [easter, 'Easter Sunday'],
        [easter.plus({ days: 1 }), 'Easter Monday'],
        // Anzac Day stays on 25 April, even at the weekend.
        [day(year, 4, 25), 'Anzac Day'],
        [nthMonday(year, 6, 2), "King's Birthday"],
        [nthMonday(year, 10, 1), 'Labour Day'],
        [christmas, 'Christmas Day'],
        [boxingDay, 'Boxing Day'],
        // The additional days are always 27 and 28 December, so they never collide.
        isWeekend(christmas) && [day(year, 12, 27), 'Christmas Day (additional day)'],
        isWeekend(boxingDay) && [day(year, 12, 28), 'Boxing Day (additional day)'],
    ].filter(Boolean).map(([date, label]) => ({ date: date.toISODate(), label }));
    // Easter can meet Anzac Day (as in 2038 and 2095); a calendar keeps one entry per date.
    return [...holidays, ...(ONE_OFF[year] || [])].sort((a, b) => a.date.localeCompare(b.date)).reduce((list, item) => {
        const last = list[list.length - 1];
        if (last?.date === item.date) last.label = `${last.label} / ${item.label}`;
        else list.push(item);
        return list;
    }, []);
}

/**
 * The year's NSW public holidays that fall on a weekday inside one of the terms
 * ([{ start, end }] as 'YYYY-MM-DD'): the only ones a calendar can store as closed days.
 */
export const publicHolidaysInTerms = (year, terms) =>
    nswPublicHolidays(year).filter(item => sydneyDay(item.date).weekday <= 5 && termFor({ terms }, item.date));
