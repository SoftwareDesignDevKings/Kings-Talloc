import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { clearFirestoreEmulator, confirmAction, seedCanvasCourseInEmulator, seedCanvasEnrollmentInEmulator } from './wrapperFunctions.js';
import { publicHolidaysInTerms } from '../../src/lib/schools/nswPublicHolidays';

// Fixture term covering the whole current year, so "this week" is always in term.
const today = DateTime.now().setZone('Australia/Sydney');
const week = Math.round(today.startOf('week').diff(today.startOf('year').startOf('week'), 'weeks').weeks) + 1;
const letter = week % 2 === 1 ? 'A' : 'B';
const calendarName = `E2E calendar ${today.year}`;
const schoolName = 'E2E Partner High';
// A Monday in June, inside the fixture's whole-year term.
const closedDay = DateTime.fromObject({ year: today.year, month: 6, day: 1 }).startOf('week').plus({ weeks: 1 });

const typeDate = async (page, name, date) => {
    const field = page.getByRole('textbox', { name, exact: true });
    await field.fill(date);
    await field.press('Enter');
};

test.describe('Schools & Terms @teacherAdmin', () => {
    test.beforeEach(async () => {
        await clearFirestoreEmulator();
        await seedCanvasCourseInEmulator('e2e-partner-class', { name: 'Partner Year 10 Maths', courseCode: 'PARTNER10' });
        await seedCanvasEnrollmentInEmulator('e2e-partner-student', { courseId: 'e2e-partner-class', userId: 'student', userName: 'Student', email: 'student@kings.edu.au' });
        await seedCanvasEnrollmentInEmulator('e2e-partner-new', { courseId: 'e2e-partner-class', userId: 'new', userName: 'New Student', email: 'not-signed-in@example.edu' });
    });

    test('an admin creates a calendar and a school, sees this week\'s letter and links a class', async ({ page }) => {
        await page.goto('/admin/schools');
        await expect(page.getByRole('heading', { name: 'Schools & Terms', exact: true })).toBeVisible();
        await expect(page.getByText('Add a term calendar first, then add schools that use it.')).toBeVisible();
        await page.getByRole('button', { name: 'Go to term calendars', exact: true }).click();

        await page.getByRole('button', { name: 'Add term calendar', exact: true }).first().click();
        await page.getByRole('textbox', { name: 'Calendar name', exact: true }).fill(calendarName);
        await typeDate(page, 'Term 1 starts', `01/01/${today.year}`);
        await typeDate(page, 'Term 1 ends', `31/12/${today.year}`);
        await page.getByRole('button', { name: 'Add closed day', exact: true }).click();
        await typeDate(page, 'Closed day 1 date', closedDay.toFormat('dd/MM/yyyy'));
        await page.getByRole('textbox', { name: 'Closed day 1 name', exact: true }).fill("King's Birthday");
        await page.getByRole('button', { name: 'Create calendar', exact: true }).click();
        const calendarRow = page.getByRole('row').filter({ hasText: calendarName });
        await expect(calendarRow).toContainText(`01/01/${today.year} – 31/12/${today.year}`);
        await expect(calendarRow).toContainText('1 closed day');
        await calendarRow.getByRole('button', { name: `Edit ${calendarName}` }).click();
        await expect(page.getByRole('textbox', { name: 'Closed day 1 name', exact: true })).toHaveValue("King's Birthday");
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();

        await page.getByRole('tab', { name: /^Schools/ }).click();
        await page.getByRole('button', { name: 'Add school', exact: true }).first().click();
        await page.getByRole('textbox', { name: 'School name', exact: true }).fill(schoolName);
        await page.getByRole('button', { name: /Term 1 week 1/ }).click();
        await page.getByRole('option', { name: 'Week A', exact: true }).click();
        await expect(page.getByText(`Term 1, week ${week}`, { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Add period', exact: true }).first().click();
        await expect(page.getByRole('textbox', { name: 'Period 1 name, Default day', exact: true })).toHaveValue('Period 1');
        await page.getByRole('button', { name: 'Create school', exact: true }).click();

        const schoolRow = page.getByRole('row').filter({ hasText: schoolName });
        await expect(schoolRow).toContainText(`Week ${letter}`);
        await expect(schoolRow).toContainText(`Term 1, week ${week}`);
        // One term entered and nobody linked yet; bell times and the closed day are in.
        await expect(schoolRow.getByRole('cell').nth(4)).toContainText('To do');
        await expect(schoolRow.getByRole('cell').nth(4)).toContainText('Terms missing · No students');

        await page.getByRole('tab', { name: /^Term calendars/ }).click();
        await confirmAction(page, /Delete the term calendar/, () => calendarRow.getByRole('button', { name: `Delete ${calendarName}` }).click());
        await expect(page.getByText(/A school still uses this term calendar/)).toBeVisible();
        await expect(calendarRow).toBeVisible();

        await page.getByRole('tab', { name: 'Link students' }).click();
        await page.getByRole('button', { name: 'Canvas class', exact: true }).click();
        await page.getByRole('searchbox', { name: 'Search Canvas class', exact: true }).fill('Partner Year 10');
        await page.getByRole('option', { name: /Partner Year 10 Maths/ }).click();
        await expect(page.getByText('2 students in this class.')).toBeVisible();
        await page.getByRole('button', { name: 'Choose a school School', exact: true }).click();
        await page.getByRole('option', { name: schoolName, exact: true }).click();
        await page.getByRole('button', { name: 'Link students', exact: true }).click();
        await expect(page.getByText(`Linked 1 student in Partner Year 10 Maths (PARTNER10) to ${schoolName}.`)).toBeVisible();
        await expect(page.getByText('not-signed-in@example.edu')).toBeVisible();

        await page.getByRole('tab', { name: /^Schools/ }).click();
        await expect(schoolRow.getByRole('cell').nth(3)).toContainText('1');
        // The linked student has no timetable yet.
        await expect(schoolRow.getByRole('cell').nth(4)).toContainText('Terms missing · 1 timetable');
    });

    test('a calendar for next year takes its year from its terms and fills in the NSW public holidays', async ({ page }) => {
        const year = today.year + 1;
        const terms = [['01-28', '04-08'], ['04-27', '06-25'], ['07-20', '09-24'], ['10-12', '12-02']]
            .map(([start, end], index) => ({ term: index + 1, start: `${year}-${start}`, end: `${year}-${end}` }));
        // The King's Birthday is always in Term 2, so at least one is expected.
        const holidays = publicHolidaysInTerms(year, terms);
        const display = iso => iso.split('-').reverse().join('/');
        const name = `E2E calendar ${year}`;
        const expectClosedDays = async () => {
            for (const [index, holiday] of holidays.entries()) {
                await expect(page.getByRole('textbox', { name: `Closed day ${index + 1} date`, exact: true })).toHaveValue(display(holiday.date));
                await expect(page.getByRole('textbox', { name: `Closed day ${index + 1} name`, exact: true })).toHaveValue(holiday.label);
            }
            await expect(page.getByRole('textbox', { name: `Closed day ${holidays.length + 1} date`, exact: true })).toHaveCount(0);
        };

        await page.goto('/admin/schools');
        await page.getByRole('button', { name: 'Go to term calendars', exact: true }).click();
        await page.getByRole('button', { name: 'Add term calendar', exact: true }).first().click();
        await page.getByRole('textbox', { name: 'Calendar name', exact: true }).fill(name);
        await expect(page.getByRole('textbox', { name: 'Year', exact: true })).toHaveCount(0);
        for (const term of terms) {
            await typeDate(page, `Term ${term.term} starts`, display(term.start));
            await typeDate(page, `Term ${term.term} ends`, display(term.end));
        }
        await expectClosedDays();
        await page.getByRole('button', { name: 'Create calendar', exact: true }).click();

        const calendarRow = page.getByRole('row').filter({ hasText: name });
        await expect(calendarRow.getByRole('cell').nth(1)).toContainText(String(year));
        await expect(calendarRow).toContainText(holidays.length === 1 ? '1 closed day' : `${holidays.length} closed days`);
        await calendarRow.getByRole('button', { name: `Edit ${name}` }).click();
        await expectClosedDays();
        await page.getByRole('button', { name: 'Add NSW public holidays', exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: 'None to add.' })).toBeVisible();
        await expectClosedDays();
    });
});
