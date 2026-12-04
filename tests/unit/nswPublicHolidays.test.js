import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { DateTime } from 'luxon';
import { easterSunday, nswPublicHolidays, publicHolidaysInTerms } from '@/lib/schools/nswPublicHolidays';

const dates = year => nswPublicHolidays(year).map(item => item.date);
const labelOn = (year, date) => nswPublicHolidays(year).find(item => item.date === date)?.label;
const weekday = iso => DateTime.fromISO(iso, { zone: 'utc' }).toFormat('cccc');

// Each list as published, without the Bank Holiday (not a public holiday).
const PDF_2021_2023 = 'https://www.nsw.gov.au/sites/default/files/noindex/2024-08/NSW-Public-Holidays-2021-2023.pdf';
const PDF_2024_2026 = 'https://www.nsw.gov.au/sites/default/files/noindex/2024-08/NSW-Public-Holiday-Guide-2024-2025-2026.pdf';
const PAGE = 'https://www.nsw.gov.au/about-nsw/public-holidays (read 4 December 2026)';
const PUBLISHED = [
    [2021, PDF_2021_2023, ['01-01', '01-26', '04-02', '04-03', '04-04', '04-05', '04-25', '06-14', '10-04', '12-25', '12-26', '12-27', '12-28']],
    // The PDF leaves out the one-off National Day of Mourning, 22 September, which the module adds.
    [2022, PDF_2021_2023, ['01-01', '01-03', '01-26', '04-15', '04-16', '04-17', '04-18', '04-25', '06-13', '10-03', '12-25', '12-26', '12-27'], ['2022-09-22']],
    [2023, PDF_2021_2023, ['01-01', '01-02', '01-26', '04-07', '04-08', '04-09', '04-10', '04-25', '06-12', '10-02', '12-25', '12-26']],
    [2024, PDF_2024_2026, ['01-01', '01-26', '03-29', '03-30', '03-31', '04-01', '04-25', '06-10', '10-07', '12-25', '12-26']],
    [2025, PDF_2024_2026, ['01-01', '01-27', '04-18', '04-19', '04-20', '04-21', '04-25', '06-09', '10-06', '12-25', '12-26']],
    // The current page, not the 2024 guide: it adds Monday 27 April, declared in February 2026.
    [2026, PAGE, ['01-01', '01-26', '04-03', '04-04', '04-05', '04-06', '04-25', '04-27', '06-08', '10-05', '12-25', '12-26', '12-28']],
    [2027, PAGE, ['01-01', '01-26', '03-26', '03-27', '03-28', '03-29', '04-25', '04-26', '06-14', '10-04', '12-25', '12-26', '12-27', '12-28']],
];

test.each(PUBLISHED)('%s matches the list as published in %s', (year, _source, list, oneOff = []) => {
    expect(dates(year)).toEqual([...list.map(date => `${year}-${date}`), ...oneOff].sort());
});

test('confirmed one-off days are included', () => {
    expect(labelOn(2011, '2011-04-26')).toBe('Easter Monday (additional day)');
    expect(labelOn(2022, '2022-09-22')).toBe('National Day of Mourning');
});

test('2027 is labelled for staff, King\'s Birthday included', () => {
    expect(nswPublicHolidays(2027)).toEqual([
        { date: '2027-01-01', label: "New Year's Day" },
        { date: '2027-01-26', label: 'Australia Day' },
        { date: '2027-03-26', label: 'Good Friday' },
        { date: '2027-03-27', label: 'Easter Saturday' },
        { date: '2027-03-28', label: 'Easter Sunday' },
        { date: '2027-03-29', label: 'Easter Monday' },
        { date: '2027-04-25', label: 'Anzac Day' },
        { date: '2027-04-26', label: 'Anzac Day (additional day)' },
        { date: '2027-06-14', label: "King's Birthday" },
        { date: '2027-10-04', label: 'Labour Day' },
        { date: '2027-12-25', label: 'Christmas Day' },
        { date: '2027-12-26', label: 'Boxing Day' },
        { date: '2027-12-27', label: 'Christmas Day (additional day)' },
        { date: '2027-12-28', label: 'Boxing Day (additional day)' },
    ]);
    expect(labelOn(2022, '2022-06-13')).toBe("King's Birthday");
});

test.each([
    // [year, the day that falls at the weekend, its weekday, the extra holiday or null, the extra holiday's label]
    [2022, '2022-01-01', 'Saturday', '2022-01-03', "New Year's Day (additional day)"],
    [2028, '2028-01-01', 'Saturday', '2028-01-03', "New Year's Day (additional day)"],
    [2023, '2023-01-01', 'Sunday', '2023-01-02', "New Year's Day (additional day)"],
    [2034, '2034-01-01', 'Sunday', '2034-01-02', "New Year's Day (additional day)"],
    [2021, '2021-12-25', 'Saturday', '2021-12-27', 'Christmas Day (additional day)'],
    [2032, '2032-12-25', 'Saturday', '2032-12-27', 'Christmas Day (additional day)'],
    [2022, '2022-12-25', 'Sunday', '2022-12-27', 'Christmas Day (additional day)'],
    [2033, '2033-12-25', 'Sunday', '2033-12-27', 'Christmas Day (additional day)'],
    [2026, '2026-12-26', 'Saturday', '2026-12-28', 'Boxing Day (additional day)'],
    [2037, '2037-12-26', 'Saturday', '2037-12-28', 'Boxing Day (additional day)'],
    [2021, '2021-12-26', 'Sunday', '2021-12-28', 'Boxing Day (additional day)'],
    [2032, '2032-12-26', 'Sunday', '2032-12-28', 'Boxing Day (additional day)'],
])('%s: %s (%s) adds %s', (year, date, day, extra, label) => {
    expect(weekday(date)).toBe(day);
    expect(dates(year)).toContain(date);
    expect(labelOn(year, extra)).toBe(label);
});

test.each([
    [2025, '2025-01-26', 'Sunday', '2025-01-27'],
    [2031, '2031-01-26', 'Sunday', '2031-01-27'],
    [2030, '2030-01-26', 'Saturday', '2030-01-28'],
    [2036, '2036-01-26', 'Saturday', '2036-01-28'],
])('%s: Australia Day on %s (%s) moves to the Monday, and the weekend day is not a holiday', (year, date, day, monday) => {
    expect(weekday(date)).toBe(day);
    expect(dates(year)).not.toContain(date);
    expect(labelOn(year, monday)).toBe('Australia Day');
});

test('a weekday New Year\'s, Christmas or Boxing Day adds nothing', () => {
    expect(dates(2024)).toEqual(expect.not.arrayContaining(['2024-01-02', '2024-01-03', '2024-12-27', '2024-12-28']));
    expect(dates(2025).filter(date => date.startsWith('2025-12'))).toEqual(['2025-12-25', '2025-12-26']);
});

test('Anzac Day stays on 25 April at the weekend; only the 2026 and 2027 trial adds the Monday', () => {
    expect(weekday('2026-04-25')).toBe('Saturday');
    expect(weekday('2027-04-25')).toBe('Sunday');
    expect(labelOn(2026, '2026-04-27')).toBe('Anzac Day (additional day)');
    expect(labelOn(2027, '2027-04-26')).toBe('Anzac Day (additional day)');
    // Weekend Anzac Days outside the trial: no extra day unless NSW declares one.
    expect(weekday('2032-04-25')).toBe('Sunday');
    expect(weekday('2037-04-25')).toBe('Saturday');
    expect(dates(2032)).toContain('2032-04-25');
    expect(dates(2032)).not.toContain('2032-04-26');
    expect(dates(2037)).not.toContain('2037-04-27');
    expect(dates(2021)).not.toContain('2021-04-26');
});

test('King\'s Birthday is the second Monday in June and Labour Day the first Monday in October', () => {
    expect(labelOn(2030, '2030-06-10')).toBe("King's Birthday");
    expect(labelOn(2030, '2030-10-07')).toBe('Labour Day');
    // When the month starts on a Monday, that Monday counts.
    expect(weekday('2037-06-01')).toBe('Monday');
    expect(weekday('2029-10-01')).toBe('Monday');
    expect(labelOn(2037, '2037-06-08')).toBe("King's Birthday");
    expect(labelOn(2029, '2029-10-01')).toBe('Labour Day');
});

test.each([
    [2000, '2000-04-23'], [2008, '2008-03-23'], [2011, '2011-04-24'], [2019, '2019-04-21'],
    [2024, '2024-03-31'], [2025, '2025-04-20'], [2038, '2038-04-25'],
])('Easter Sunday %s is %s', (year, date) => {
    expect(easterSunday(year).toISODate()).toBe(date);
    expect(labelOn(year, DateTime.fromISO(date).minus({ days: 2 }).toISODate())).toBe('Good Friday');
});

test('a date that is two holidays is listed once', () => {
    // Easter Monday 2095 is Anzac Day; Easter Sunday 2038 is too.
    expect(labelOn(2095, '2095-04-25')).toBe('Easter Monday / Anzac Day');
    expect(labelOn(2038, '2038-04-25')).toBe('Easter Sunday / Anzac Day');
    for (let year = 2000; year <= 2100; year++) {
        const list = dates(year);
        expect(new Set(list).size).toBe(list.length);
        expect([...list].sort()).toEqual(list);
        expect(list.every(date => date.startsWith(`${year}-`))).toBe(true);
    }
});

test('years outside 2000 to 2100 have none', () => {
    expect(nswPublicHolidays(1999)).toEqual([]);
    expect(nswPublicHolidays(2101)).toEqual([]);
    expect(nswPublicHolidays('2027')).toEqual([]);
});

// A teacher's 2027 terms: Australia Day, the Anzac Monday and Labour Day fall in the holidays.
const terms2027 = [
    { term: 1, start: '2027-01-28', end: '2027-04-08' }, { term: 2, start: '2027-04-27', end: '2027-06-25' },
    { term: 3, start: '2027-07-20', end: '2027-09-24' }, { term: 4, start: '2027-10-12', end: '2027-12-02' },
];

test('only weekdays inside a term can be closed days', () => {
    expect(publicHolidaysInTerms(2027, terms2027)).toEqual([
        { date: '2027-03-26', label: 'Good Friday' }, { date: '2027-03-29', label: 'Easter Monday' },
        { date: '2027-06-14', label: "King's Birthday" },
    ]);
    // Term edges count; Easter Saturday and Sunday never do.
    expect(publicHolidaysInTerms(2027, [{ start: '2027-03-26', end: '2027-04-26' }]).map(item => item.date))
        .toEqual(['2027-03-26', '2027-03-29', '2027-04-26']);
    expect(publicHolidaysInTerms(2027, [])).toEqual([]);
});

test('the answers do not depend on the computer\'s time zone', async () => {
    // Jest is pinned to Sydney time and a process cannot change its own zone, so a separate
    // Jest process runs the module under each TZ. Local-time Date arithmetic would shift a
    // day between Sydney and UTC, Honolulu (UTC-10) or Kiritimati (UTC+14).
    const root = path.resolve(__dirname, '../..');
    const config = JSON.stringify({
        rootDir: root, testEnvironment: 'node', testRegex: 'nswPublicHolidays\\.zoneProbe\\.js$',
        transform: { '^.+\\.(js|jsx)$': ['babel-jest', { presets: ['next/babel'] }] },
        moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
    });
    const sydney = [publicHolidaysInTerms(2027, terms2027)];
    for (let year = 2000; year <= 2100; year++) sydney.push(nswPublicHolidays(year));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'holiday-zones-'));
    try {
        await Promise.all(['UTC', 'Pacific/Honolulu', 'Pacific/Kiritimati'].map(async (zone, index) => {
            const out = path.join(folder, `${index}.json`);
            await promisify(execFile)(process.execPath, [require.resolve('jest/bin/jest'), '--config', config, '--watchman=false', '--ci'], {
                cwd: root, env: { ...process.env, TZ: zone, HOLIDAY_ZONE_PROBE: JSON.stringify({ terms: terms2027, out }) },
            });
            const probe = JSON.parse(fs.readFileSync(out, 'utf8'));
            // The child really ran in another zone (Sydney is -660 minutes in January).
            expect(probe.offset).toBe({ UTC: 0, 'Pacific/Honolulu': 600, 'Pacific/Kiritimati': -840 }[zone]);
            expect(probe.answers).toEqual(sydney);
        }));
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
}, 120000);
