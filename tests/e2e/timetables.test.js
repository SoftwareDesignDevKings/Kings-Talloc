import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { TEST_USERS } from '../../src/lib/security/testUsers';
import { clearFirestoreEmulator, seedSchoolCalendarInEmulator, seedSchoolInEmulator, seedUserInEmulator } from './wrapperFunctions.js';

// Fixture term covering the whole current year, so a new timetable applies today.
const year = DateTime.now().setZone('Australia/Sydney').year;
const studentEmail = 'student@kings.edu.au';
const student = TEST_USERS[studentEmail].name;
const cell = (page, week, day, period) => page.getByRole('button', { name: new RegExp(`^Week ${week}, ${day}, ${period},`) });

test.describe('Timetables @teacherOnly', () => {
    test.beforeEach(async () => {
        await clearFirestoreEmulator();
        await seedSchoolCalendarInEmulator('e2e-calendar', { name: `E2E calendar ${year}`, year, terms: [{ term: 1, start: `${year}-01-01`, end: `${year}-12-31` }] });
        await seedSchoolInEmulator('e2e-school', {
            name: 'E2E Partner High', calendarId: 'e2e-calendar', firstWeekLetters: [{ year, term: 1, letter: 'A' }], weekOverrides: {},
            bellTimes: { periods: [{ label: 'Period 1', start: '08:40', end: '09:40' }, { label: 'Period 2', start: '09:40', end: '10:40' }],
                weekdays: { wednesday: [{ label: 'Period 1', start: '09:30', end: '10:30' }, { label: 'Sport', start: '13:00', end: '15:00' }] } },
        });
        await seedUserInEmulator(studentEmail, { ...TEST_USERS[studentEmail], email: studentEmail, hasSeenWelcome: true, hasSeenCalendarHelp: true, schoolId: 'e2e-school', yearLevel: 10 });
    });

    test('a teacher enters both weeks for a student, saves a draft and confirms it', async ({ page }) => {
        await page.goto('/timetables');
        await expect(page.getByRole('heading', { name: 'Timetables', exact: true })).toBeVisible();
        const row = page.getByRole('row').filter({ hasText: studentEmail });
        await expect(row).toContainText('Not entered');
        await expect(row).toContainText('Year 10');
        await row.getByRole('button', { name: `Open ${student}'s timetable` }).click();

        await expect(page.getByRole('heading', { name: student, exact: true })).toBeVisible();
        await expect(page.getByText('Periods left as “Not entered” are never treated as free.')).toBeVisible();
        await expect(cell(page, 'A', 'Wednesday', 'Sport')).toHaveAccessibleName('Week A, Wednesday, Sport, 13:00 to 15:00: not entered');

        // Keyboard: S marks a study period, then the arrow keys move on.
        await cell(page, 'A', 'Monday', 'Period 1').click();
        await page.keyboard.press('s');
        await page.keyboard.press('ArrowRight');
        await expect(cell(page, 'A', 'Tuesday', 'Period 1')).toBeFocused();
        // Mouse: choose what a click sets, then click.
        await page.getByText('Set Tutored', { exact: true }).click();
        await cell(page, 'A', 'Wednesday', 'Sport').click();
        await page.getByRole('textbox', { name: 'Label (optional)' }).fill('Enterprise Computing');
        await expect(cell(page, 'A', 'Wednesday', 'Sport')).toHaveAccessibleName(/: Tutored, Enterprise Computing$/);
        await page.getByRole('button', { name: 'Set unset periods to Class', exact: true }).click();
        await expect(cell(page, 'A', 'Friday', 'Period 2')).toHaveAccessibleName(/: Class$/);
        await page.getByRole('button', { name: 'Copy Week A to Week B', exact: true }).click();
        await expect(cell(page, 'B', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study$/);
        await expect(page.getByText('Every period is entered.')).toBeVisible();

        await page.getByRole('button', { name: 'Save draft', exact: true }).click();
        await expect(page.getByText(`Draft saved. ${student}`)).toBeVisible();
        await expect(page.getByText('Draft', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Confirm timetable', exact: true }).click();
        await expect(page.getByText(`Timetable confirmed. ${student}`)).toBeVisible();
        await expect(page.getByText(/^Confirmed by teacher@kings\.edu\.au/)).toBeVisible();

        await page.getByRole('button', { name: 'Back to students', exact: true }).click();
        await expect(row).toContainText('Confirmed');
        await expect(row).toContainText(`01/01/${year} – 31/12/${year}`);
    });
});
