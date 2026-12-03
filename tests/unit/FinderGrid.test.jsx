import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { findFreeTime } from '@/lib/schools/freeTimeFinder';
import FinderGrid, { gridHint } from '@/components/finder/FinderGrid';

// Term 1 2027; the week of 8 February is Week B. Wednesday has its own bell times and Friday is closed.
const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', calendarId: 'cal', firstWeekLetters: [{ year: 2027, term: 1, letter: 'A' }], weekOverrides: {},
    bellTimes: { periods: [period('Period 1', '08:40', '09:40'), period('Period 2', '09:40', '10:40')], weekdays: { wednesday: [period('Period 1', '09:30', '10:30')] } } };
const calendar = { id: 'cal', year: 2027, terms: [{ term: 1, start: '2027-02-03', end: '2027-04-09' }], closedDays: [{ date: '2027-02-12', label: 'Pupil-free day' }] };
const { week, slots } = findFreeTime({ school, calendar, weekStart: '2027-02-08', students: [{ email: 'ana@school.test', name: 'Ana' }] });
const cell = (day, label) => screen.getByRole('button', { name: new RegExp(`^${day} \\d+ Feb, ${label}, `) });
const tabStops = () => within(screen.getByRole('grid')).getAllByRole('button').filter(button => button.tabIndex === 0);

// The page owns the shown day; this stands in for it.
const Grid = ({ compact, startDay = 'monday', selectedId = null }) => {
    const [shownDay, setShownDay] = useState(startDay);
    return <>
        <output aria-label="Shown day">{shownDay}</output>
        <FinderGrid week={week} slots={slots} total={1} selectedId={selectedId} shownDay={shownDay} compact={compact} onSelect={jest.fn()} onShowDay={setShownDay} />
        <button type="button" onClick={() => setShownDay('wednesday')}>Show Wednesday</button>
    </>;
};

test('a closed day shows its name and has no cells', () => {
    render(<Grid compact={false} />);
    expect(screen.getByText('Closed: Pupil-free day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Friday/ })).not.toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Period 1' })).toBeInTheDocument();
    // Wednesday has no Period 2, so the second row is named by position.
    expect(screen.getByRole('rowheader', { name: 'Period 2 of the day' })).toBeInTheDocument();
});

test('on a phone the one tab stop is always on the shown day, even after the day changes', () => {
    render(<Grid compact selectedId="2027-02-08|period 2" />);
    expect(tabStops()).toEqual([cell('Monday', 'Period 2')]);
    fireEvent.click(screen.getByRole('button', { name: 'Show Wednesday' }));
    expect(tabStops()).toEqual([cell('Wednesday', 'Period 1')]);
});

test('on a phone left and right change the shown day and move focus there, skipping days without periods', () => {
    render(<Grid compact />);
    cell('Monday', 'Period 2').focus();
    fireEvent.keyDown(cell('Monday', 'Period 2'), { key: 'ArrowRight' });
    expect(screen.getByLabelText('Shown day')).toHaveTextContent('tuesday');
    expect(cell('Tuesday', 'Period 2')).toHaveFocus();
    // Wednesday has one period, so the row is kept as near as it can be.
    fireEvent.keyDown(cell('Tuesday', 'Period 2'), { key: 'ArrowRight' });
    expect(cell('Wednesday', 'Period 1')).toHaveFocus();
    fireEvent.keyDown(cell('Wednesday', 'Period 1'), { key: 'ArrowRight' });
    expect(screen.getByLabelText('Shown day')).toHaveTextContent('thursday');
    // Friday is closed: there is nowhere further right to go.
    fireEvent.keyDown(cell('Thursday', 'Period 1'), { key: 'ArrowRight' });
    expect(screen.getByLabelText('Shown day')).toHaveTextContent('thursday');
    expect(cell('Thursday', 'Period 1')).toHaveFocus();
    expect(tabStops()).toEqual([cell('Thursday', 'Period 1')]);
    fireEvent.keyDown(cell('Thursday', 'Period 1'), { key: 'ArrowDown' });
    expect(cell('Thursday', 'Period 2')).toHaveFocus();
});

test('on a wide screen arrows move across the whole week without changing the shown day', () => {
    render(<Grid compact={false} />);
    expect(tabStops()).toEqual([cell('Monday', 'Period 1')]);
    cell('Monday', 'Period 1').focus();
    fireEvent.keyDown(cell('Monday', 'Period 1'), { key: 'ArrowRight' });
    expect(cell('Tuesday', 'Period 1')).toHaveFocus();
    expect(screen.getByLabelText('Shown day')).toHaveTextContent('monday');
    expect(tabStops()).toEqual([cell('Tuesday', 'Period 1')]);
});

test('the keyboard hint matches the layout', () => {
    expect(gridHint(true)).toBe('Up and down arrows move between periods, left and right change the day, and Enter shows who is free.');
    expect(gridHint(false)).toBe('Arrow keys move between periods; Enter shows who is free.');
});
