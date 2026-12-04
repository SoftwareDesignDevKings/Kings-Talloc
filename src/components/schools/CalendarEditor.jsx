'use client';

import React, { useState } from 'react';
import { Plus, Trash01 } from '@untitledui/icons';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import { DatePicker } from '@/components/untitled/date-picker';
import { SCHOOL_LIMITS, cleanCalendar } from '@/lib/schools/schoolValidation';
import { publicHolidaysInTerms } from '@/lib/schools/nswPublicHolidays';
import { fromIsoDate, toIsoDate } from './schoolFormat';
import styles from '@/styles/schoolsAdmin.module.css';

const TERMS = [1, 2, 3, 4];
let nextClosedKey = 0;
const closedRow = item => ({ key: ++nextClosedKey, date: fromIsoDate(item.date), label: item.label || '' });
const isoTerms = terms => terms.map((term, index) => ({ term: index + 1, start: toIsoDate(term.start), end: toIsoDate(term.end) }));
// The calendar's year is its first term's, so it can never disagree with the dates.
const yearOf = terms => terms.find(term => term.start)?.start.getFullYear() ?? null;
const datedTerms = terms => isoTerms(terms).filter(term => term.start && term.end);
const holidaysInTerms = terms => publicHolidaysInTerms(yearOf(terms), datedTerms(terms));
// Each added holiday goes in date order, before any row still waiting for a date.
const insertByDate = (rows, row) => {
    const at = rows.findIndex(item => !item.date || item.date > row.date);
    return at < 0 ? [...rows, row] : [...rows.slice(0, at), row, ...rows.slice(at)];
};
const withoutClosedDrafts = pending => Object.fromEntries(Object.entries(pending).filter(([key]) => !key.startsWith('closed-')));

/** Create or edit a named set of term dates. Terms not yet announced can stay blank. */
const CalendarEditor = ({ calendar, onSave, onCancel }) => {
    const [name, setName] = useState(calendar?.name || '');
    const [terms, setTerms] = useState(() => TERMS.map(term => {
        const saved = calendar?.terms?.find(item => item.term === term);
        return { start: fromIsoDate(saved?.start), end: fromIsoDate(saved?.end) };
    }));
    // Public holidays and other days shut during term; each row keeps a key so removing one never shifts another's date.
    const [closedDays, setClosedDays] = useState(() => (calendar?.closedDays || []).map(closedRow));
    // A new calendar's closed days follow its terms until staff change them; a saved one's never move on their own.
    const [followTerms, setFollowTerms] = useState(!calendar);
    // The count changes on every press, so a repeated message is still announced.
    const [holidayStatus, setHolidayStatus] = useState({ text: '', count: 0 });
    const [pendingDates, setPendingDates] = useState({});
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const announce = text => setHolidayStatus(previous => ({ text, count: previous.count + 1 }));
    const editClosedDays = change => {
        setFollowTerms(false);
        announce('');
        setClosedDays(change);
    };
    const updateClosedDay = (key, change) => editClosedDays(previous => previous.map(item => (item.key === key ? { ...item, ...change } : item)));
    const removeClosedDay = key => {
        editClosedDays(previous => previous.filter(item => item.key !== key));
        setPendingDates(({ [`closed-${key}`]: _removed, ...rest }) => rest);
    };
    // Half-typed text in a closed day is an edit too, so the list is never replaced under it.
    const setClosedDraft = (key, valid) => {
        if (!valid) setFollowTerms(false);
        setPendingDates(previous => ({ ...previous, [`closed-${key}`]: !valid }));
    };
    const setTerm = (index, field, value) => {
        const next = terms.map((term, i) => (i === index ? { ...term, [field]: value } : term));
        setTerms(next);
        announce('');
        if (!followTerms) return;
        setClosedDays(next.every(term => term.start && term.end) ? holidaysInTerms(next).map(closedRow) : []);
        setPendingDates(withoutClosedDrafts);
    };
    // Adds only the holidays in term not already listed, so pressing it again never duplicates one.
    const addHolidays = () => {
        const listed = new Set(closedDays.map(item => toIsoDate(item.date)));
        const missing = holidaysInTerms(terms).filter(item => !listed.has(item.date));
        if (!datedTerms(terms).length) announce('Enter term dates first.');
        else if (closedDays.length + missing.length > SCHOOL_LIMITS.closedDays) announce(`That would make more than ${SCHOOL_LIMITS.closedDays} closed days. Remove some first.`);
        else if (!missing.length) announce('None to add.');
        else {
            editClosedDays(previous => missing.map(closedRow).reduce(insertByDate, previous));
            announce(`${missing.length} added.`);
        }
    };
    const year = yearOf(terms);
    const yearChange = calendar && year && year !== calendar.year
        ? `Year changes from ${calendar.year} to ${year}. Check each school's Week A/B letters.` : '';

    const submit = async event => {
        event.preventDefault();
        setError('');
        try {
            // Only fields still on screen count; a removed row's half-typed date is gone with it.
            const fields = new Set([...TERMS.flatMap((_, i) => [`${i}-start`, `${i}-end`]), ...closedDays.map(item => `closed-${item.key}`)]);
            if (Object.entries(pendingDates).some(([key, pending]) => pending && fields.has(key))) throw new Error('Finish typing each date as DD/MM/YYYY, or clear it.');
            const incomplete = terms.findIndex(term => !term.start !== !term.end);
            if (incomplete >= 0) throw new Error(`Term ${incomplete + 1} needs both a start and an end date, or neither.`);
            // Checked here, as the validator would blame a Year field that is no longer on screen.
            const outOfRange = terms.findIndex(term => [term.start, term.end].some(date => date && (date.getFullYear() < 2000 || date.getFullYear() > 2100)));
            if (outOfRange >= 0) throw new Error(`Term ${outOfRange + 1} dates must be between 2000 and 2100.`);
            const undated = closedDays.findIndex(item => !item.date);
            if (undated >= 0) throw new Error(`Closed day ${undated + 1} needs a date, or remove it.`);
            if (!year) throw new Error('Enter the dates of at least one term.');
            const value = cleanCalendar({
                name, year,
                terms: isoTerms(terms).filter(term => term.start),
                closedDays: closedDays.map(item => ({ date: toIsoDate(item.date), label: item.label })),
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
            </div>
            <div className={styles.fieldRow}>
                <Input label="Calendar name" size="md" value={name} onChange={setName} maxLength={120} isRequired hideRequiredIndicator
                    placeholder="e.g. NSW public schools 2027" className={styles.grow} />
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
                {calendar && <p className={styles.hint} aria-live="polite">{yearChange}</p>}
            </fieldset>
            <fieldset className={styles.fieldset}>
                <legend>Closed days</legend>
                <p className={styles.hint}>Public holidays and other days in term with no lessons, such as the King&apos;s Birthday. Nobody is treated as free on them; week numbers and Week A/B carry on as usual.</p>
                {closedDays.map((item, index) => (
                    <div key={item.key} className={styles.overrideRow} role="group" aria-label={`Closed day ${index + 1}`}>
                        <div className={styles.dateField}>
                            <DatePicker id={`closed-${item.key}`} label={`Closed day ${index + 1} date`} value={item.date}
                                onChange={date => updateClosedDay(item.key, { date })}
                                onDraftValidityChange={valid => setClosedDraft(item.key, valid)} />
                        </div>
                        <Input label={`Closed day ${index + 1} name`} size="md" value={item.label} onChange={label => updateClosedDay(item.key, { label })}
                            maxLength={SCHOOL_LIMITS.closedDayLabel} placeholder="e.g. King's Birthday" className={styles.grow} />
                        <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} className={styles.iconButton}
                            aria-label={`Remove closed day ${index + 1}`} onPress={() => removeClosedDay(item.key)} />
                    </div>
                ))}
                <div className={styles.buttonRow}>
                    <Button color="secondary" size="sm" iconLeading={Plus} isDisabled={closedDays.length >= SCHOOL_LIMITS.closedDays}
                        onPress={() => editClosedDays(previous => [...previous, closedRow({ date: null })])}>Add closed day</Button>
                    <Button color="secondary" size="sm" iconLeading={Plus} onPress={addHolidays}>Add NSW public holidays</Button>
                    <span className={styles.hint} role="status">{holidayStatus.text}{holidayStatus.text && holidayStatus.count % 2 ? '\u00a0' : ''}</span>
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
