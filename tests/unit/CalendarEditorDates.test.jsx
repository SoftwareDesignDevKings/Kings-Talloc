import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CalendarEditor from '@/components/schools/CalendarEditor';

// The real date picker, which reports half-typed text without changing the value.
jest.mock('@untitledui/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, isDisabled, type = 'button', 'aria-label': label }) => (
        <button type={type} aria-label={label} disabled={isDisabled} onClick={onPress}>{children}</button>
    ),
}));

let onSave;
beforeEach(() => { onSave = jest.fn(async () => {}); });
const field = name => screen.getByRole('textbox', { name });
const typeDate = (name, text) => {
    fireEvent.change(field(name), { target: { value: text } });
    fireEvent.keyDown(field(name), { key: 'Enter' });
};
const typeTerms = list => list.forEach(([start, end], index) => {
    typeDate(`Term ${index + 1} starts`, start);
    typeDate(`Term ${index + 1} ends`, end);
});
const teacherTerms = [['28/01/2027', '08/04/2027'], ['27/04/2027', '25/06/2027'], ['20/07/2027', '24/09/2027'], ['12/10/2027', '02/12/2027']];
const closedDates = () => screen.queryAllByRole('textbox', { name: /^Closed day \d+ date$/ }).map(input => input.value);
const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create calendar' }));

test('a half-typed closed day stops the list following the terms, so it is never lost or left blocking the save', async () => {
    render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
    fireEvent.change(field('Calendar name'), { target: { value: 'NSW 2027' } });
    typeTerms(teacherTerms);
    expect(closedDates()).toEqual(['26/03/2027', '29/03/2027', '14/06/2027']);

    fireEvent.change(field('Closed day 1 date'), { target: { value: '27/03/20' } });
    fireEvent.blur(field('Closed day 1 date'));
    // Term 1 now includes Australia Day, but the list is the user's now.
    typeDate('Term 1 starts', '25/01/2027');
    expect(closedDates()).toEqual(['27/03/20', '29/03/2027', '14/06/2027']);
    create();
    expect(await screen.findByRole('alert')).toHaveTextContent('Finish typing each date as DD/MM/YYYY, or clear it.');

    typeDate('Closed day 1 date', '26/03/2027');
    create();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].closedDays.map(item => item.date)).toEqual(['2027-03-26', '2027-03-29', '2027-06-14']);
});

test('a removed closed day\'s half-typed date does not block the save', async () => {
    const saved = { id: 'cal', name: 'NSW 2027', year: 2027, terms: [{ term: 2, start: '2027-04-27', end: '2027-07-02' }], closedDays: [] };
    render(<CalendarEditor calendar={saved} onSave={onSave} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add closed day' }));
    fireEvent.change(field('Closed day 1 date'), { target: { value: '01/0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove closed day 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save calendar' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'NSW 2027', year: 2027, terms: saved.terms, closedDays: [] }));
});

test.each([['01/02/2207', '01/03/2207'], ['01/02/1999', '01/03/1999'], ['01/02/0027', '01/03/0027']])(
    'a Term 1 from %s names the term and the allowed years, not a Year field', async (start, end) => {
        render(<CalendarEditor onSave={onSave} onCancel={jest.fn()} />);
        fireEvent.change(field('Calendar name'), { target: { value: 'Typo' } });
        typeTerms([[start, end], ...teacherTerms.slice(1)]);
        create();
        expect(await screen.findByRole('alert')).toHaveTextContent('Term 1 dates must be between 2000 and 2100.');
        expect(onSave).not.toHaveBeenCalled();
    });
