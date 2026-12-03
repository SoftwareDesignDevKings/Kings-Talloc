'use client';

import React, { useState } from 'react';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import { DatePicker } from '@/components/untitled/date-picker';
import { cleanCalendar } from '@/lib/schools/schoolValidation';
import { fromIsoDate, toIsoDate } from './schoolFormat';
import styles from '@/styles/schoolsAdmin.module.css';

const TERMS = [1, 2, 3, 4];

/** Create or edit a named set of term dates. Terms not yet announced can stay blank. */
const CalendarEditor = ({ calendar, onSave, onCancel }) => {
    const [name, setName] = useState(calendar?.name || '');
    const [year, setYear] = useState(String(calendar?.year ?? new Date().getFullYear()));
    const [terms, setTerms] = useState(() => TERMS.map(term => {
        const saved = calendar?.terms?.find(item => item.term === term);
        return { start: fromIsoDate(saved?.start), end: fromIsoDate(saved?.end) };
    }));
    const [pendingDates, setPendingDates] = useState({});
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const setTerm = (index, field, value) => setTerms(previous => previous.map((term, i) => (i === index ? { ...term, [field]: value } : term)));

    const submit = async event => {
        event.preventDefault();
        setError('');
        try {
            if (Object.values(pendingDates).some(Boolean)) throw new Error('Finish typing each date as DD/MM/YYYY, or clear it.');
            const incomplete = terms.findIndex(term => !term.start !== !term.end);
            if (incomplete >= 0) throw new Error(`Term ${incomplete + 1} needs both a start and an end date, or neither.`);
            const value = cleanCalendar({
                name, year: /^\d+$/.test(year.trim()) ? Number(year) : year,
                terms: terms.map((term, index) => ({ term: index + 1, start: toIsoDate(term.start), end: toIsoDate(term.end) })).filter(term => term.start),
            });
            setSaving(true);
            await onSave(value);
        } catch (failure) {
            setError(failure.message);
            setSaving(false);
        }
    };

    return (
        <form className={styles.editor} onSubmit={submit} aria-labelledby="calendarEditorHeading" noValidate>
            <div className={styles.editorHeader}>
                <h3 id="calendarEditorHeading">{calendar ? `Edit ${calendar.name}` : 'New term calendar'}</h3>
                <p className={styles.hint}>Several schools can share one calendar. Leave a term blank until its dates are known.</p>
            </div>
            <div className={styles.fieldRow}>
                <Input label="Calendar name" size="md" value={name} onChange={setName} maxLength={120} isRequired hideRequiredIndicator
                    placeholder="e.g. NSW public schools 2027" className={styles.grow} />
                <Input label="Year" size="md" value={year} onChange={setYear} inputMode="numeric" maxLength={4} isRequired hideRequiredIndicator
                    className={styles.yearField} />
            </div>
            <fieldset className={styles.fieldset}>
                <legend>Term dates</legend>
                <div className={styles.termGrid}>
                    {terms.map((term, index) => (
                        <div key={index} className={styles.termRow} role="group" aria-label={`Term ${index + 1}`}>
                            <span className={styles.termName} aria-hidden="true">Term {index + 1}</span>
                            {['start', 'end'].map(field => (
                                <div key={field} className={styles.dateField}>
                                    <DatePicker id={`calendar-term-${index + 1}-${field}`} label={`Term ${index + 1} ${field === 'start' ? 'starts' : 'ends'}`}
                                        value={term[field]} onChange={value => setTerm(index, field, value)}
                                        onDraftValidityChange={valid => setPendingDates(previous => ({ ...previous, [`${index}-${field}`]: !valid }))} />
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            </fieldset>
            {error && <p className={styles.formError} role="alert">{error}</p>}
            <div className={styles.editorActions}>
                <Button color="secondary" size="sm" onPress={onCancel} isDisabled={saving}>Cancel</Button>
                <Button type="submit" color="primary" size="sm" isLoading={saving} showTextWhileLoading>
                    {calendar ? 'Save calendar' : 'Create calendar'}
                </Button>
            </div>
        </form>
    );
};

export default CalendarEditor;
