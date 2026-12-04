import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import TimetableEditor from '@/components/timetables/TimetableEditor';

jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
// Plain controls, so the test drives the editor and reads what it saves.
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, isDisabled, 'aria-label': label }) => <button type="button" aria-label={label} disabled={isDisabled} onClick={onPress}>{children}</button>,
}));
jest.mock('@/components/untitled/badge', () => ({ Badge: ({ children }) => <span>{children}</span> }));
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

const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', bellTimes: {
    periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')],
    weekdays: { wednesday: [period('Period 1', '09:30', '10:30'), period('Sport', '13:00', '15:00')] },
} };
const calendar = { id: 'cal', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }, { term: 2, start: '2027-04-27', end: '2027-07-02' }] };
const today = new Date('2027-03-01T00:00:00Z');
const cell = (week, day, label) => screen.getByRole('button', { name: new RegExp(`^Week ${week}, ${day}, ${label},`) });
let onSave, onDirtyChange;
const renderEditor = (props = {}) => render(<TimetableEditor school={school} calendar={calendar} today={today} timetable={null}
    onSave={onSave} onDelete={jest.fn()} onDirtyChange={onDirtyChange} {...props} />);
const saveAs = async name => {
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return onSave.mock.calls[0][0];
};

beforeEach(() => {
    onSave = jest.fn(async () => {});
    onDirtyChange = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());

test('each weekday shows its own periods and times, and unset periods read as not entered', () => {
    renderEditor();
    expect(screen.getByText(/Periods left as “Not entered” are never treated as free/)).toBeInTheDocument();
    expect(cell('A', 'Wednesday', 'Period 1')).toHaveAccessibleName('Week A, Wednesday, Period 1, 09:30 to 10:30: not entered');
    expect(cell('A', 'Wednesday', 'Sport')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Week A, Wednesday, Period 2,/ })).not.toBeInTheDocument();
    expect(cell('A', 'Monday', 'Period 1')).toHaveAttribute('data-kind', 'unset');
    expect(within(cell('A', 'Monday', 'Period 1')).getByText('Not entered')).toBeInTheDocument();
});

test('the keyboard moves between periods and sets kinds; only entered periods are saved', async () => {
    renderEditor();
    const first = cell('A', 'Monday', 'Period 1');
    expect(first).toHaveAttribute('tabindex', '0');
    first.focus();
    fireEvent.keyDown(first, { key: 's' });
    expect(first).toHaveAccessibleName(/: Study$/);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(cell('A', 'Monday', 'Period 2')).toHaveFocus();
    fireEvent.keyDown(cell('A', 'Monday', 'Period 2'), { key: 'ArrowRight' });
    expect(cell('A', 'Tuesday', 'Period 2')).toHaveFocus();
    expect(cell('A', 'Tuesday', 'Period 2')).toHaveAttribute('tabindex', '0');
    expect(first).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(cell('A', 'Tuesday', 'Period 2'), { key: 'ArrowRight' });
    // Wednesday's second period is Sport, at its own time.
    expect(cell('A', 'Wednesday', 'Sport')).toHaveFocus();
    fireEvent.keyDown(cell('A', 'Wednesday', 'Sport'), { key: 't' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Label (optional)' }), { target: { value: 'Software Engineering' } });
    fireEvent.keyDown(cell('A', 'Wednesday', 'Sport'), { key: 'c' });
    fireEvent.keyDown(cell('A', 'Wednesday', 'Sport'), { key: 'Delete' });
    expect(cell('A', 'Wednesday', 'Sport')).toHaveAccessibleName(/not entered$/);
    fireEvent.keyDown(cell('A', 'Wednesday', 'Sport'), { key: 'c' });
    expect(cell('A', 'Wednesday', 'Sport')).toHaveAccessibleName(/: Class$/);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    const saved = await saveAs('Save draft');
    // A new timetable runs from the current term to the end of the year.
    expect(saved).toEqual({ schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-07-02', status: 'draft', source: 'manual', entries: [
        { week: 'A', day: 'monday', period: 'Period 1', kind: 'study' },
        { week: 'A', day: 'wednesday', period: 'Sport', kind: 'class' },
    ] });
});

test('clicking with a kind chosen sets periods, and the panel sets a kind and label', async () => {
    renderEditor();
    fireEvent.click(screen.getByRole('radio', { name: 'Set Study' }));
    fireEvent.click(cell('A', 'Friday', 'Period 2'));
    expect(cell('A', 'Friday', 'Period 2')).toHaveAccessibleName(/: Study$/);
    fireEvent.click(screen.getByRole('radio', { name: 'Tutored (T)' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Label (optional)' }), { target: { value: 'Enterprise Computing' } });
    expect(cell('A', 'Friday', 'Period 2')).toHaveAccessibleName(/: Tutored, Enterprise Computing$/);
    fireEvent.click(screen.getByRole('button', { name: /^Term 2,/ }));
    const saved = await saveAs('Confirm timetable');
    expect(saved).toMatchObject({ validFrom: '2027-04-27', validTo: '2027-07-02', status: 'confirmed',
        entries: [{ week: 'A', day: 'friday', period: 'Period 2', kind: 'tutored', label: 'Enterprise Computing' }] });
});

test('quick actions copy Week A, fill unset periods with Class and clear a week', async () => {
    renderEditor();
    fireEvent.keyDown(cell('A', 'Monday', 'Period 1'), { key: 's' });
    fireEvent.click(screen.getByRole('button', { name: 'Set unset periods to Class' }));
    expect(cell('A', 'Friday', 'Period 2')).toHaveAccessibleName(/: Class$/);
    expect(cell('A', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study$/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy Week A to Week B' }));
    expect(screen.getByRole('tab', { name: /Week B/ })).toHaveAttribute('aria-selected', 'true');
    expect(cell('B', 'Monday', 'Period 1')).toHaveAccessibleName(/: Study$/);
    expect(cell('B', 'Wednesday', 'Sport')).toHaveAccessibleName(/: Class$/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Week B' }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching('Clear every period in Week B'));
    expect(cell('B', 'Monday', 'Period 1')).toHaveAccessibleName(/not entered$/);
    const saved = await saveAs('Save draft');
    expect(saved.entries).toHaveLength(10);
    expect(saved.entries.every(entry => entry.week === 'A')).toBe(true);
});

test('an opened draft with a period the school no longer has must be fixed before saving', async () => {
    const draft = { id: 't1', schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'draft', source: 'manual',
        entries: [{ week: 'A', day: 'monday', period: 'Period 1', kind: 'study' }, { week: 'B', day: 'friday', period: 'Period 7', kind: 'tutored', label: 'Maths' }] };
    renderEditor({ timetable: draft });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('alert')).toHaveTextContent('Week B, Friday, Period 7: Tutored (Maths)');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm timetable' }));
    expect(await screen.findByText('Remove the periods this school no longer has before saving.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove this entry' }));
    const saved = await saveAs('Confirm timetable');
    expect(saved.entries).toEqual([{ week: 'A', day: 'monday', period: 'Period 1', kind: 'study' }]);
});

test('dates overlapping another of the student\'s timetables are refused before saving', async () => {
    renderEditor({ otherTimetables: [{ id: 'old', validFrom: '2027-04-01', validTo: '2027-12-01' }] });
    fireEvent.keyDown(cell('A', 'Monday', 'Period 1'), { key: 's' });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/overlap this student's other timetable for 01\/04\/2027 – 01\/12\/2027/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
});

test('nothing can be changed while a save is in flight, so no edit is lost when the saved version replaces it', async () => {
    let finish;
    onSave = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    renderEditor();
    fireEvent.keyDown(cell('A', 'Monday', 'Period 1'), { key: 's' });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(cell('A', 'Monday', 'Period 2')).toBeDisabled();
    fireEvent.keyDown(cell('A', 'Monday', 'Period 2'), { key: 'c' });
    fireEvent.click(screen.getByRole('button', { name: 'Set unset periods to Class' }));
    expect(cell('A', 'Monday', 'Period 2')).toHaveAccessibleName(/not entered$/);
    await act(async () => finish());
    expect(cell('A', 'Monday', 'Period 2')).toBeEnabled();
});

test('a timetable someone else changed is not overwritten: the editor says so and offers to reload', async () => {
    const stale = Object.assign(new Error('Someone else changed this timetable after you opened it.'), { code: 'stale' });
    onSave = jest.fn(async () => { throw stale; });
    const onReload = jest.fn();
    const onDelete = jest.fn(async () => { throw stale; });
    const saved = { id: 't1', revision: 2, schoolId: 'partner', validFrom: '2027-02-03', validTo: '2027-04-09', status: 'draft', source: 'manual',
        entries: [{ week: 'A', day: 'monday', period: 'Period 1', kind: 'study' }] };
    renderEditor({ timetable: saved, onReload, onDelete });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Someone else changed this timetable after you opened it.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload the saved version' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    // Other refusals offer no reload; a refused delete does.
    onSave.mockRejectedValueOnce(new Error('These dates overlap.'));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('These dates overlap.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload the saved version' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete timetable' }));
    expect(await screen.findByRole('button', { name: 'Reload the saved version' })).toBeInTheDocument();
});
