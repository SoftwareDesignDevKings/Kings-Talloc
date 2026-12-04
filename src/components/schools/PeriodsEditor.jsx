'use client';

import React from 'react';
import { Plus, Trash01 } from '@untitledui/icons';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import styles from '@/styles/schoolsAdmin.module.css';

let nextRowKey = 0;
export const periodRows = periods => (periods || []).map(period => ({ ...period, key: `period-${++nextRowKey}` }));
export const rowsToPeriods = rows => rows.map(({ label, start, end }) => ({ label, start, end }));

const addMinutes = (time, minutes) => {
    const [hour, minute] = time.split(':').map(Number);
    const total = Math.min(hour * 60 + minute + minutes, 23 * 60 + 59);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** One day's periods. Each row's labels double as column headings on wide screens. */
const PeriodsEditor = ({ dayLabel, rows, onChange }) => {
    const update = (key, field, value) => onChange(rows.map(row => (row.key === key ? { ...row, [field]: value } : row)));
    const add = () => {
        // A new period follows the last one, so a day can be typed in order.
        const start = rows.length && /^\d{2}:\d{2}$/.test(rows[rows.length - 1].end) ? rows[rows.length - 1].end : '09:00';
        onChange([...rows, ...periodRows([{ label: `Period ${rows.length + 1}`, start, end: addMinutes(start, 60) }])]);
    };
    return (
        <div className={styles.periods}>
            {rows.length === 0 && <p className={styles.hint}>No periods yet.</p>}
            {rows.map((row, index) => (
                <div key={row.key} className={styles.periodRow}>
                    <Input label={<>Period<span className="visually-hidden"> {index + 1} name, {dayLabel}</span></>} size="sm"
                        value={row.label} onChange={value => update(row.key, 'label', value)} maxLength={40} className={styles.periodLabel} />
                    <Input label={<>Starts<span className="visually-hidden"> (period {index + 1}, {dayLabel})</span></>} size="sm"
                        type="time" value={row.start} onChange={value => update(row.key, 'start', value)} />
                    <Input label={<>Ends<span className="visually-hidden"> (period {index + 1}, {dayLabel})</span></>} size="sm"
                        type="time" value={row.end} onChange={value => update(row.key, 'end', value)} />
                    <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} className={styles.iconButton}
                        aria-label={`Remove ${row.label || `period ${index + 1}`} from ${dayLabel}`}
                        onPress={() => onChange(rows.filter(item => item.key !== row.key))} />
                </div>
            ))}
            <div>
                <Button color="secondary" size="sm" iconLeading={Plus} onPress={add}>Add period</Button>
            </div>
        </div>
    );
};

export default PeriodsEditor;
