'use client';

import React, { useEffect, useRef } from 'react';
import { CheckCircle, MinusCircle } from '@untitledui/icons';
import { WEEKDAYS } from '@/lib/schools/schoolCalendar';
import { entryKey, periodsForWeekday } from '@/lib/schools/studentTimetable';
import { DAY_NAMES, KIND_LABELS, KIND_OPTIONS } from './timetableFormat';
import styles from '@/styles/timetables.module.css';

const describe = (week, day, period, entry, uploaded) => `Week ${week}, ${DAY_NAMES[day]}, ${period.label}, ${period.start} to ${period.end}: `
    + (entry ? `${KIND_LABELS[entry.kind]}${entry.label ? `, ${entry.label}` : ''}${uploaded ? ', from file, not saved' : ''}` : 'not entered');

/**
 * One week as weekday columns, each listing that day's own periods. One cell is in
 * the tab order; arrow keys move, S, T and C set a kind and Delete clears. Cells
 * filled from an uploaded file and not yet saved are marked in words, not colour alone.
 */
const TimetableGrid = ({ week, school, cells, fromUpload, selected, phoneDay, hintId, onSelect, onActivate, onSetKind }) => {
    const periods = Object.fromEntries(WEEKDAYS.map(day => [day, periodsForWeekday(school, day)]));
    const rows = Math.max(0, ...WEEKDAYS.map(day => periods[day].length));
    const buttons = useRef(new Map());
    const focusPending = useRef(false);
    const selectedHere = selected?.week === week ? selected : null;
    const firstDay = WEEKDAYS.find(day => periods[day].length);
    const tabStop = selectedHere ? `${selectedHere.day}|${selectedHere.period}` : firstDay ? `${firstDay}|${periods[firstDay][0].label}` : null;

    // Focus follows the selection only when the keyboard moved it.
    useEffect(() => {
        if (!focusPending.current || !selectedHere) return;
        focusPending.current = false;
        buttons.current.get(`${selectedHere.day}|${selectedHere.period}`)?.focus();
    }, [selectedHere]);

    const cellAt = (dayIndex, row) => {
        const day = WEEKDAYS[dayIndex];
        const list = periods[day] || [];
        if (!list.length) return null;
        return { week, day, period: list[Math.min(Math.max(row, 0), list.length - 1)].label };
    };
    const move = (dayIndex, row, event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        let target = null;
        if (step) {
            // Skip any weekday that has no periods.
            for (let next = dayIndex + step; next >= 0 && next < WEEKDAYS.length && !target; next += step) target = cellAt(next, row);
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            const next = row + (event.key === 'ArrowUp' ? -1 : 1);
            target = next >= 0 && next < periods[WEEKDAYS[dayIndex]].length ? cellAt(dayIndex, next) : null;
        } else if (event.key === 'Home' || event.key === 'End') {
            target = cellAt(dayIndex, event.key === 'Home' ? 0 : Infinity);
        } else return false;
        event.preventDefault();
        if (target) {
            focusPending.current = true;
            onSelect(target);
        }
        return true;
    };
    const onKeyDown = (dayIndex, row, cell) => event => {
        if (event.ctrlKey || event.metaKey || event.altKey || move(dayIndex, row, event)) return;
        const kind = KIND_OPTIONS.find(option => option.key === event.key.toLowerCase());
        if (kind || event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            onSetKind(cell, kind ? kind.id : null);
        }
    };

    return (
        <table role="grid" aria-label={`Week ${week}`} aria-describedby={hintId} className={styles.grid}>
            <thead>
                <tr>{WEEKDAYS.map(day => (
                    <th key={day} scope="col" className={day === phoneDay ? undefined : styles.otherDay}>{DAY_NAMES[day]}</th>
                ))}</tr>
            </thead>
            <tbody>
                {Array.from({ length: rows }, (_, row) => (
                    <tr key={row}>
                        {WEEKDAYS.map((day, dayIndex) => {
                            const period = periods[day][row];
                            const otherDay = day === phoneDay ? '' : styles.otherDay;
                            if (!period) return <td key={day} className={`${styles.emptyCell} ${otherDay}`} />;
                            const cell = { week, day, period: period.label };
                            const entry = cells[entryKey(cell)];
                            const id = `${day}|${period.label}`;
                            const isSelected = selectedHere?.day === day && selectedHere?.period === period.label;
                            const uploaded = Boolean(entry && fromUpload?.has(entryKey(cell)));
                            return (
                                <td key={day} aria-selected={isSelected} className={otherDay}>
                                    <button type="button" ref={node => { if (node) buttons.current.set(id, node); else buttons.current.delete(id); }}
                                        tabIndex={id === tabStop ? 0 : -1} data-kind={entry?.kind || 'unset'} data-selected={isSelected || undefined}
                                        data-uploaded={uploaded || undefined} className={styles.cell} aria-label={describe(week, day, period, entry, uploaded)}
                                        onClick={() => onActivate(cell)} onKeyDown={onKeyDown(dayIndex, row, cell)}>
                                        <span className={styles.cellPeriod}>{period.label}</span>
                                        <span className={styles.cellTime}>{period.start}–{period.end}</span>
                                        <span className={styles.cellKind}>
                                            {entry && (entry.kind === 'class' ? <MinusCircle aria-hidden="true" /> : <CheckCircle aria-hidden="true" />)}
                                            {entry ? KIND_LABELS[entry.kind] : 'Not entered'}
                                        </span>
                                        {entry?.label && <span className={styles.cellLabel}>{entry.label}</span>}
                                        {uploaded && <span className={styles.cellUpload}>From file</span>}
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

export default TimetableGrid;
