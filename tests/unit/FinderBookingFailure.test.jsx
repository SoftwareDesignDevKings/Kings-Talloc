import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { findFreeTime, finderWeek } from '@/lib/schools/freeTimeFinder';
import FreeTimeFinder from '@/components/finder/FreeTimeFinder';

jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
// Plain controls, so the test drives the page and reads what it hands on.
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, isDisabled, href, 'aria-label': label }) => (href
        ? <a href={href}>{children}</a>
        : <button type="button" aria-label={label} disabled={isDisabled} onClick={onPress}>{children}</button>),
}));
jest.mock('@/components/untitled/badge', () => ({ Badge: ({ children }) => <span>{children}</span> }));
jest.mock('@/components/untitled/table-card', () => ({ TableCard: { Root: ({ children }) => <div>{children}</div> } }));
jest.mock('@/components/untitled/select', () => ({
    Select: ({ label, selectedKey, onSelectionChange, items, isDisabled }) => (
        <select aria-label={label} value={selectedKey ?? ''} disabled={isDisabled} onChange={event => onSelectionChange(event.target.value)}>
            {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
    ),
}));
jest.mock('@/components/untitled/checkbox', () => ({
    Checkbox: ({ label, isSelected, onChange }) => <label><input type="checkbox" checked={isSelected} onChange={event => onChange(event.target.checked)} />{label}</label>,
}));
jest.mock('@/components/untitled/radio-buttons', () => {
    const { createContext, useContext } = jest.requireActual('react');
    const Group = createContext({});
    return {
        RadioGroup: ({ value, onChange, children, 'aria-label': label }) => <div role="radiogroup" aria-label={label}><Group.Provider value={{ value, onChange, label }}>{children}</Group.Provider></div>,
        RadioButton: ({ value, label }) => {
            const group = useContext(Group);
            return <label><input type="radio" name={group.label} checked={group.value === value} onChange={() => group.onChange(value)} />{label}</label>;
        },
    };
});
// The form's code fails to download, as after a deploy or when offline.
jest.mock('@/components/finder/FinderBooking', () => { throw new Error('Loading chunk 123 failed.'); });
jest.mock('@/hooks/useAuthSession', () => () => ({ session: { user: { email: 'teacher@kings.test' } }, userRole: 'teacher' }));
const mockAppData = { watchCalendarData: jest.fn(), setCalendarDateRange: jest.fn(), calendarDateRange: null };
jest.mock('@/contexts/AppDataContext', () => ({ useAppData: () => mockAppData }));

// Term 1 2027 from Wednesday 3 February; the week of 8 February is Week B.
const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }], weekOverrides: {},
    bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } };
const calendar = { id: 'cal', name: '2027', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }], closedDays: [] };
const entry = (day, periodLabel, kind, label) => ({ week: 'B', day, period: periodLabel, kind, ...(label && { label }) });
const timetable = (studentEmail, entries, changes = {}) => ({ studentEmail, schoolId: 'partner', validFrom: '2027-01-01', validTo: '2027-12-31', status: 'confirmed', entries, ...changes });
const students = [
    { email: 'ana@school.test', name: 'Ana', yearLevel: 12 },
    { email: 'ben@school.test', name: 'Ben', yearLevel: 12 },
    { email: 'cat@school.test', name: 'Cat', yearLevel: 11 },
];
const tutors = [{ email: 'una@kings.test', name: 'Una Tutor', roles: ['tutor'] }, { email: 'vic@kings.test', name: 'Vic Tutor', roles: ['tutor'] }];
let bookings;
// The route's answer, worked out by the real finder for whichever filters are asked for.
const finderResponse = params => {
    const week = params.get('week');
    const chosen = students.filter(student => !params.get('year') || String(student.yearLevel) === params.get('year'));
    const result = findFreeTime({
        school, calendar, weekStart: week, students: chosen, free: params.get('free'), tutors, bookings, now: new Date(),
        timetables: [timetable('ana@school.test', [entry('monday', 'Period 1', 'study', 'Study')]),
            timetable('ben@school.test', [entry('monday', 'Period 1', 'tutored', 'Enterprise Computing'), entry('monday', 'Period 2', 'class', 'Maths')]),
            timetable('cat@school.test', [entry('monday', 'Period 1', 'study')], { status: 'draft' })],
        availability: [{ id: 'a1', tutor: 'una@kings.test', start: new Date('2027-02-08T08:00:00+11:00'), end: new Date('2027-02-08T12:00:00+11:00'), workType: ['work'], locationType: 'onsite' },
            { id: 'a2', tutor: 'vic@kings.test', start: new Date('2027-02-08T08:00:00+11:00'), end: new Date('2027-02-08T12:00:00+11:00'), workType: ['work'], locationType: 'remote' }],
        eligibility: { 'ana@school.test': ['una@kings.test', 'vic@kings.test'], 'ben@school.test': ['una@kings.test'] },
    });
    return { school: { id: 'partner', name: 'Partner High' }, free: params.get('free'), classes: [{ id: '101', label: '12 Enterprise Computing', studentCount: 2 }],
        limit: { max: 60, matched: chosen.length, overCap: false }, ...result, week: finderWeek(school, calendar, week), tutors };
};
const respond = data => ({ ok: true, json: async () => data });
const finderFetch = url => (url === '/api/schools' ? respond({ schools: [school], calendars: [calendar] }) : respond(finderResponse(new URLSearchParams(url.split('?')[1]))));
const cell = name => screen.getByRole('button', { name: new RegExp(`^Monday 8 Feb, ${name}, `) });

const SUNDAY = new Date('2027-02-07T10:00:00+11:00');
beforeAll(() => jest.useFakeTimers({ now: SUNDAY, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] }));
afterAll(() => jest.useRealTimers());
beforeEach(() => {
    bookings = [];
    mockAppData.calendarDateRange = { start: new Date('2027-02-01T00:00:00+11:00'), end: new Date('2027-02-07T23:59:59+11:00') };
    global.fetch = jest.fn(async url => finderFetch(url));
});

test('if the event form cannot be loaded, staff are told plainly and can close the message', async () => {
    render(<FreeTimeFinder />);
    await screen.findByText(/Comparing/);
    fireEvent.click(cell('Period 1'));
    const detail = (await screen.findByRole('heading', { name: 'Monday 8 February, Period 1' })).closest('section');
    fireEvent.click(within(detail).getByRole('button', { name: 'Book this time' }));
    const message = await screen.findByRole('alert');
    expect(message).toHaveTextContent('The event form could not be loaded. Check your connection, then reload the page and try again.');
    expect(mockAppData.watchCalendarData).not.toHaveBeenCalled();
    fireEvent.click(within(message).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
