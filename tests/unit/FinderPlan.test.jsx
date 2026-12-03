import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { findFreeTime, finderWeek } from '@/lib/schools/freeTimeFinder';
import { buildPlan, planFacts, studentsBookedThisWeek } from '@/lib/schools/finderPlan';
import FreeTimeFinder from '@/components/finder/FreeTimeFinder';
import useStudyFocus from '@/components/finder/useStudyFocus';

// As in FreeTimeFinder.test.jsx: plain controls, the real finder and plan behind a fake route.
jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
// A pending (loading) button stays focusable but ignores presses, as react-aria's isPending does.
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, isDisabled, isLoading, href, 'aria-label': label }) => (href
        ? <a href={href}>{children}</a>
        : <button type="button" aria-label={label} disabled={isDisabled} aria-busy={isLoading || undefined} onClick={isLoading ? undefined : onPress}>{children}</button>),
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
const mockEventForm = jest.fn(() => <div role="dialog" aria-label="Add New Event" />);
jest.mock('@/components/forms/EventForm.jsx', () => ({ __esModule: true, default: props => mockEventForm(props) }));
jest.mock('@/components/forms/StudentEventForm.jsx', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/forms/TutorAvailabilityForm.jsx', () => ({ __esModule: true, default: () => null }));
jest.mock('@/hooks/useAuthSession', () => () => ({ session: { user: { email: 'teacher@kings.test' } }, userRole: 'teacher' }));
const mockAppData = { watchCalendarData: jest.fn(), setCalendarDateRange: jest.fn(), calendarDateRange: null };
jest.mock('@/contexts/AppDataContext', () => ({ useAppData: () => mockAppData }));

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
// The route's answer for the filters asked, worked out by the real finder and plan.
const finderResponse = params => {
    const week = params.get('week');
    const chosen = students.filter(student => !params.get('year') || String(student.yearLevel) === params.get('year'));
    const result = findFreeTime({
        school, calendar, weekStart: week, students: chosen, free: params.get('free'), tutors, bookings, now: new Date(),
        timetables: [timetable('ana@school.test', [entry('monday', 'Period 1', 'study', 'Study'), entry('tuesday', 'Period 1', 'study')]),
            timetable('ben@school.test', [entry('monday', 'Period 1', 'tutored', 'Enterprise Computing'), entry('tuesday', 'Period 1', 'study')]),
            timetable('cat@school.test', [entry('monday', 'Period 1', 'study')], { status: 'draft' })],
        availability: [{ id: 'a1', tutor: 'una@kings.test', start: new Date('2027-02-08T08:00:00+11:00'), end: new Date('2027-02-09T12:00:00+11:00'), workType: ['work'], locationType: 'onsite' },
            { id: 'a2', tutor: 'vic@kings.test', start: new Date('2027-02-08T08:00:00+11:00'), end: new Date('2027-02-08T12:00:00+11:00'), workType: ['work'], locationType: 'remote' }],
        eligibility: { 'ana@school.test': ['una@kings.test', 'vic@kings.test'], 'ben@school.test': ['una@kings.test'] },
    });
    const body = { school: { id: 'partner', name: 'Partner High' }, free: params.get('free'), classes: [{ id: '101', label: '12 Enterprise Computing', studentCount: 2 }],
        limit: { max: 60, matched: chosen.length, overCap: false }, ...result, week: finderWeek(school, calendar, week), tutors };
    const plan = buildPlan(body, { booked: studentsBookedThisWeek(body.week, bookings), minGroup: Number(params.get('minGroup') || 1) });
    const facts = planFacts(body, plan, { schoolName: 'Partner High', oneClass: params.has('classId'), free: params.get('free') });
    // The server's key of the facts; here any text that changes with them will do.
    return { ...body, plan, facts, factsKey: `key:${JSON.stringify(facts).length}:${bookings.length}` };
};
const respond = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const answer = { headline: 'One session fits both students with timetables.', paragraphs: ['Tutor 1 can take Monday Period 1.'], points: ['Confirm the draft timetable.'] };
let summaryReply;
// Kings Track is not set up unless a test says otherwise, so the page shows nothing for it.
let focusReply;
const finderFetch = (url, init) => {
    if (url === '/api/schools') return respond({ schools: [school], calendars: [calendar] });
    if (url === '/api/finder/summary') return summaryReply(init);
    if (url === '/api/finder/study-focus') return focusReply(init);
    return respond(finderResponse(new URLSearchParams(url.split('?')[1])));
};
const finderCalls = () => global.fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/api/finder?'))
    .map(url => Object.fromEntries(new URLSearchParams(url.split('?')[1])));
const summaryCalls = () => global.fetch.mock.calls.filter(([url]) => url === '/api/finder/summary');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const planSection = () => screen.getByRole('heading', { name: 'Suggested plan' }).closest('section');

const SUNDAY = new Date('2027-02-07T10:00:00+11:00');
beforeAll(() => jest.useFakeTimers({ now: SUNDAY, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] }));
afterAll(() => jest.useRealTimers());
beforeEach(() => {
    jest.clearAllMocks();
    jest.setSystemTime(SUNDAY);
    bookings = [];
    summaryReply = () => respond({ summary: answer, model: 'claude-opus-5-5' });
    focusReply = () => respond({ configured: false });
    mockAppData.calendarDateRange = { start: new Date('2027-02-01T00:00:00+11:00'), end: new Date('2027-02-07T23:59:59+11:00') };
    global.fetch = jest.fn(async (url, init) => finderFetch(url, init));
});
const renderFinder = async () => {
    const view = render(<FreeTimeFinder />);
    await screen.findByRole('heading', { name: 'Suggested plan' });
    return view;
};

test('the plan shows the figures at a glance, each suggestion, and who is not placed and why, without asking for a summary', async () => {
    await renderFinder();
    const plan = planSection();
    expect(within(plan).getByText('Students compared').nextSibling).toHaveTextContent('3 (1 without a confirmed timetable)');
    expect(within(plan).getByText('Sessions suggested').nextSibling).toHaveTextContent('1');
    expect(within(plan).getByText('Students placed').nextSibling).toHaveTextContent('2 of 3');
    expect(within(plan).getByText('Best time').nextSibling).toHaveTextContent('Monday, Period 1: 2 of 3 free, 1 tutor for everyone');
    const items = within(within(plan).getByRole('list', { name: 'Suggested sessions' })).getAllByRole('listitem');
    expect(items.map(item => item.textContent)).toEqual(['Mon 8 Feb, Period 1 08:40–09:40Tutor: Una Tutor2 students: Ana, BenReview and book']);
    expect(within(items[0]).getByRole('button', { name: 'Review and book Mon 8 Feb, Period 1 with Una Tutor' })).toBeInTheDocument();
    expect(plan).toHaveTextContent('Not placedNo confirmed timetable for this week (1)Cat');
    expect(within(plan).getByRole('radiogroup', { name: 'Smallest group' })).toBeInTheDocument();
    // A summary is only ever written on request.
    expect(summaryCalls()).toEqual([]);
});

test('"Review and book" opens the existing form with the suggestion; once saved, those students are not suggested again', async () => {
    await renderFinder();
    fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
    await screen.findByRole('dialog', { name: 'Add New Event' });
    const props = mockEventForm.mock.calls.at(-1)[0];
    expect(props.newEvent).toEqual(expect.objectContaining({
        entityType: 'shifts', ...mondayP1, title: 'Tutoring: Partner High',
        students: [{ value: 'ana@school.test', label: 'Ana' }, { value: 'ben@school.test', label: 'Ben' }],
        staff: [{ value: 'una@kings.test', label: 'Una Tutor', roles: ['tutor'], locationType: 'onsite' }],
        workType: 'work', approvalStatus: 'approved',
    }));
    // Saved through the form: both are booked then. They are still free on Tuesday, but not suggested.
    bookings = [{ id: 'new', title: 'Tutoring', ...mondayP1, staff: [{ value: 'una@kings.test' }], students: [{ value: 'ana@school.test' }, { value: 'ben@school.test' }], workType: 'work', approvalStatus: 'approved' }];
    act(() => props.setShowModal(false));
    await waitFor(() => expect(planSection()).toHaveTextContent('Already have a tutoring session this week (2)Ana, Ben'));
    expect(within(planSection()).queryByRole('list', { name: 'Suggested sessions' })).not.toBeInTheDocument();
    // The suggestion's button went with it, so focus stays on the plan.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Suggested plan' })).toHaveFocus());
});

test('a pending request in a suggested period is shown as a warning', async () => {
    const pending = { start: '2027-02-07T22:00:00.000Z', end: '2027-02-07T22:30:00.000Z' };
    const original = finderResponse;
    global.fetch.mockImplementation(async (url, init) => {
        if (!url.startsWith('/api/finder?')) return finderFetch(url, init);
        const data = original(new URLSearchParams(url.split('?')[1]));
        const plan = { ...data.plan, proposals: data.plan.proposals.map(item => ({ ...item, warnings: [{ type: 'pendingRequest', student: item.students[0], ...pending }] })) };
        return respond({ ...data, plan });
    });
    await renderFinder();
    expect(planSection()).toHaveTextContent('Ana has a pending request 09:00–09:30. Booking this time declines it.');
});

test('the smallest group asks again, keeping the week on screen while the plan updates', async () => {
    await renderFinder();
    const pending = deferred();
    global.fetch.mockImplementation(async (url, init) => (url.includes('minGroup=3') ? pending.promise : finderFetch(url, init)));
    fireEvent.click(within(planSection()).getByLabelText('3 students'));
    await waitFor(() => expect(finderCalls().at(-1)).toEqual({ schoolId: 'partner', week: '2027-02-08', free: 'both', minGroup: '3' }));
    expect(screen.getByRole('grid')).toBeInTheDocument();
    expect(planSection()).toHaveTextContent('Updating the suggestions…');
    expect(within(planSection()).getByLabelText('3 students')).toBeChecked();
    pending.resolve(finderFetch(global.fetch.mock.calls.at(-1)[0]));
    await waitFor(() => expect(planSection()).toHaveTextContent('No period fits a group of 3 or more with an eligible tutor. Try a smaller group.'));
    expect(planSection()).toHaveTextContent('Only fit a group smaller than the smallest group chosen (2)Ana, Ben');
});

const summaryButton = () => within(planSection()).getByRole('button', { name: /^(Write a summary|Write again)$/ });
const summaryStatus = () => summaryButton().closest('div').nextSibling;

test('"Write a summary" sends the filters and the figures\' key, keeps focus while it writes, announces the answer and shows it in a labelled panel', async () => {
    await renderFinder();
    const live = summaryStatus();
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveAttribute('role', 'status');
    const pending = deferred();
    summaryReply = () => pending.promise;
    summaryButton().focus();
    fireEvent.click(summaryButton());
    expect(live).toHaveTextContent('Writing a summary…');
    // Pending, not disabled, so keyboard focus is not dropped to the page; a second press does nothing.
    expect(summaryButton()).not.toBeDisabled();
    expect(summaryButton()).toHaveAttribute('aria-busy', 'true');
    expect(summaryButton()).toHaveFocus();
    fireEvent.click(summaryButton());
    expect(summaryCalls()).toHaveLength(1);
    const [, init] = summaryCalls()[0];
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const sent = JSON.parse(init.body);
    expect(sent).toEqual({ schoolId: 'partner', week: '2027-02-08', free: 'both', minGroup: '1', factsKey: expect.stringMatching(/^key:/) });
    pending.resolve(respond({ summary: answer, model: 'claude-opus-5-5' }));
    const panel = (await screen.findByRole('heading', { name: answer.headline })).closest('section');
    expect(live).toHaveTextContent('Summary written.');
    expect(summaryButton()).toHaveFocus();
    expect(panel).toHaveTextContent('Tutor 1 can take Monday Period 1.');
    expect(panel).toHaveTextContent('Confirm the draft timetable.');
    expect(panel).toHaveTextContent("Written by Claude from these figures. Only counts, days, periods, times and the school's name are sent, never a student's, tutor's or class's name. Check the figures before acting.");
    expect(within(planSection()).getByRole('button', { name: 'Write again' })).toBeInTheDocument();
});

test('when the server\'s figures differ from the page\'s, the page reads again and says to ask once more', async () => {
    await renderFinder();
    summaryReply = () => respond({ code: 'stale', message: 'The figures have changed since the page loaded.' }, 409);
    const before = finderCalls().length;
    fireEvent.click(summaryButton());
    await waitFor(() => expect(finderCalls().length).toBe(before + 1));
    await waitFor(() => expect(summaryStatus()).toHaveTextContent('The figures have changed, so the page has been refreshed. Press Write a summary again.'));
    expect(screen.queryByText(/Written by Claude/)).not.toBeInTheDocument();
    // Asking again sends the refreshed key.
    summaryReply = () => respond({ summary: answer, model: 'claude-opus-5-5' });
    fireEvent.click(summaryButton());
    expect(await screen.findByRole('heading', { name: answer.headline })).toBeInTheDocument();
    expect(summaryCalls()).toHaveLength(2);
});

test('"Review and book" waits while the finder reads again, and refuses a period that has started by now', async () => {
    await renderFinder();
    const review = () => within(planSection()).getByRole('button', { name: /^Review and book/ });
    // While the finder reads again, the suggestion is pending: pressing it does nothing.
    const pending = deferred();
    global.fetch.mockImplementation(async (url, init) => (url.includes('minGroup') || url === '/api/finder/summary' || url === '/api/finder/study-focus' || url === '/api/schools' ? finderFetch(url, init) : pending.promise));
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await waitFor(() => expect(review()).toHaveAttribute('aria-busy', 'true'));
    fireEvent.click(review());
    expect(screen.queryByRole('dialog', { name: 'Add New Event' })).not.toBeInTheDocument();
    pending.resolve(finderFetch(global.fetch.mock.calls.at(-1)[0]));
    await waitFor(() => expect(review()).not.toHaveAttribute('aria-busy'));
    global.fetch.mockImplementation(async (url, init) => finderFetch(url, init));

    // The page has been open since Sunday; it is now Monday 08:45, so Period 1 is under way.
    jest.setSystemTime(new Date('2027-02-08T08:45:00+11:00'));
    const before = finderCalls().length;
    fireEvent.click(review());
    expect(screen.queryByRole('dialog', { name: 'Add New Event' })).not.toBeInTheDocument();
    expect(planSection()).toHaveTextContent('Mon 8 Feb, Period 1 has already started, so it can no longer be booked. The suggestions have been updated.');
    await waitFor(() => expect(finderCalls().length).toBe(before + 1));
    // Read again at 08:45, Period 1 is no longer suggested.
    await waitFor(() => expect(within(planSection()).queryByRole('button', { name: /Mon 8 Feb, Period 1/ })).not.toBeInTheDocument());
});

test('"At a glance" names the chosen class from the page\'s own filter, and never says no tutor when one suits some students', async () => {
    global.fetch.mockImplementation(async (url, init) => {
        if (!url.startsWith('/api/finder?')) return finderFetch(url, init);
        const data = finderResponse(new URLSearchParams(url.split('?')[1]));
        return respond({ ...data, facts: { ...data.facts, bestTimes: [{ ...data.facts.bestTimes[0], tutorsForEveryone: 0, tutorsForSome: 2 }] } });
    });
    await renderFinder();
    expect(within(planSection()).getByText('Best time').nextSibling).toHaveTextContent('Monday, Period 1: 2 of 3 free, 2 tutors for some of them');
    expect(within(planSection()).queryByText('Class')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Class'), { target: { value: '101' } });
    await waitFor(() => expect(within(planSection()).getByText('Class').nextSibling).toHaveTextContent('12 Enterprise Computing'));
});

test('when summaries are not set up, it says so plainly', async () => {
    summaryReply = () => respond({ code: 'notConfigured', message: 'Written summaries are not set up yet. The figures on the page are complete without one.' }, 503);
    await renderFinder();
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    expect(await within(planSection()).findByText('Written summaries are not set up yet. The figures on the page are complete without one.')).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByText(/Written by Claude/)).not.toBeInTheDocument();
});

test('a failed summary shows its message and can be tried again', async () => {
    summaryReply = () => respond({ code: 'rateLimited', message: 'You have asked for 30 summaries in the last hour.' }, 429);
    await renderFinder();
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    expect(await within(planSection()).findByText('You have asked for 30 summaries in the last hour.')).toBeInTheDocument();
    summaryReply = () => respond({ summary: answer, model: 'claude-opus-5-5' });
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    expect(await screen.findByRole('heading', { name: answer.headline })).toBeInTheDocument();
});

test('a summary still on its way when the filters change is cancelled and never shown', async () => {
    await renderFinder();
    const pending = deferred();
    summaryReply = () => pending.promise;
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    const { signal } = summaryCalls()[0][1];
    fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
    await waitFor(() => expect(screen.getByText(/Comparing/)).toHaveTextContent('Comparing 2 students'));
    expect(signal.aborted).toBe(true);
    // The old answer arrives late anyway; it is dropped.
    pending.resolve(respond({ summary: answer, model: 'claude-opus-5-5' }));
    await act(async () => { await pending.promise; });
    expect(screen.queryByRole('heading', { name: answer.headline })).not.toBeInTheDocument();
    expect(within(planSection()).getByRole('button', { name: 'Write a summary' })).toBeEnabled();
});

test('a newer summary request wins over an older one', async () => {
    await renderFinder();
    const first = deferred();
    const second = deferred();
    const queue = [first, second];
    summaryReply = () => queue.shift().promise;
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    // A new smallest group clears the first; staff ask again under it.
    fireEvent.click(within(planSection()).getByLabelText('2 students'));
    expect(planSection()).toHaveTextContent('Updating the suggestions…');
    await waitFor(() => expect(within(planSection()).getByRole('button', { name: 'Write a summary' })).toBeEnabled());
    expect(JSON.parse(summaryCalls()[0][1].body).minGroup).toBe('1');
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    second.resolve(respond({ summary: { ...answer, headline: 'The newer summary.' }, model: 'claude-opus-5-5' }));
    expect(await screen.findByRole('heading', { name: 'The newer summary.' })).toBeInTheDocument();
    first.resolve(respond({ summary: answer, model: 'claude-opus-5-5' }));
    await act(async () => { await first.promise; });
    expect(screen.queryByRole('heading', { name: answer.headline })).not.toBeInTheDocument();
});

test('a summary is cleared when the finder\'s data changes, such as after the form closes', async () => {
    await renderFinder();
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    expect(await screen.findByRole('heading', { name: answer.headline })).toBeInTheDocument();
    fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
    await screen.findByRole('dialog', { name: 'Add New Event' });
    const before = finderCalls().length;
    act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));
    await waitFor(() => expect(finderCalls().length).toBe(before + 1));
    await waitFor(() => expect(screen.queryByRole('heading', { name: answer.headline })).not.toBeInTheDocument());
    expect(within(planSection()).getByRole('button', { name: 'Write a summary' })).toBeInTheDocument();
});

test('leaving the page cancels a summary in flight', async () => {
    const view = await renderFinder();
    summaryReply = () => new Promise(() => {});
    fireEvent.click(within(planSection()).getByRole('button', { name: 'Write a summary' }));
    const { signal } = summaryCalls()[0][1];
    view.unmount();
    expect(signal.aborted).toBe(true);
});

describe('study focus from Kings Track', () => {
    const question = { exam: '12ENC_Cycle6', question: 'Spreadsheets', part: 'A', mark: 1, marksAvailable: 4, outcomes: ['EC-12-04'], link: 'https://gradeo.example.test/q/1' };
    const topic = (name, scorePct, changes = {}) => ({ topic: name, syllabus: 'Enterprise Computing', scorePct, predictedBand: 2, confidence: 'medium',
        examCount: 2, partCount: 5, marksAvailable: 18, questions: [], ...changes });
    const focusAnswer = {
        configured: true, generatedAt: '2026-12-04T01:02:03.000Z', unmatched: [],
        students: {
            'ana@school.test': { lastResultAt: '2026-11-20T03:00:00.000Z', topics: [topic('Data Science', 41.7, { predictedBand: 1, confidence: 'low', questions: [question] }), topic('Networks', 55)] },
            'ben@school.test': { lastResultAt: null, topics: [topic('Data Science', 50)] },
        },
    };
    const focusCalls = () => global.fetch.mock.calls.filter(([url]) => url === '/api/finder/study-focus');
    const suggestion = () => within(within(planSection()).getByRole('list', { name: 'Suggested sessions' })).getAllByRole('listitem')[0];
    const FOCUS_LINE = 'Suggested focus: Data Science (2 of 2), Networks (1 of 2)';

    test('when Kings Track is not set up, nothing is shown and it is not asked again on this visit', async () => {
        await renderFinder();
        await waitFor(() => expect(focusCalls()).toHaveLength(1));
        expect(planSection()).not.toHaveTextContent(/focus|Kings Track/i);
        fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
        await waitFor(() => expect(screen.getByText(/Comparing/)).toHaveTextContent('Comparing 2 students'));
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
        await screen.findByRole('dialog', { name: 'Add New Event' });
        expect(mockEventForm.mock.calls.at(-1)[0].newEvent.description).toBe('');
        expect(focusCalls()).toHaveLength(1);
    });

    test('each suggestion shows what its students should study, and their results behind a disclosure', async () => {
        focusReply = () => respond(focusAnswer);
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        // Asked with the finder's filters only: the server works out the students.
        expect(JSON.parse(focusCalls()[0][1].body)).toEqual({ schoolId: 'partner', week: '2027-02-08', free: 'both', minGroup: '1' });
        expect(focusCalls()[0][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const summary = within(suggestion()).getByText('Show results by student').closest('summary');
        const details = summary.closest('details');
        expect(details).not.toHaveAttribute('open');
        expect(summary).toHaveTextContent('Show results by student, Mon 8 Feb, Period 1 with Una Tutor');
        const [anaItem, benItem] = [...details.querySelector('ul').children];
        expect(anaItem).toHaveTextContent('AnaLatest result 20 Nov 2026Data Science · Enterprise Computing · 42% · predicted Band 1 · limited evidence12ENC_Cycle6: Spreadsheets (part A) (opens in a new tab) · 1 of 4 marksNetworks · Enterprise Computing · 55% · predicted Band 2');
        expect(benItem).toHaveTextContent('BenData Science · Enterprise Computing · 50% · predicted Band 2');
        const link = within(anaItem).getByRole('link', { name: '12ENC_Cycle6: Spreadsheets (part A) (opens in a new tab)' });
        expect(link).toHaveAttribute('href', 'https://gradeo.example.test/q/1');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(planSection()).toHaveTextContent('From Kings Track (Gradeo results). Shown to teachers and admins only.');
    });

    test('students with no results, or not in Kings Track, are listed plainly', async () => {
        focusReply = () => respond({ ...focusAnswer, students: { 'ana@school.test': { lastResultAt: null, topics: [] } }, unmatched: ['ben@school.test'] });
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent('Suggested focus: no Kings Track results for these students yet'));
        expect(suggestion()).toHaveTextContent('AnaNo results yet');
        expect(suggestion()).toHaveTextContent('BenNot found in Kings Track');
    });

    const CHOICE = 'Add the suggested focus to the booking (the tutor and students will see it)';
    const choice = () => within(suggestion()).queryByRole('checkbox', { name: CHOICE });
    const book = async () => {
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
        await screen.findByRole('dialog', { name: 'Add New Event' });
        return mockEventForm.mock.calls.at(-1)[0];
    };

    test('nothing goes into the booking unless staff tick for it', async () => {
        focusReply = () => respond(focusAnswer);
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        expect(choice()).not.toBeChecked();
        expect((await book()).newEvent.description).toBe('');
    });

    test('ticked, "Review and book" fills the description with the shared topics only, editable in the usual form', async () => {
        focusReply = () => respond(focusAnswer);
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        fireEvent.click(choice());
        expect(choice()).toBeChecked();
        const props = await book();
        // Networks is only Ana's, so naming it would say she is weak at it.
        expect(props.newEvent).toEqual(expect.objectContaining({ title: 'Tutoring: Partner High', description: 'Suggested focus: Data Science.', ...mondayP1 }));
        expect(props.newEvent.description).not.toMatch(/\d|%|Ana|Ben|https|Spreadsheets|Networks/);
        // The form's own state: staff can change it before saving.
        act(() => props.setNewEvent(previous => ({ ...previous, description: 'Revise networks' })));
        expect(mockEventForm.mock.calls.at(-1)[0].newEvent.description).toBe('Revise networks');
    });

    test('with one student with results, ticking adds that student\'s topics', async () => {
        focusReply = () => respond({ ...focusAnswer, students: { ...focusAnswer.students, 'ben@school.test': { lastResultAt: null, topics: [] } } });
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent('Suggested focus: Data Science (1 of 1), Networks (1 of 1)'));
        fireEvent.click(choice());
        expect((await book()).newEvent.description).toBe('Suggested focus: Data Science; Networks.');
    });

    test('with no topic two students share, the tick is not offered', async () => {
        focusReply = () => respond({ ...focusAnswer, students: { ...focusAnswer.students, 'ben@school.test': { lastResultAt: null, topics: [topic('Ethics', 20)] } } });
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent('Suggested focus: Ethics (1 of 2), Data Science (1 of 2), Networks (1 of 2)'));
        expect(choice()).not.toBeInTheDocument();
        expect((await book()).newEvent.description).toBe('');
    });

    test('the tick is cleared when the filters or the plan change', async () => {
        focusReply = () => respond(focusAnswer);
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        fireEvent.click(choice());
        // Year 12 gives the same suggestion (same id), but under new filters.
        fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
        await waitFor(() => expect(screen.getByText(/Comparing/)).toHaveTextContent('Comparing 2 students'));
        await waitFor(() => expect(choice()).toBeInTheDocument());
        expect(choice()).not.toBeChecked();
        // And after the finder reads again (the form closing).
        fireEvent.click(choice());
        const props = await book();
        expect(props.newEvent.description).toBe('Suggested focus: Data Science.');
        act(() => props.setShowModal(false));
        await waitFor(() => expect(mockEventForm).toHaveBeenCalled());
        await waitFor(() => expect(focusCalls()).toHaveLength(3));
        await waitFor(() => expect(choice()).toBeInTheDocument());
        expect(choice()).not.toBeChecked();
    });

    test('a student Kings Track was not asked about is left out, not called "not found"', async () => {
        focusReply = () => respond({ ...focusAnswer, students: { 'ana@school.test': focusAnswer.students['ana@school.test'] }, unmatched: [] });
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent('Suggested focus: Data Science (1 of 1), Networks (1 of 1)'));
        expect(suggestion()).not.toHaveTextContent('Not found in Kings Track');
        expect([...within(suggestion()).getByText('Show results by student').closest('details').querySelector('ul').children]).toHaveLength(1);
    });

    test('a rate-limited answer shows the route\'s own message', async () => {
        focusReply = () => respond({ code: 'rateLimited', message: 'Study focus has been asked for too often in the last hour.' }, 429);
        await renderFinder();
        expect(await within(planSection()).findByText('Study focus has been asked for too often in the last hour.')).toHaveAttribute('role', 'status');
        expect(within(planSection()).queryByText('Study focus is unavailable right now.')).not.toBeInTheDocument();
    });

    test('an answer is never shown, even for one paint, beside newer data', async () => {
        focusReply = () => respond(focusAnswer);
        const seen = [];
        const Probe = ({ resetKey }) => {
            const focus = useStudyFocus({ filters: { schoolId: 'partner' }, resetKey, enabled: true });
            seen.push([resetKey, focus.state]);
            return null;
        };
        const view = render(<Probe resetKey="first" />);
        await waitFor(() => expect(seen.at(-1)).toEqual(['first', 'done']));
        focusReply = () => new Promise(() => {});
        view.rerender(<Probe resetKey="second" />);
        await waitFor(() => expect(seen.at(-1)).toEqual(['second', 'loading']));
        expect(seen.filter(([key, state]) => key === 'second' && state === 'done')).toEqual([]);
    });

    test('while it loads the plan works as before, with a quiet line', async () => {
        const pending = deferred();
        focusReply = () => pending.promise;
        await renderFinder();
        expect(await within(planSection()).findByText('Loading study focus…')).toHaveAttribute('role', 'status');
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
        await screen.findByRole('dialog', { name: 'Add New Event' });
        expect(mockEventForm.mock.calls.at(-1)[0].newEvent.description).toBe('');
    });

    test('a failure is one line with a retry, and booking still works', async () => {
        focusReply = () => respond({ code: 'unavailable', message: 'Study focus is unavailable right now.' }, 502);
        await renderFinder();
        expect(await within(planSection()).findByText('Study focus is unavailable right now.')).toHaveAttribute('aria-live', 'polite');
        expect(suggestion()).not.toHaveTextContent('Suggested focus');
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
        await screen.findByRole('dialog', { name: 'Add New Event' });
        expect(mockEventForm.mock.calls.at(-1)[0].newEvent.description).toBe('');
        // The finder reads again after the form closes, and so does the study focus: still failing.
        act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));
        await waitFor(() => expect(focusCalls()).toHaveLength(2));
        expect(await within(planSection()).findByText('Study focus is unavailable right now.')).toBeInTheDocument();

        focusReply = () => respond(focusAnswer);
        // Its accessible name starts with what it shows.
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Try again/ }));
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        expect(within(planSection()).queryByText('Study focus is unavailable right now.')).not.toBeInTheDocument();
    });

    test('a network failure reads the same', async () => {
        focusReply = () => Promise.reject(new TypeError('Failed to fetch'));
        await renderFinder();
        expect(await within(planSection()).findByText('Study focus is unavailable right now.')).toBeInTheDocument();
    });

    test('an answer still on its way when the filters change is cancelled and never shown', async () => {
        const pending = deferred();
        focusReply = () => pending.promise;
        await renderFinder();
        await waitFor(() => expect(focusCalls()).toHaveLength(1));
        const { signal } = focusCalls()[0][1];
        focusReply = () => respond({ ...focusAnswer, students: { 'ana@school.test': { lastResultAt: null, topics: [topic('Ethics', 20)] } } });
        fireEvent.change(screen.getByLabelText('Year level'), { target: { value: '12' } });
        await waitFor(() => expect(suggestion()).toHaveTextContent('Suggested focus: Ethics (1 of 1)'));
        expect(signal.aborted).toBe(true);
        expect(JSON.parse(focusCalls()[1][1].body)).toMatchObject({ year: '12' });
        // The old answer arrives late anyway; it is dropped.
        pending.resolve(respond(focusAnswer));
        await act(async () => { await pending.promise; });
        expect(suggestion()).toHaveTextContent('Suggested focus: Ethics (1 of 1)');
        expect(suggestion()).not.toHaveTextContent('Networks');
    });

    test('it is cleared when the plan or the finder\'s data changes, and asked for again', async () => {
        focusReply = () => respond(focusAnswer);
        await renderFinder();
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        const pending = deferred();
        global.fetch.mockImplementation(async (url, init) => (url.includes('minGroup=2') ? pending.promise : finderFetch(url, init)));
        fireEvent.click(within(planSection()).getByLabelText('2 students'));
        expect(planSection()).toHaveTextContent('Updating the suggestions…');
        expect(planSection()).not.toHaveTextContent('Suggested focus');
        pending.resolve(finderFetch(global.fetch.mock.calls.filter(([url]) => url.includes('minGroup=2')).at(-1)[0]));
        await waitFor(() => expect(suggestion()).toHaveTextContent(FOCUS_LINE));
        global.fetch.mockImplementation(async (url, init) => finderFetch(url, init));
        expect(JSON.parse(focusCalls().at(-1)[1].body)).toMatchObject({ minGroup: '2' });
        // After the form closes the finder reads again, and the focus is asked for the new data.
        const before = focusCalls().length;
        fireEvent.click(within(planSection()).getByRole('button', { name: /^Review and book/ }));
        await screen.findByRole('dialog', { name: 'Add New Event' });
        act(() => mockEventForm.mock.calls.at(-1)[0].setShowModal(false));
        await waitFor(() => expect(focusCalls().length).toBe(before + 1));
    });

    test('nothing is asked when no session is suggested', async () => {
        await renderFinder();
        global.fetch.mockClear();
        fireEvent.click(within(planSection()).getByLabelText('3 students'));
        await waitFor(() => expect(planSection()).toHaveTextContent('No period fits a group of 3 or more'));
        expect(focusCalls()).toHaveLength(0);
    });

    test('leaving the page cancels a request in flight', async () => {
        focusReply = () => new Promise(() => {});
        const view = await renderFinder();
        await waitFor(() => expect(focusCalls()).toHaveLength(1));
        const { signal } = focusCalls()[0][1];
        view.unmount();
        expect(signal.aborted).toBe(true);
    });
});
