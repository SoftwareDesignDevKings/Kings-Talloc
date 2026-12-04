import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { TEST_USERS } from '../../src/lib/security/testUsers';
import { clearFirestoreEmulator, seedSchoolCalendarInEmulator, seedSchoolInEmulator, seedUserInEmulator } from './wrapperFunctions.js';

// Fixture term covering the whole current year, so a new timetable applies today.
const year = DateTime.now().setZone('Australia/Sydney').year;
const studentEmail = 'student@kings.edu.au';
const student = TEST_USERS[studentEmail].name;
// A small workbook (sheet "Week A": Period / Start / Monday, then 1 / 08:40 / Ent Comp) and what the reader would return for it.
const workbook = path.join(__dirname, 'fixtures', 'timetable-upload.xlsx');
const extraction = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'timetable-extraction.json'), 'utf8'));
const cell = (page, week, day, period) => page.getByRole('button', { name: new RegExp(`^Week ${week}, ${day}, ${period},`) });
const school = { name: 'E2E Partner High', calendarId: 'e2e-calendar', firstWeekLetters: [{ year, term: 1, letter: 'A' }], weekOverrides: {} };
const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

test.describe('Timetables @teacherOnly', () => {
    test.beforeEach(async () => {
        await clearFirestoreEmulator();
        await seedSchoolCalendarInEmulator('e2e-calendar', { name: `E2E calendar ${year}`, year, terms: [{ term: 1, start: `${year}-01-01`, end: `${year}-12-31` }] });
        await seedSchoolInEmulator('e2e-school', {
            ...school,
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
        await expect(page.getByText('All periods entered.')).toBeVisible();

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

    test('the editor scrolls with the mouse wheel, also over the week grid', async ({ page }) => {
        // Ten periods make the editor taller than the window. Scrolling an element into view works even
        // when nothing can scroll, so this turns the wheel as a person would: on a desktop, and in a narrow
        // window, where each box in the page area keeps its scrolling to itself.
        await seedSchoolInEmulator('e2e-school', { ...school, bellTimes: { periods: Array.from({ length: 10 }, (_, index) => ({
            label: `Period ${index + 1}`, start: time(480 + index * 40), end: time(520 + index * 40) })) } });
        for (const width of [1280, 679]) {
            await page.setViewportSize({ width, height: 720 });
            await page.goto('/timetables');
            await page.getByRole('row').filter({ hasText: studentEmail }).getByRole('button', { name: `Open ${student}'s timetable` }).click();
            const heading = page.getByRole('heading', { name: student, exact: true });
            const saveDraft = page.getByRole('button', { name: 'Save draft', exact: true });
            const monday = cell(page, 'A', 'Monday', 'Period 1');
            await expect(heading).toBeVisible();

            // Wheel the week into view from above it, then turn the wheel over one of its periods.
            const headingBox = await heading.boundingBox();
            await page.mouse.move(headingBox.x + 10, headingBox.y + headingBox.height / 2);
            await page.mouse.wheel(0, (await monday.boundingBox()).y - headingBox.y - 40);
            await expect(monday).toBeInViewport();
            await expect(saveDraft).not.toBeInViewport();
            const box = await monday.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(0, 2000);
            await expect(saveDraft).toBeInViewport();
        }
    });

    test('tabbing to the file picker in a short window keeps the whole editor in reach', async ({ page }) => {
        // The file input is hidden behind its label. If it is not kept inside the editor, focusing it in a
        // short window scrolls the fixed page area instead, pushing the editor's top out of the window
        // where no wheel can bring it back.
        await seedSchoolInEmulator('e2e-school', { ...school, bellTimes: { periods: Array.from({ length: 10 }, (_, index) => ({
            label: `Period ${index + 1}`, start: time(480 + index * 40), end: time(520 + index * 40) })) } });
        await page.setViewportSize({ width: 1280, height: 600 });
        await page.goto('/timetables');
        await page.getByRole('row').filter({ hasText: studentEmail }).getByRole('button', { name: `Open ${student}'s timetable` }).click();
        const heading = page.getByRole('heading', { name: student, exact: true });
        const back = page.getByRole('button', { name: 'Back to students', exact: true });
        await expect(heading).toBeVisible();

        await back.focus();
        const fileInput = page.getByLabel(/^Choose a (different )?file$/);
        for (let stop = 0; stop < 40 && !(await fileInput.evaluate(input => input === document.activeElement)); stop++) await page.keyboard.press('Tab');
        await expect(fileInput).toBeFocused();
        await expect(page.getByText('Choose a file', { exact: true })).toBeInViewport({ ratio: 1 });

        // Back to the mouse: wheel up over the editor to its top, then down to its end.
        const box = await page.getByRole('button', { name: 'Read timetable', exact: true }).boundingBox();
        await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2);
        await page.mouse.wheel(0, -3000);
        await expect(back).toBeInViewport({ ratio: 1 });
        await expect(heading).toBeInViewport({ ratio: 1 });
        await page.mouse.wheel(0, 4000);
        await expect(page.getByRole('button', { name: 'Confirm timetable', exact: true })).toBeInViewport({ ratio: 1 });
    });

    test('a teacher fills a timetable from an uploaded workbook, checks it and saves a draft', async ({ page }) => {
        // The reading route is answered here with a fixture, so no model is ever called.
        let sent = '';
        await page.route('**/api/timetables/extract', async route => {
            sent = route.request().postDataBuffer()?.toString('utf8') || '';
            await route.fulfill({ json: extraction });
        });
        await page.goto('/timetables');
        await page.getByRole('row').filter({ hasText: studentEmail }).getByRole('button', { name: `Open ${student}'s timetable` }).click();
        await expect(page.getByRole('heading', { name: student, exact: true })).toBeVisible();

        await page.getByLabel(/^Choose a (different )?file$/).setInputFiles(workbook);
        await page.getByRole('button', { name: 'Read timetable', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Read from timetable-upload.xlsx' })).toBeVisible();
        // The workbook was turned into text in the browser before it was sent.
        expect(sent).toContain('filename="timetable-upload.tsv"');
        expect(sent).toContain('Sheet: Week A');
        expect(sent).toContain('1\t08:40\tEnt Comp');
        // The open student is named for the reader, by name only.
        expect(sent).toMatch(/name="studentName"\r\n\r\nJohn Doe\r\n/);
        expect(sent).not.toContain(studentEmail);
        const result = page.getByRole('region', { name: 'What was read from the file' });
        await expect(result.getByText('Doe, John', { exact: true })).toBeVisible();
        await expect(result.getByText(student, { exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Not filled (1)' })).toBeVisible();
        await expect(page.getByText('The Week B page was faint in places.')).toBeVisible();

        await page.getByRole('button', { name: 'Fill the grid', exact: true }).click();
        await expect(cell(page, 'A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, Private Study, from file, not saved$/);
        await expect(cell(page, 'A', 'Wednesday', 'Sport')).toHaveAccessibleName(/: Tutored, Enterprise Computing, from file, not saved$/);
        await expect(cell(page, 'A', 'Tuesday', 'Period 1')).toHaveAccessibleName(/not entered$/);

        await page.getByRole('button', { name: 'Save draft', exact: true }).click();
        await expect(page.getByText(`Draft saved. ${student}`)).toBeVisible();
        await expect(page.getByText('Filled from an uploaded file')).toBeVisible();
        // Saved, so nothing is marked as unsaved any more.
        await expect(cell(page, 'A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, Private Study$/);
        await page.getByRole('tab', { name: /^Week B/ }).click();
        await expect(cell(page, 'B', 'Friday', 'Period 2')).toHaveAccessibleName(/: Class, Maths$/);
    });
});
