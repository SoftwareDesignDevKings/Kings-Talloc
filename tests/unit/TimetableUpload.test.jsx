import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import TimetableEditor from '@/components/timetables/TimetableEditor';

jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
// Plain controls, as in TimetableEditor.test.jsx, so the test drives the editor and reads what it saves.
jest.mock('@/components/untitled/button', () => ({
    // A pending button keeps focus and ignores presses, as react-aria's does.
    Button: ({ children, onPress, isDisabled, isLoading, 'aria-label': label }) => (
        <button type="button" aria-label={label} disabled={isDisabled} aria-busy={isLoading || undefined} onClick={isLoading ? undefined : onPress}>{children}</button>
    ),
}));
jest.mock('@/components/untitled/badge', () => ({ Badge: ({ children }) => <span>{children}</span> }));
jest.mock('@/components/untitled/checkbox', () => ({
    Checkbox: ({ label, isSelected, onChange, isDisabled }) => <label><input type="checkbox" checked={isSelected} disabled={isDisabled} onChange={event => onChange(event.target.checked)} />{label}</label>,
}));
jest.mock('@/components/untitled/input', () => ({
    Input: ({ value, onChange, label, isDisabled }) => <input aria-label={label} value={value} disabled={isDisabled} onChange={event => onChange(event.target.value)} />,
}));
jest.mock('@/components/untitled/date-picker', () => ({
    DatePicker: ({ label, value }) => <output aria-label={label}>{value ? value.toDateString() : ''}</output>,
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
jest.mock('@/components/untitled/tabs', () => {
    const { createContext, useContext } = jest.requireActual('react');
    const Selected = createContext({});
    const Tabs = ({ selectedKey, onSelectionChange, children }) => <Selected.Provider value={{ selectedKey, onSelectionChange }}>{children}</Selected.Provider>;
    Tabs.List = ({ children, 'aria-label': label }) => <div role="tablist" aria-label={label}>{children}</div>;
    Tabs.Item = ({ id, children }) => {
        const tabs = useContext(Selected);
        return <button type="button" role="tab" aria-selected={tabs.selectedKey === id} onClick={() => tabs.onSelectionChange(id)}>{children}</button>;
    };
    Tabs.Panel = ({ id, children }) => (useContext(Selected).selectedKey === id ? <div role="tabpanel">{children}</div> : null);
    return { Tabs };
});
const mockReadXlsx = jest.fn();
jest.mock('read-excel-file/browser', () => ({ __esModule: true, default: (...args) => mockReadXlsx(...args) }));

const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: {} } };
const calendar = { id: 'cal', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }] };
const today = new Date('2027-03-01T00:00:00Z');
const entry = (week, day, periodLabel, kind, label) => ({ week, day, period: periodLabel, kind, ...(label && { label }) });
// What the route returns: one student's reading.
const reading = (changes = {}) => ({ name: 'Smith, Jo', yearLevel: 10, singleWeek: false, unmapped: [], otherStudents: [], notes: [],
    entries: [entry('A', 'monday', 'Period 1', 'study'), entry('B', 'friday', 'Period 2', 'tutored', 'Enterprise Computing')], ...changes });
const cell = (week, day, label) => screen.getByRole('button', { name: new RegExp(`^Week ${week}, ${day}, ${label},`) });
const showWeek = letter => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`Week ${letter}`) }));
const png = () => new File(['png'], 'term1.png', { type: 'image/png' });
let onSave;

const renderEditor = (props = {}) => render(<TimetableEditor school={school} calendar={calendar} today={today} timetable={null} studentName="Jo Smith"
    onSave={onSave} onDelete={jest.fn()} {...props} />);
const saveDraft = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return onSave.mock.calls[0][0];
};
const respond = (status, body) => { global.fetch.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body }); };
const chooseAndRead = file => {
    fireEvent.change(screen.getByLabelText(/^Choose a (different )?file$/), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read timetable' }));
};
// Reads a file whose answer is `body`, and waits for the result.
const readWith = async body => {
    respond(200, body);
    chooseAndRead(png());
    return screen.findByRole('heading', { name: 'Read from term1.png' });
};
const fillButton = () => screen.getByRole('button', { name: 'Fill the grid' });

beforeEach(() => {
    onSave = jest.fn(async () => {});
    global.fetch = jest.fn();
    mockReadXlsx.mockReset();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { jest.restoreAllMocks(); delete global.fetch; });

test('a file is read for the open student, its periods fill the grid as marked unsaved changes, and the save records the upload', async () => {
    renderEditor();
    expect(screen.getByText(/The file is sent to Anthropic's Claude service to be read\. Talloc does not keep a copy\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read timetable' })).toBeDisabled();
    const heading = await readWith(reading({ notes: ['Friday was faint.'] }));

    const [path, init] = global.fetch.mock.calls[0];
    expect(path).toBe('/api/timetables/extract');
    expect(init.method).toBe('POST');
    expect(init.body.get('schoolId')).toBe('partner');
    expect(init.body.get('studentName')).toBe('Jo Smith');
    expect(init.body.get('file').name).toBe('term1.png');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    // Focus lands on the result, and both names are always shown before anything is filled.
    expect(heading).toHaveFocus();
    const names = screen.getByRole('region', { name: 'What was read from the file' });
    expect(within(names).getByText('Name on the file').nextSibling).toHaveTextContent('Smith, Jo');
    expect(within(names).getByText('Open student').nextSibling).toHaveTextContent('Jo Smith');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByText('Week A: 1 period (1 study) · Week B: 1 period (1 tutored)')).toBeInTheDocument();
    expect(screen.getByText('Friday was faint.')).toBeInTheDocument();
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/not entered$/);

    fireEvent.click(fillButton());
    expect(screen.getByText(/^Filled 2 periods from the file\./)).toBeInTheDocument();
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName('Week A, Monday, Period 1, 08:40 to 09:40: Study, from file, not saved');
    expect(within(cell('A', 'Monday', 'Period 1')).getByText('From file')).toBeInTheDocument();
    expect(screen.getByText(/2 periods show “From file”: check them before saving\./)).toBeInTheDocument();
    showWeek('B');
    expect(cell('B', 'Friday', 'Period 2')).toHaveAccessibleName(/: Tutored, Enterprise Computing, from file, not saved$/);

    const saved = await saveDraft();
    expect(saved).toMatchObject({ status: 'draft', source: 'upload', entries: [
        entry('A', 'monday', 'Period 1', 'study'), entry('B', 'friday', 'Period 2', 'tutored', 'Enterprise Computing'),
    ] });
});

test('the Read button keeps focus while reading, and the hint says it can take two minutes', async () => {
    let answer;
    global.fetch.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    renderEditor();
    fireEvent.change(screen.getByLabelText(/^Choose a (different )?file$/), { target: { files: [png()] } });
    const button = screen.getByRole('button', { name: 'Read timetable' });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText('Reading term1.png. This can take up to two minutes.')).toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    // Pressing again while reading starts nothing new.
    fireEvent.click(button);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: true, status: 200, json: async () => reading() }));
    expect(screen.getByRole('heading', { name: 'Read from term1.png' })).toHaveFocus();
});

test('a student whose account has no name is never named to the reader by email', async () => {
    renderEditor({ studentName: 'jo.smith@school.test' });
    await readWith(reading());
    expect(global.fetch.mock.calls[0][1].body.get('studentName')).toBeNull();
});

test('cells changed by hand lose the mark, and a save with none left stays manual', async () => {
    renderEditor();
    await readWith(reading({ entries: [entry('A', 'monday', 'Period 1', 'study')] }));
    fireEvent.click(fillButton());
    fireEvent.keyDown(cell('A', 'Monday', 'Period 1'), { key: 'c' });
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Class$/);
    expect((await saveDraft()).source).toBe('manual');
});

test('copying Week A to Week B keeps the mark on copies of cells the file filled', async () => {
    renderEditor();
    await readWith(reading({ singleWeek: true, entries: [entry('A', 'monday', 'Period 1', 'study')] }));
    fireEvent.click(fillButton());
    fireEvent.keyDown(cell('A', 'Tuesday', 'Period 1'), { key: 'c' });
    fireEvent.click(screen.getByRole('button', { name: 'Copy Week A to Week B' }));
    expect(cell('B', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, from file, not saved$/);
    expect(cell('B', 'Tuesday', 'Period 1')).toHaveAccessibleName(/: Class$/);
    expect(screen.getByText(/2 periods show “From file”/)).toBeInTheDocument();
});

test('periods already entered are kept unless staff choose to replace them', async () => {
    const draft = { id: 't1', revision: 1, schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'draft', source: 'manual',
        entries: [entry('A', 'monday', 'Period 1', 'class', 'Maths')] };
    renderEditor({ timetable: draft });
    await readWith(reading({ entries: [entry('A', 'monday', 'Period 1', 'study'), entry('A', 'monday', 'Period 2', 'study')] }));
    const choice = screen.getByRole('radiogroup', { name: '1 period already entered is different in the file.' });
    expect(within(choice).getByRole('radio', { name: 'Keep what is entered' })).toBeChecked();
    fireEvent.click(fillButton());
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Class, Maths$/);
    expect(cell('A', 'Monday', 'Period 2')).toHaveAccessibleName(/: Study, from file, not saved$/);
    expect(screen.getByText(/^Filled 1 period from the file\./)).toBeInTheDocument();

    fireEvent.click(within(choice).getByRole('radio', { name: 'Replace them with the file' }));
    fireEvent.click(fillButton());
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, from file, not saved$/);
    expect(screen.queryByRole('radiogroup', { name: /already entered/ })).not.toBeInTheDocument();
    expect((await saveDraft()).source).toBe('upload');
});

test.each([
    ['J. Smith', 'The name on the file does not clearly match Jo Smith.'],
    ['Sam Smith', 'The name on the file does not clearly match Jo Smith.'],
    [null, 'The file shows no name, so it could not be confirmed as Jo Smith\'s timetable.'],
])('when the name %j cannot be confirmed, staff must say they checked before filling', async (name, warning) => {
    renderEditor();
    await readWith(reading({ name }));
    expect(screen.getByRole('note')).toHaveTextContent(warning);
    expect(within(screen.getByRole('region', { name: 'What was read from the file' })).getByText('Name on the file').nextSibling)
        .toHaveTextContent(name || 'No name shown');
    expect(fillButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have checked this is Jo Smith\'s timetable' }));
    expect(fillButton()).toBeEnabled();
    fireEvent.click(fillButton());
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, from file, not saved$/);
});

test('a file with other students but not this one shows their names and offers nothing to fill', async () => {
    renderEditor();
    await readWith(reading({ name: null, entries: [], otherStudents: ['Ana Lee', 'Ben Ng'] }));
    expect(screen.getByRole('note')).toHaveTextContent('This file has timetables for Ana Lee, Ben Ng, and none is clearly Jo Smith\'s. Nothing can be filled from it.');
    expect(screen.queryByRole('button', { name: 'Fill the grid' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('other students in the file are listed beside a confident reading', async () => {
    renderEditor();
    await readWith(reading({ otherStudents: ['Ana Lee'] }));
    expect(screen.getByText('Other students in this file: Ana Lee.')).toBeInTheDocument();
    expect(fillButton()).toBeEnabled();
});

test('a one-week timetable fills Week A, or both weeks when staff say so', async () => {
    renderEditor();
    await readWith(reading({ singleWeek: true, entries: [entry('A', 'monday', 'Period 1', 'study')] }));
    const weeks = screen.getByRole('radiogroup', { name: 'This timetable shows one week' });
    expect(within(weeks).getByRole('radio', { name: 'Fill Week A only' })).toBeChecked();
    fireEvent.click(within(weeks).getByRole('radio', { name: 'Fill Week A and Week B' }));
    expect(screen.getByText('Week A: 1 period (1 study) · Week B: 1 period (1 study)')).toBeInTheDocument();
    fireEvent.click(fillButton());
    showWeek('B');
    expect(cell('B', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study, from file, not saved$/);
});

test('what could not be matched, and the notes, are listed for staff to enter by hand', async () => {
    renderEditor();
    await readWith(reading({ unmapped: [{ text: 'Week A, Monday, Period 7, Drama', reason: 'Not a Monday period at this school.' }], notes: ['The Week B page was cut off.'] }));
    const result = screen.getByRole('region', { name: 'What was read from the file' });
    expect(within(result).getByRole('heading', { name: 'Not filled (1)' })).toBeInTheDocument();
    expect(within(result).getByText('Week A, Monday, Period 7, Drama').closest('li')).toHaveTextContent('Week A, Monday, Period 7, Drama — Not a Monday period at this school.');
    expect(within(result).getByText('The Week B page was cut off.')).toBeInTheDocument();
});

test('a file with nothing for this student says so and fills nothing', async () => {
    renderEditor();
    await readWith(reading({ name: null, entries: [], notes: ['This looks like a bus timetable.'] }));
    expect(screen.getByText(/No timetable periods were found for Jo Smith in this file\./)).toBeInTheDocument();
    expect(screen.getByText('This looks like a bus timetable.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fill the grid' })).not.toBeInTheDocument();
});

test('a read started for one student is stopped when the editor closes, and its late answer is thrown away', async () => {
    let answer;
    global.fetch.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    const { rerender, unmount } = renderEditor();
    chooseAndRead(png());
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const { signal } = global.fetch.mock.calls[0][1];
    // The same editor shown for another student must not take the first student's answer.
    rerender(<TimetableEditor school={school} calendar={calendar} today={today} timetable={null} studentName="Ana Lee" onSave={onSave} onDelete={jest.fn()} />);
    expect(signal.aborted).toBe(true);
    await act(async () => answer({ ok: true, status: 200, json: async () => reading() }));
    expect(screen.queryByRole('region', { name: 'What was read from the file' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/not entered$/);
    unmount();
});

test('when reading is not set up, a calm notice shows and the grid still works by hand', async () => {
    renderEditor();
    respond(503, { code: 'notConfigured', message: 'Reading uploaded timetables is not set up yet.' });
    chooseAndRead(png());
    expect(await screen.findByText(/Reading uploaded timetables isn.t set up yet/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.keyDown(cell('A', 'Monday', 'Period 1'), { key: 's' });
    expect((await saveDraft()).entries).toEqual([entry('A', 'monday', 'Period 1', 'study')]);
});

test('a refused or failed read shows the server\'s message, and focus moves to it', async () => {
    renderEditor();
    respond(429, { code: 'rateLimited', message: 'You have read 20 timetable files in the last hour.' });
    chooseAndRead(png());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You have read 20 timetable files in the last hour.');
    expect(alert).toHaveFocus();
    global.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Read timetable' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The server could not be reached.'));
    expect(screen.getByRole('button', { name: 'Read timetable' })).not.toHaveAttribute('aria-busy');
});

test('files the reader cannot take are refused in the browser, with what to do instead', async () => {
    renderEditor();
    chooseAndRead(new File(['x'], 'IMG_0001.HEIC', { type: 'image/heic' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('iPhone photos (HEIC) cannot be read.');
    chooseAndRead(new File(['x'], 'old.xls', { type: 'application/vnd.ms-excel' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Save it as an Excel .xlsx file or a CSV file'));
    expect(global.fetch).not.toHaveBeenCalled();
});

test('an Excel workbook is turned into text in the browser and sent as that', async () => {
    mockReadXlsx.mockResolvedValue([{ sheet: 'Term 1', data: [
        ['Period', 'Time', 'Monday', null],
        ['P1', new Date(Date.UTC(1899, 11, 30, 8, 40)), 'Study\tperiod', null],
        [null, null, null, null],
    ] }]);
    renderEditor();
    respond(200, reading({ entries: [] }));
    chooseAndRead(new File(['PK'], 'jo.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const sent = global.fetch.mock.calls[0][1].body.get('file');
    expect(sent.name).toBe('jo.tsv');
    expect(sent.type).toBe('text/tab-separated-values');
    // jsdom's File has no text(), so read it the older way.
    const sentText = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(sent); });
    expect(sentText).toBe('Sheet: Term 1\nPeriod\tTime\tMonday\nP1\t08:40\tStudy period');
    expect(await screen.findByRole('heading', { name: 'Read from jo.xlsx' })).toBeInTheDocument();
});

test('a spreadsheet that cannot be opened here never leaves the panel loading', async () => {
    mockReadXlsx.mockRejectedValue(new Error('Worker blocked'));
    renderEditor();
    chooseAndRead(new File(['PK'], 'jo.xlsx', { type: '' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This spreadsheet could not be opened here. Save it as a CSV or PDF and try again.');
    expect(screen.queryByText(/^Reading jo\.xlsx/)).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
});
