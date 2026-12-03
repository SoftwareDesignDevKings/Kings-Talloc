import React from 'react';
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
