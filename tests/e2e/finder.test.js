import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { TEST_USERS } from '../../src/lib/security/testUsers';
import { defaultFinderWeek } from '../../src/lib/schools/freeTimeFinder';
import {
    clearFirestoreEmulator, seedSchoolCalendarInEmulator, seedSchoolInEmulator, seedStudentEligibilityInEmulator,
    seedStudentTimetableInEmulator, seedTutorAvailabilityInEmulator, seedUserInEmulator,
} from './wrapperFunctions.js';

// The week after the one the finder opens on, so the session is in the future whatever
// day this runs. The fixture term covers that Monday's whole year.
const monday = DateTime.fromISO(defaultFinderWeek(new Date()), { zone: 'Australia/Sydney' }).plus({ weeks: 1 });
const year = monday.year;
const date = monday.toISODate();
const at = time => DateTime.fromISO(`${date}T${time}`, { zone: 'Australia/Sydney' }).toJSDate();
const tutorEmail = 'tutor@kings.edu.au';
const tutor = TEST_USERS[tutorEmail].name;
const john = { email: 'student@kings.edu.au', name: TEST_USERS['student@kings.edu.au'].name };
const jane = { email: 'partner.student@kings.edu.au', name: 'Jane Partner' };
// Both letters, so Monday Period 1 is free whichever week of the cycle next week is.
const entries = kind => ['A', 'B'].flatMap(week => [
    { week, day: 'monday', period: 'Period 1', kind, label: kind === 'study' ? 'Study' : 'Enterprise Computing' },
    { week, day: 'monday', period: 'Period 2', kind: 'class', label: 'Maths' },
]);
const timetable = (studentEmail, kind) => ({ studentEmail, schoolId: 'e2e-school', validFrom: `${year}-01-01`, validTo: `${year}-12-31`,
    status: 'confirmed', source: 'manual', entries: entries(kind), revision: 1 });
const slotName = `${monday.toFormat('cccc d LLL')}, Period 1, 08:40 to 09:40`;

test.use({ timezoneId: 'Australia/Sydney' });

test.describe('Session Planner @teacherOnly', () => {
    test.beforeEach(async () => {
        await clearFirestoreEmulator();
        await seedSchoolCalendarInEmulator('e2e-calendar', { name: `E2E calendar ${year}`, year, terms: [{ term: 1, start: `${year}-01-01`, end: `${year}-12-31` }] });
        await seedSchoolInEmulator('e2e-school', {
            name: 'E2E Partner High', calendarId: 'e2e-calendar', firstWeekLetters: [{ year, term: 1, letter: 'A' }], weekOverrides: {},
            bellTimes: { periods: [{ label: 'Period 1', start: '08:40', end: '09:40' }, { label: 'Period 2', start: '09:40', end: '10:40' }], weekdays: {} },
        });
        await seedUserInEmulator(john.email, { ...TEST_USERS[john.email], email: john.email, hasSeenWelcome: true, hasSeenCalendarHelp: true, schoolId: 'e2e-school', yearLevel: 12 });
        await seedUserInEmulator(jane.email, { email: jane.email, name: jane.name, role: 'student', defaultRole: 'student', userRoles: [], schoolId: 'e2e-school', yearLevel: 12 });
        await seedStudentTimetableInEmulator('e2e-john', timetable(john.email, 'study'));
        await seedStudentTimetableInEmulator('e2e-jane', timetable(jane.email, 'tutored'));
        await seedStudentEligibilityInEmulator(john.email, [tutorEmail]);
        await seedStudentEligibilityInEmulator(jane.email, [tutorEmail]);
        await seedTutorAvailabilityInEmulator('e2e-finder-availability', { title: 'Availability', tutor: tutorEmail, start: at('08:00'), end: at('12:00'), workType: ['work'], locationType: 'onsite' });
    });

    test('the page scrolls with the mouse wheel, also over the week grid', async ({ page }) => {
        // The app shell does not scroll, so the planner must. Scrolling an element into view works
        // even when nothing can scroll, so this turns the wheel as a person would: on a desktop,
        // and in a narrow window, where each box in the page area keeps its scrolling to itself.
        for (const width of [1280, 679]) {
            await page.setViewportSize({ width, height: 720 });
            await page.goto('/finder');
            await expect(page.getByText(/^Comparing 2 students at E2E Partner High/)).toBeVisible();
            await page.getByRole('button', { name: 'Next week', exact: true }).click();
            const cell = page.getByRole('button', { name: `${slotName}: 2 of 2 students free, 1 eligible tutor available`, exact: true });
            const planHeading = page.getByRole('heading', { name: 'Suggested plan', exact: true });
            await expect(page.getByRole('list', { name: 'Suggested sessions' }).getByRole('listitem')).toHaveCount(1);
            await expect(cell).toBeInViewport();
            await expect(planHeading).not.toBeInViewport();

            const box = await cell.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.wheel(0, 2000);
            await expect(planHeading).toBeInViewport();
        }
    });

    test('a teacher finds the period two students share, sees the tutor and books it through the usual form', async ({ page }) => {
        await page.goto('/finder');
        await expect(page.getByRole('heading', { name: 'Session Planner', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'E2E Partner High School', exact: true })).toBeVisible();
        await expect(page.getByText(/^Comparing 2 students at E2E Partner High/)).toBeVisible();
        await page.getByRole('button', { name: 'Next week', exact: true }).click();

        const cell = page.getByRole('button', { name: `${slotName}: 2 of 2 students free, 1 eligible tutor available`, exact: true });
        await expect(cell).toBeVisible();
        await expect(page.getByRole('button', { name: new RegExp(`^${monday.toFormat('cccc d LLL')}, Period 2, .*: 0 of 2 students free$`) })).toBeVisible();
        const best = page.getByRole('list', { name: 'Best times' }).getByRole('button').first();
        await expect(best).toContainText('2 of 2 free · 1 tutor');
        await best.click();

        const heading = page.getByRole('heading', { name: `${monday.toFormat('cccc d LLLL')}, Period 1`, exact: true });
        await expect(heading).toBeFocused();
        const detail = page.locator('section').filter({ has: heading });
        await expect(detail).toContainText('2 of 2 students free together');
        await expect(detail).toContainText(`${john.name}Year 12 · StudyNot free (0)`);
        await expect(detail).toContainText(`${jane.name}Year 12 · Tutored: Enterprise Computing`);
        await expect(detail).toContainText(`Available for the whole period (1)${tutor}onsiteThat day: 08:00–12:00 onsite`);

        await detail.getByRole('radiogroup', { name: 'Tutor' }).getByText(tutor, { exact: true }).click();
        await expect(detail.getByRole('radio', { name: tutor })).toBeChecked();
        await detail.getByRole('button', { name: 'Book this time', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Add New Event', exact: true });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('textbox', { name: 'Event title' })).toHaveValue('Tutoring: E2E Partner High');
        await expect(dialog.locator('[data-date-time-field="start"] input[name="start"]')).toHaveValue(`${date}T08:40:00`);
        await expect(dialog.locator('[data-date-time-field="end"] input[name="end"]')).toHaveValue(`${date}T09:40:00`);
        await dialog.getByRole('button', { name: 'Participants' }).click();
        await expect(dialog.getByText(tutor, { exact: true })).toBeVisible();
        await expect(dialog.getByText(john.name, { exact: true })).toBeVisible();
        await expect(dialog.getByText(jane.name, { exact: true })).toBeVisible();

        // Saved by the existing form and scheduling route; afterwards both students are booked then.
        await dialog.getByRole('button', { name: 'Add Event', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole('button', { name: `${slotName}: 0 of 2 students free`, exact: true })).toBeVisible();
        await page.getByRole('button', { name: `${slotName}: 0 of 2 students free`, exact: true }).click();
        await expect(page.locator('section').filter({ has: heading })).toContainText(`${john.name}Year 12 · Already booked in a session then (Tutoring: E2E Partner High, 08:40–09:40)`);
    });

    test('the suggested plan books through the usual form, then stops suggesting those students; its summary is a fixture', async ({ page }) => {
        // Both are also free on Tuesday with the tutor there, so after booking Monday the plan could suggest them again.
        const tuesday = { week: 'A', day: 'tuesday', period: 'Period 1', kind: 'study', label: 'Study' };
        await seedStudentTimetableInEmulator('e2e-john', { ...timetable(john.email, 'study'), entries: [...entries('study'), tuesday, { ...tuesday, week: 'B' }] });
        await seedStudentTimetableInEmulator('e2e-jane', { ...timetable(jane.email, 'tutored'), entries: [...entries('tutored'), tuesday, { ...tuesday, week: 'B' }] });
        const tuesdayAt = time => DateTime.fromISO(`${monday.plus({ days: 1 }).toISODate()}T${time}`, { zone: 'Australia/Sydney' }).toJSDate();
        await seedTutorAvailabilityInEmulator('e2e-finder-availability-tuesday', { title: 'Availability', tutor: tutorEmail, start: tuesdayAt('08:00'), end: tuesdayAt('12:00'), workType: ['work'], locationType: 'onsite' });
        // Never the real model: the summary route is answered here, and what the page sends is checked.
        const summaryRequests = [];
        await page.route('**/api/finder/summary', async route => {
            summaryRequests.push(route.request().postDataJSON());
            await route.fulfill({ json: { model: 'fixture', summary: { headline: 'One session fits both students.', paragraphs: ['Tutor 1 can take Monday Period 1.'], points: ['Review and book it.'] } } });
        });

        await page.goto('/finder');
        await expect(page.getByText(/^Comparing 2 students at E2E Partner High/)).toBeVisible();
        await page.getByRole('button', { name: 'Next week', exact: true }).click();
        const plan = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Suggested plan', exact: true }) });
        const suggestions = plan.getByRole('list', { name: 'Suggested sessions' }).getByRole('listitem');
        await expect(suggestions).toHaveCount(1);
        await expect(suggestions.first()).toContainText(`${monday.toFormat('ccc d LLL')}, Period 1 08:40–09:40`);
        await expect(suggestions.first()).toContainText(`Tutor: ${tutor}`);
        await expect(suggestions.first()).toContainText(`2 students: ${[jane.name, john.name].sort((a, b) => a.localeCompare(b)).join(', ')}`);
        await expect(plan.getByText('Students placed', { exact: true }).locator('xpath=following-sibling::dd')).toHaveText('2 of 2');

        await plan.getByRole('button', { name: 'Write a summary', exact: true }).click();
        const summary = plan.locator('section').filter({ has: page.getByRole('heading', { name: 'One session fits both students.' }) });
        await expect(summary).toContainText('Written by Claude from the figures above.');
        await expect(plan.getByRole('status').filter({ hasText: 'Summary written.' })).toBeVisible();
        // The filters and the key of the figures on screen, as the server's GET gave it; nothing else.
        expect(summaryRequests).toEqual([{ schoolId: 'e2e-school', week: monday.toISODate(), free: 'both', minGroup: '1', factsKey: expect.stringMatching(/^[0-9a-f]{64}$/) }]);

        await suggestions.first().getByRole('button', { name: /^Review and book/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Add New Event', exact: true });
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('[data-date-time-field="start"] input[name="start"]')).toHaveValue(`${date}T08:40:00`);
        await expect(dialog.locator('[data-date-time-field="end"] input[name="end"]')).toHaveValue(`${date}T09:40:00`);
        await dialog.getByRole('button', { name: 'Participants' }).click();
        await expect(dialog.getByText(tutor, { exact: true })).toBeVisible();
        await expect(dialog.getByText(john.name, { exact: true })).toBeVisible();
        await expect(dialog.getByText(jane.name, { exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: 'Add Event', exact: true }).click();
        await expect(dialog).toHaveCount(0);

        // Saved through the existing form and route. Tuesday still has room, but they already have this week's session.
        await expect(plan).toContainText('Already have a tutoring session this week (2)');
        await expect(plan.getByRole('list', { name: 'Suggested sessions' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: `${monday.plus({ days: 1 }).toFormat('cccc d LLL')}, Period 1, 08:40 to 09:40: 2 of 2 students free, 1 eligible tutor available`, exact: true })).toBeVisible();
        // The finder's data changed, so the old summary went with it.
        await expect(summary).toHaveCount(0);
        expect(summaryRequests).toHaveLength(1);
    });
});
