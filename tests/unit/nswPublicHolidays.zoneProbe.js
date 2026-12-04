// Not a test on its own: nswPublicHolidays.test.js runs this in a separate Jest process
// under another TZ, then compares what it writes with the answers in Sydney time.
import fs from 'fs';
import { test } from '@jest/globals';
import { nswPublicHolidays, publicHolidaysInTerms } from '@/lib/schools/nswPublicHolidays';

test('write the answers in this time zone', () => {
    const { terms, out } = JSON.parse(process.env.HOLIDAY_ZONE_PROBE);
    const answers = [publicHolidaysInTerms(2027, terms)];
    for (let year = 2000; year <= 2100; year++) answers.push(nswPublicHolidays(year));
    fs.writeFileSync(out, JSON.stringify({ offset: new Date(2027, 0, 1).getTimezoneOffset(), answers }));
});
