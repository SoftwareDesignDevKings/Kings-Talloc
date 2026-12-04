import React from 'react';
import { DateTime } from 'luxon';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CalendarEditor from '@/components/schools/CalendarEditor';

jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
// Plain controls, so the test drives the editor and reads what it saves.
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, isDisabled, type = 'button', 'aria-label': label }) => (
        <button type={type} aria-label={label} disabled={isDisabled} onClick={onPress}>{children}</button>
    ),
}));
jest.mock('@/components/untitled/input', () => ({
    Input: ({ value, onChange, label }) => <input aria-label={label} value={value} onChange={event => onChange(event.target.value)} />,
}));
// Dates are typed as YYYY-MM-DD here; the real picker hands back local Dates the same way.
jest.mock('@/components/untitled/date-picker', () => ({
    DatePicker: ({ label, value, onChange }) => {
        const { toIsoDate: iso, fromIsoDate: parse } = jest.requireActual('@/components/schools/schoolFormat');
        return <input aria-label={label} value={iso(value) || ''} onChange={event => onChange(parse(event.target.value))} />;
    },
}));

const saved = { id: 'cal', name: 'NSW 2027', year: 2027, terms: [{ term: 2, start: '2027-04-27', end: '2027-07-02' }],
    closedDays: [{ date: '2027-06-14', label: "King's Birthday" }] };
let onSave;
beforeEach(() => { onSave = jest.fn(async () => {}); });
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save calendar' }));

test('saved closed days open in the editor, and added, renamed and removed ones are saved', async () => {
    render(<CalendarEditor calendar={saved} onSave={onSave} onCancel={jest.fn()} />);
    expect(screen.getByRole('group', { name: 'Closed days' })).toBeInTheDocument();
    expect(screen.getByLabelText('Closed day 1 date')).toHaveValue('2027-06-14');
    expect(screen.getByLabelText('Closed day 1 name')).toHaveValue("King's Birthday");

    fireEvent.click(screen.getByRole('button', { name: 'Add closed day' }));
    type('Closed day 2 date', '2027-05-03');
    type('Closed day 2 name', '  Staff development day ');
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].closedDays).toEqual([
        { date: '2027-05-03', label: 'Staff development day' }, { date: '2027-06-14', label: "King's Birthday" },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove closed day 1' }));
    expect(screen.getByLabelText('Closed day 1 date')).toHaveValue('2027-05-03');
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toEqual({ name: 'NSW 2027', year: 2027, terms: saved.terms, closedDays: [{ date: '2027-05-03', label: 'Staff development day' }] });
});

test('a closed day without a date, or outside every term, is explained and nothing is saved', async () => {
    render(<CalendarEditor calendar={{ ...saved, closedDays: [] }} onSave={onSave} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add closed day' }));
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Closed day 1 needs a date, or remove it.');
    type('Closed day 1 date', '2027-04-20');
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('20/04/2027 is not in a term, so it is already a holiday.');
    expect(onSave).not.toHaveBeenCalled();
});

test('a calendar saved before closed days existed opens with none and saves none', async () => {
    const { closedDays: _closedDays, ...older } = saved;
    render(<CalendarEditor calendar={older} onSave={onSave} onCancel={jest.fn()} />);
    expect(screen.queryByLabelText('Closed day 1 date')).not.toBeInTheDocument();
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'NSW 2027', year: 2027, terms: saved.terms, closedDays: [] }));
});

// The teacher's 2027 terms that the old Year box (defaulting to this year) refused.
const teacherTerms = [['2027-01-28', '2027-04-08'], ['2027-04-27', '2027-06-25'], ['2027-07-20', '2027-09-24'], ['2027-10-12', '2027-12-02']];
const teacherHolidays = [['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday'], ['2027-06-14', "King's Birthday"]];
const typeTerms = (list, first = 1) => list.forEach(([start, end], index) => {
    type(`Term ${first + index} starts`, start);
    type(`Term ${first + index} ends`, end);
});
const closedList = () => screen.queryAllByLabelText(/^Closed day \d+ date$/).map((field, index) =>
    [field.value, screen.getByLabelText(`Closed day ${index + 1} name`).value]);
const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create calendar' }));
const addHolidays = () => fireEvent.click(screen.getByRole('button', { name: 'Add NSW public holidays' }));

test('a new calendar takes its year from Term 1, with no Year box, and fills in the public holidays in term', async () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    expect(screen.queryByLabelText('Year')).not.toBeInTheDocument();
    type('Calendar name', 'NSW public schools 2027');
    typeTerms(teacherTerms.slice(0, 3));
    expect(closedList()).toEqual([]);
    typeTerms(teacherTerms);
    expect(closedList()).toEqual(teacherHolidays);
    create();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual({
        name: 'NSW public schools 2027', year: 2027,
        terms: teacherTerms.map(([start, end], index) => ({ term: index + 1, start, end })),
        closedDays: teacherHolidays.map(([date, label]) => ({ date, label })),
    });
});

test('terms in two years name the term outside Term 1\'s year', async () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    type('Calendar name', 'Cross-year');
    typeTerms([...teacherTerms.slice(0, 3), ['2027-10-12', '2028-01-20']]);
    create();
    expect(await screen.findByRole('alert')).toHaveTextContent('Term 4 dates must fall in 2027.');
    expect(onSave).not.toHaveBeenCalled();
});

test('a missing Term 1 start gets the term messages, never a year message', async () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    type('Calendar name', 'Undated');
    create();
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the dates of at least one term.');
    type('Term 1 ends', '2027-04-08');
    create();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Term 1 needs both a start and an end date, or neither.'));
    expect(onSave).not.toHaveBeenCalled();
});

test('an existing calendar\'s year follows its dates', async () => {
    const { closedDays: _closedDays, ...older } = saved;
    render(<CalendarEditor calendar={older} onSave={onSave} onCancel={jest.fn()} />);
    const note = "Year changes from 2027 to 2028. Check each school's Week A/B letters.";
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    typeTerms([['2028-04-26', '2028-06-30']], 2);
    expect(screen.getByText(note)).toBeInTheDocument();
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'NSW 2027', year: 2028, terms: [{ term: 2, start: '2028-04-26', end: '2028-06-30' }], closedDays: [] }));
});

test('a new calendar\'s closed days follow its terms until they are edited by hand', () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    typeTerms(teacherTerms);
    expect(closedList()).toEqual(teacherHolidays);
    // Term 1 now starts before Australia Day; Term 2 after the King's Birthday.
    typeTerms([['2027-01-25', '2027-04-08'], ['2027-06-15', '2027-06-25']]);
    expect(closedList()).toEqual([['2027-01-26', 'Australia Day'], ['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday']]);
    // A cleared term empties the list until all four are dated again.
    type('Term 4 ends', '');
    expect(closedList()).toEqual([]);
    typeTerms(teacherTerms);
    expect(closedList()).toEqual(teacherHolidays);

    type('Closed day 1 name', 'Good Friday (school closed)');
    typeTerms([['2027-01-25', '2027-04-08']]);
    expect(closedList()).toEqual([['2027-03-26', 'Good Friday (school closed)'], ...teacherHolidays.slice(1)]);
});

test.each([
    ['adding', () => fireEvent.click(screen.getByRole('button', { name: 'Add closed day' })), [...teacherHolidays, ['', '']]],
    ['removing', () => fireEvent.click(screen.getByRole('button', { name: 'Remove closed day 2' })), [teacherHolidays[0], teacherHolidays[2]]],
    ['redating', () => type('Closed day 3 date', '2027-06-15'), [...teacherHolidays.slice(0, 2), ['2027-06-15', "King's Birthday"]]],
])('after %s a closed day by hand, term changes leave the list alone', (_action, edit, expected) => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    typeTerms(teacherTerms);
    edit();
    expect(closedList()).toEqual(expected);
    typeTerms([['2027-01-25', '2027-04-08']]);
    expect(closedList()).toEqual(expected);
});

test('an existing calendar\'s closed days never change on their own', () => {
    const { unmount } = render(<CalendarEditor calendar={{ ...saved, closedDays: [] }} onSave={onSave} onCancel={jest.fn()} />);
    typeTerms(teacherTerms);
    expect(closedList()).toEqual([]);
    unmount();
    render(<CalendarEditor calendar={saved} onSave={onSave} onCancel={jest.fn()} />);
    typeTerms(teacherTerms);
    expect(closedList()).toEqual([['2027-06-14', "King's Birthday"]]);
});

const status = () => screen.getByRole('status');

test('the button adds only the missing public holidays in term, in date order, keeping what is listed', () => {
    render(<CalendarEditor calendar={saved} onSave={onSave} onCancel={jest.fn()} />);
    type('Closed day 1 name', 'KB');
    addHolidays();
    expect(status()).toHaveTextContent('None to add.');
    expect(closedList()).toEqual([['2027-06-14', 'KB']]);

    typeTerms([teacherTerms[0]]);
    addHolidays();
    expect(status()).toHaveTextContent('2 added.');
    expect(closedList()).toEqual([['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday'], ['2027-06-14', 'KB']]);
    addHolidays();
    expect(status()).toHaveTextContent('None to add.');
    expect(closedList()).toHaveLength(3);
    // Editing by hand clears the count, which no longer describes the list.
    fireEvent.click(screen.getByRole('button', { name: 'Remove closed day 1' }));
    expect(status()).toBeEmptyDOMElement();
    addHolidays();
    expect(status()).toHaveTextContent('1 added.');
    expect(closedList().map(([date]) => date)).toEqual(['2027-03-26', '2027-03-29', '2027-06-14']);
});

test('added holidays go before rows still waiting for a date', () => {
    render(<CalendarEditor calendar={{ ...saved, closedDays: [{ date: '2027-05-03', label: 'Staff day' }] }} onSave={onSave} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add closed day' }));
    typeTerms([teacherTerms[0]]);
    addHolidays();
    expect(closedList()).toEqual([['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday'], ['2027-05-03', 'Staff day'], ['2027-06-14', "King's Birthday"], ['', '']]);
});

test('the status asks for term dates first, clears when terms or closed days change, and changes on every press', () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    addHolidays();
    expect(status()).toHaveTextContent('Enter term dates first.');
    type('Term 1 starts', '2027-01-28');
    expect(status()).toBeEmptyDOMElement();
    addHolidays();
    expect(status()).toHaveTextContent('Enter term dates first.');
    type('Term 1 ends', '2027-04-08');
    expect(status()).toBeEmptyDOMElement();
    addHolidays();
    expect(status()).toHaveTextContent('2 added.');
    type('Closed day 1 name', 'Good Friday (closed)');
    expect(status()).toBeEmptyDOMElement();

    // The same result twice still changes the live region's text, so it is read out again;
    // the difference is a trailing no-break space, which does not show.
    addHolidays();
    const first = status().textContent;
    addHolidays();
    const second = status().textContent;
    expect([first.trim(), second.trim()]).toEqual(['None to add.', 'None to add.']);
    expect(second).not.toBe(first);
});

test('the button keeps to the closed-day limit', () => {
    // Weekdays from 2 August 2027 to late September, inside a long Term 3. Good Friday,
    // Easter Monday and Labour Day are the three holidays left to add.
    const weekdays = count => Array.from({ length: count * 2 }, (_, i) => DateTime.fromISO('2027-08-02').plus({ days: i }))
        .filter(date => date.weekday <= 5).slice(0, count).map(date => ({ date: date.toISODate(), label: 'Staff day' }));
    const terms = [{ term: 1, start: '2027-01-28', end: '2027-04-08' }, { term: 3, start: '2027-07-20', end: '2027-12-02' }];
    const { unmount } = render(<CalendarEditor calendar={{ ...saved, terms, closedDays: weekdays(38) }} onSave={onSave} onCancel={jest.fn()} />);
    addHolidays();
    expect(status()).toHaveTextContent('That would make more than 40 closed days. Remove some first.');
    expect(closedList()).toHaveLength(38);
    unmount();

    render(<CalendarEditor calendar={{ ...saved, terms, closedDays: weekdays(37) }} onSave={onSave} onCancel={jest.fn()} />);
    addHolidays();
    expect(status()).toHaveTextContent('3 added.');
    expect(closedList()).toHaveLength(40);
});

test('a year change is noted only for a saved calendar whose year really changes', () => {
    const { unmount } = render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    typeTerms(teacherTerms);
    expect(screen.queryByText(/Year changes/)).not.toBeInTheDocument();
    unmount();
    render(<CalendarEditor calendar={saved} onSave={onSave} onCancel={jest.fn()} />);
    typeTerms([teacherTerms[0]]);
    expect(screen.queryByText(/Year changes/)).not.toBeInTheDocument();
    typeTerms([['2026-02-02', '2026-04-10'], ['2026-04-27', '2026-07-03']]);
    expect(screen.getByText("Year changes from 2027 to 2026. Check each school's Week A/B letters.")).toBeInTheDocument();
});
