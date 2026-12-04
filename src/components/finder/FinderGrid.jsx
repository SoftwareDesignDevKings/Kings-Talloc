'use client';

import React, { useEffect, useRef, useState } from 'react';
import { DAY_NAMES, count, dayMonth } from './finderFormat';
import styles from '@/styles/finder.module.css';

const dayNote = day => ({
    holiday: 'Holidays', noLetter: 'Week A/B not set', noBellTimes: 'No bell times',
    closed: `Closed${day.closedLabel ? `: ${day.closedLabel}` : ''}`,
})[day.status];
// Shade by share of students free; the count is always written in the cell too.
const level = (free, total) => (!free ? 'none' : free === total ? 'all' : free * 2 >= total ? 'most' : 'some');
const timing = slot => (slot.past ? 'over' : slot.started ? 'under way' : null);
const describe = (day, slot, total) => `${DAY_NAMES[day.day]} ${dayMonth(day.date)}, ${slot.period}, ${slot.startTime} to ${slot.endTime}: `
    + `${slot.free.length} of ${count(total, 'student', 'students')} free`
    + (slot.tutorsReady ? `, ${count(slot.tutorsReady, 'eligible tutor', 'eligible tutors')} available` : '')
    + (timing(slot) ? `, already ${timing(slot)}` : '');

/** Keyboard help for the grid as it is laid out now. */
export const gridHint = compact => (compact
    ? 'Up and down arrows move between periods, left and right change the day, and Enter shows who is free.'
    : 'Arrow keys move between periods; Enter shows who is free.');

/**
 * The week as weekday columns, each listing that day's own periods with how many
 * of the chosen students are free. One visible cell is in the tab order; arrow keys
 * move between periods and Enter or a click opens who is free. On a phone
 * (`compact`) only `shownDay` is visible, and left and right change the day.
 */
const FinderGrid = ({ week, slots, total, selectedId, shownDay, compact = false, onSelect, onShowDay }) => {
    const byId = new Map(slots.map(slot => [slot.id, slot]));
    const columns = week.days.map(day => (day.status === 'school' ? day.periods.map(period => byId.get(period.id)).filter(Boolean) : []));
    const rows = Math.max(1, ...columns.map(column => column.length));
    const buttons = useRef(new Map());
    const pendingFocus = useRef(null);
    const [focusId, setFocusId] = useState(null);
    const visible = id => Boolean(id && byId.has(id) && (!compact || byId.get(id).day === shownDay));
    const shownIndex = week.days.findIndex(day => day.day === shownDay);
    const tabStop = [focusId, selectedId].find(visible) || (compact ? columns[shownIndex]?.[0]?.id : columns.flat()[0]?.id);

    // Focus waits for the day to change on a phone, so it never lands on a hidden cell.
    useEffect(() => {
        if (!pendingFocus.current) return;
        const node = buttons.current.get(pendingFocus.current);
        pendingFocus.current = null;
        node?.focus();
    });

    const cellAt = (dayIndex, row) => {
        const column = columns[dayIndex] || [];
        return column.length ? column[Math.min(Math.max(row, 0), column.length - 1)] : null;
    };
    const onKeyDown = (dayIndex, row) => event => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        let target = null;
        if (step) {
            // Skip days with no periods: holidays, closed days, weekends of the term.
            for (let next = dayIndex + step; next >= 0 && next < columns.length && !target; next += step) target = cellAt(next, row);
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            const next = row + (event.key === 'ArrowUp' ? -1 : 1);
            target = next >= 0 && next < columns[dayIndex].length ? columns[dayIndex][next] : null;
        } else if (event.key === 'Home' || event.key === 'End') {
            target = cellAt(dayIndex, event.key === 'Home' ? 0 : Infinity);
        } else return;
        event.preventDefault();
        if (!target) return;
        setFocusId(target.id);
        if (compact && target.day !== shownDay) {
            pendingFocus.current = target.id;
            onShowDay(target.day);
        } else buttons.current.get(target.id)?.focus();
    };
    // Rows are period positions; name one by its period when every school day agrees.
    const rowName = row => {
        const labels = [...new Set(columns.filter(column => column.length).map(column => column[row]?.period))];
        return labels.length === 1 && labels[0] ? labels[0] : `Period ${row + 1} of the day`;
    };

    return (
        <table role="grid" aria-label={`Students free each period, ${week.weekStart} to ${week.weekEnd}`} className={styles.grid}>
            <thead>
                <tr>
                    <th scope="col" className={styles.rowHead}>Period</th>
                    {week.days.map(day => (
                        <th key={day.day} scope="col" className={day.day === shownDay ? undefined : styles.otherDay}>
                            {DAY_NAMES[day.day]} <span className={styles.headDate}>{dayMonth(day.date)}</span>
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {Array.from({ length: rows }, (_, row) => (
                    <tr key={row}>
                        <th scope="row" className={styles.rowHead}>{rowName(row)}</th>
                        {week.days.map((day, dayIndex) => {
                            const otherDay = day.day === shownDay ? '' : styles.otherDay;
                            const slot = columns[dayIndex][row];
                            if (!slot) {
                                return <td key={day.day} className={`${styles.emptyCell} ${otherDay}`}>
                                    {row === 0 && dayNote(day) && <span className={styles.dayNote}>{dayNote(day)}</span>}
                                </td>;
                            }
                            const isSelected = slot.id === selectedId;
                            return (
                                <td key={day.day} aria-selected={isSelected} className={otherDay}>
                                    <button type="button" ref={node => { if (node) buttons.current.set(slot.id, node); else buttons.current.delete(slot.id); }}
                                        tabIndex={slot.id === tabStop ? 0 : -1} data-level={level(slot.free.length, total)} data-selected={isSelected || undefined}
                                        data-started={slot.started || undefined} className={styles.cell} aria-label={describe(day, slot, total)}
                                        onFocus={() => setFocusId(slot.id)} onClick={() => onSelect(slot.id)} onKeyDown={onKeyDown(dayIndex, row)}>
                                        <span className={styles.cellPeriod}>{slot.period}</span>
                                        <span className={styles.cellTime}>{slot.startTime}–{slot.endTime}</span>
                                        <span className={styles.cellCount}><strong>{slot.free.length}</strong> of {total} free</span>
                                        {timing(slot) ? <span className={styles.cellPast}>{slot.past ? 'Past' : 'In progress'}</span>
                                            : slot.tutorsReady > 0 && <span className={styles.cellTutors}>{count(slot.tutorsReady, 'tutor', 'tutors')}</span>}
                                    </button>
                                </td>
                            );
                        })}
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

export default FinderGrid;
