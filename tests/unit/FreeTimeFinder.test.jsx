import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
// The existing event form, as the calendar opens it; the test reads the draft it is given.
const mockEventForm = jest.fn(() => <div role="dialog" aria-label="Add New Event" />);
jest.mock('@/components/forms/EventForm.jsx', () => ({ __esModule: true, default: props => mockEventForm(props) }));
jest.mock('@/components/forms/StudentEventForm.jsx', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/forms/TutorAvailabilityForm.jsx', () => ({ __esModule: true, default: () => null }));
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
const mondayP1 = { start: new Date('2027-02-08T08:40:00+11:00'), end: new Date('2027-02-08T09:40:00+11:00') };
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
const finderCalls = () => global.fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/api/finder'))
    .map(url => Object.fromEntries(new URLSearchParams(url.split('?')[1])));
const cell = name => screen.getByRole('button', { name: new RegExp(`^Monday 8 Feb, ${name}, `) });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

// Sunday morning: the finder opens on the coming week.
const SUNDAY = new Date('2027-02-07T10:00:00+11:00');
beforeAll(() => jest.useFakeTimers({ now: SUNDAY, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] }));
afterAll(() => jest.useRealTimers());
beforeEach(() => {
    jest.clearAllMocks();
    jest.setSystemTime(SUNDAY);
    bookings = [];
    mockAppData.calendarDateRange = { start: new Date('2027-02-01T00:00:00+11:00'), end: new Date('2027-02-07T23:59:59+11:00') };
    global.fetch = jest.fn(async url => finderFetch(url));
});

const renderFinder = async () => {
    const view = render(<FreeTimeFinder />);
    await screen.findByText(/Comparing/);
    return view;
};
const openPeriodOne = async () => {
    fireEvent.click(cell('Period 1'));
    return (await screen.findByRole('heading', { name: 'Monday 8 February, Period 1' })).closest('section');
};

test('the filters ask for the school, the coming Sydney week at the weekend, the year level, the class and what counts as free', async () => {
    await renderFinder();
    expect(finderCalls()[0]).toEqual({ schoolId: 'partner', week: '2027-02-08', free: 'both' });
    expect(screen.getByText('8 – 12 Feb 2027')).toBeInTheDocument();
    expect(screen.getByText('Term 1, Week 2 · Week B')).toBeInTheDocument();
    expect(screen.getByText('One school at a time, as each has its own terms and bell times.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
    await waitFor(() => expect(finderCalls().at(-1)).toEqual({ schoolId: 'partner', week: '2027-02-08', free: 'both', year: '12' }));
    fireEvent.click(screen.getByLabelText('Study periods only'));
    await waitFor(() => expect(finderCalls().at(-1)).toMatchObject({ free: 'study' }));
    fireEvent.change(screen.getByLabelText('Class'), { target: { value: '101' } });
    await waitFor(() => expect(finderCalls().at(-1)).toMatchObject({ classId: '101' }));

    // The week before term started on Wednesday says so; a week in the holidays has nothing to compare.
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(screen.getByText('Term 1, Week 1 · Week A · in term Wed–Fri only')).toBeInTheDocument();
    await waitFor(() => expect(finderCalls().at(-1)).toMatchObject({ week: '2027-02-01' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(screen.getByText('Outside term (school holidays)')).toBeInTheDocument();
    expect(await screen.findByText('This week is outside term at Partner High. Choose a week in term.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    await waitFor(() => expect(finderCalls().at(-1)).toMatchObject({ week: '2027-02-08' }));
});

test('the grid always gives counts with their denominator, and the best times come first', async () => {
    await renderFinder();
    expect(cell('Period 1')).toHaveAccessibleName('Monday 8 Feb, Period 1, 08:40 to 09:40: 2 of 3 students free, 1 eligible tutor available');
    expect(within(cell('Period 1')).getByText('of 3 free', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tuesday 9 Feb, Period 1, .*: 0 of 3 students free$/ })).toBeInTheDocument();
    const best = within(screen.getByRole('list', { name: 'Best times' })).getAllByRole('button');
    expect(best.map(item => item.textContent)).toEqual(['Mon 8 Feb, Period 1 08:40–09:402 of 3 free · 1 tutor']);
    expect(screen.getByRole('rowheader', { name: 'Period 1' })).toBeInTheDocument();
});

test('the notice names students without a confirmed timetable and links to Timetables', async () => {
    await renderFinder();
    const notice = screen.getByRole('note');
    expect(notice).toHaveTextContent('1 of 3 students has no confirmed timetable for this week, so they never show as free:');
    expect(within(notice).getByText('Cat (still a draft)')).toBeInTheDocument();
    expect(within(notice).getByRole('link', { name: 'Open Timetables' })).toHaveAttribute('href', '/timetables');
});

test('selecting a period shows who is free, who is not and why, and the tutors, and moves focus there', async () => {
    await renderFinder();
    const detail = await openPeriodOne();
    expect(within(detail).getByRole('heading', { level: 3 })).toHaveFocus();
    expect(detail).toHaveTextContent('2 of 3 students free together');
    expect(detail).toHaveTextContent('AnaYear 12 · StudyBen');
    expect(detail).toHaveTextContent('BenYear 12 · Tutored: Enterprise Computing');
    expect(detail).toHaveTextContent('CatYear 11 · No confirmed timetable for this day');
    // Vic is free but not eligible for Ben, so is shown apart rather than hidden.
    expect(detail).toHaveTextContent('Available for the whole period (1)Una Tutoronsite');
    expect(detail).toHaveTextContent('Available, but not eligible (1)Vic Tutor');
    expect(detail).toHaveTextContent('Not eligible for Ben');
    expect(detail).toHaveTextContent('That day: 08:00–12:00 onsite');

    fireEvent.click(cell('Period 2'));
    const second = await screen.findByRole('heading', { name: 'Monday 8 February, Period 2' });
    expect(second.closest('section')).toHaveTextContent('BenYear 12 · In class (Maths)');
    expect(second.closest('section')).toHaveTextContent('AnaYear 12 · Period not filled in');
});

test('"Book this time" opens the existing event form with the period, the chosen students and tutor', async () => {
    await renderFinder();
    const detail = await openPeriodOne();
    // With Ben unticked, Vic becomes eligible for everyone being booked.
    expect(within(detail).queryByLabelText('Vic Tutor')).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByLabelText('Ben'));
    fireEvent.click(within(detail).getByLabelText('Vic Tutor'));
    fireEvent.click(within(detail).getByRole('button', { name: 'Book this time' }));

    await screen.findByRole('dialog', { name: 'Add New Event' });
    const props = mockEventForm.mock.calls.at(-1)[0];
    expect(props).toMatchObject({ mode: 'create', userEmail: 'teacher@kings.test', userRole: 'teacher' });
    expect(props.newEvent).toEqual(expect.objectContaining({
        entityType: 'shifts', ...mondayP1,
        title: 'Tutoring: Partner High', students: [{ value: 'ana@school.test', label: 'Ana' }],
        staff: [{ value: 'vic@kings.test', label: 'Vic Tutor', roles: ['tutor'], locationType: 'remote' }],
        workType: 'work', approvalStatus: 'approved', createdByStudent: false, classes: [], recurring: null, createdBy: 'teacher@kings.test',
    }));
    // The form's tutor list reads the calendar's data for the booked week while it is open.
    expect(mockAppData.watchCalendarData).toHaveBeenCalledWith({ start: new Date('2027-02-08T00:00:00+11:00'), end: new Date('2027-02-12T23:59:59.999+11:00') });

    const before = finderCalls().length;
    act(() => props.setShowModal(false));
    expect(screen.queryByRole('dialog', { name: 'Add New Event' })).not.toBeInTheDocument();
    expect(mockAppData.setCalendarDateRange).toHaveBeenCalledWith(mockAppData.calendarDateRange);
    await waitFor(() => expect(finderCalls().length).toBe(before + 1));
});

test('a calendar range that already covers the week is left alone', async () => {
    mockAppData.calendarDateRange = { start: new Date('2027-02-08T00:00:00+11:00'), end: new Date('2027-02-14T23:59:59+11:00') };
    await renderFinder();
    fireEvent.click(within(await openPeriodOne()).getByRole('button', { name: 'Book this time' }));
    await screen.findByRole('dialog', { name: 'Add New Event' });
    // Starts the listeners if they are not running, without changing the range.
    expect(mockAppData.watchCalendarData).toHaveBeenCalledWith();
    act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));
    expect(mockAppData.setCalendarDateRange).not.toHaveBeenCalled();
});

test('leaving the page with the form open puts the calendar range back', async () => {
    const view = await renderFinder();
    fireEvent.click(within(await openPeriodOne()).getByRole('button', { name: 'Book this time' }));
    await screen.findByRole('dialog', { name: 'Add New Event' });
    expect(mockAppData.setCalendarDateRange).not.toHaveBeenCalled();
    view.unmount();
    expect(mockAppData.setCalendarDateRange).toHaveBeenCalledWith(mockAppData.calendarDateRange);
});

test('after a booking empties the period, focus stays on the period rather than falling to the page', async () => {
    await renderFinder();
    const detail = await openPeriodOne();
    const book = within(detail).getByRole('button', { name: 'Book this time' });
    book.focus();
    fireEvent.click(book);
    await screen.findByRole('dialog', { name: 'Add New Event' });
    // The booking was saved: both students are now in a session then.
    bookings = [{ id: 'new', title: 'Tutoring', ...mondayP1, staff: [{ value: 'una@kings.test' }], students: [{ value: 'ana@school.test' }, { value: 'ben@school.test' }], workType: 'work', approvalStatus: 'approved' }];
    act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Monday 8 February, Period 1' }).closest('section')).toHaveTextContent('There is nobody free to book'));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Monday 8 February, Period 1' })).toHaveFocus());
    expect(cell('Period 1')).toHaveAccessibleName('Monday 8 Feb, Period 1, 08:40 to 09:40: 0 of 3 students free');
});

test('without a tutor chosen the form opens with no staff, and nobody free means nothing to book', async () => {
    await renderFinder();
    fireEvent.click(within(await openPeriodOne()).getByRole('button', { name: 'Book this time' }));
    await screen.findByRole('dialog', { name: 'Add New Event' });
    expect(mockEventForm.mock.calls.at(-1)[0].newEvent).toMatchObject({ staff: [], students: [{ value: 'ana@school.test', label: 'Ana' }, { value: 'ben@school.test', label: 'Ben' }] });
    act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));

    fireEvent.click(screen.getByRole('button', { name: /^Tuesday 9 Feb, Period 1, / }));
    const empty = (await screen.findByRole('heading', { name: 'Tuesday 9 February, Period 1' })).closest('section');
    expect(empty).toHaveTextContent('There is nobody free to book in this period.');
    expect(within(empty).queryByRole('button', { name: 'Book this time' })).not.toBeInTheDocument();
});

test('periods already under way or over say so, are not ranked and cannot be booked', async () => {
    jest.setSystemTime(new Date('2027-02-08T09:00:00+11:00'));
    await renderFinder();
    expect(cell('Period 1')).toHaveAccessibleName('Monday 8 Feb, Period 1, 08:40 to 09:40: 2 of 3 students free, 1 eligible tutor available, already under way');
    expect(within(cell('Period 1')).getByText('In progress')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Best times' })).not.toBeInTheDocument();
    expect(screen.getByText('None of these students is free in any period still to come this week.')).toBeInTheDocument();
    const detail = await openPeriodOne();
    expect(detail).toHaveTextContent('This period is already under way, so it cannot be booked from here.');
    expect(within(detail).queryByRole('button', { name: 'Book this time' })).not.toBeInTheDocument();
    // Once over, the cell says Past.
    jest.setSystemTime(new Date('2027-02-08T09:40:00+11:00'));
    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
    await waitFor(() => expect(within(cell('Period 1')).getByText('Past')).toBeInTheDocument());
});

test('an answer for earlier filters is never shown under new ones', async () => {
    await renderFinder();
    const pending = deferred();
    global.fetch.mockImplementation(async url => (url.includes('year=12') ? pending.promise : finderFetch(url)));
    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
    // While Year 12 is loading, the all-years grid is not shown under the Year 12 filter.
    await waitFor(() => expect(screen.queryByText(/Comparing/)).not.toBeInTheDocument());
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    expect(screen.getByText('Finding free times…')).toBeInTheDocument();
    pending.resolve(finderFetch(global.fetch.mock.calls.at(-1)[0]));
    expect(await screen.findByText(/Comparing/)).toHaveTextContent('Comparing 2 students');
});

test('an older answer that arrives late, even to the same filters, never replaces a newer one', async () => {
    await renderFinder();
    const first = deferred();
    const second = deferred();
    const queue = [first, second];
    global.fetch.mockImplementation(async url => (url.startsWith('/api/finder') ? queue.shift().promise : finderFetch(url)));
    // All years, then Year 12, then All years again: the first and last ask the same question.
    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: 'all' } });
    const fresh = finderResponse(new URLSearchParams('schoolId=partner&week=2027-02-08&free=both'));
    second.resolve(respond(fresh));
    expect(await screen.findByText(/Comparing/)).toHaveTextContent('Comparing 3 students');
    // The abandoned Year 12 request answers last; it is dropped.
    first.resolve(respond({ ...fresh, students: fresh.students.slice(0, 1), school: { id: 'partner', name: 'Stale High' } }));
    await act(async () => { await first.promise; });
    expect(screen.getByText(/Comparing/)).toHaveTextContent('Comparing 3 students at Partner High');
});

test('a failed load says so and can be retried', async () => {
    global.fetch.mockImplementation(async url => (url === '/api/schools'
        ? respond({ schools: [school], calendars: [calendar] })
        : { ok: false, json: async () => ({ message: 'Unable to find free times. Please retry.' }) }));
    render(<FreeTimeFinder />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to find free times. Please retry.');
    global.fetch.mockImplementation(async url => finderFetch(url));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Comparing/)).toBeInTheDocument();
});
