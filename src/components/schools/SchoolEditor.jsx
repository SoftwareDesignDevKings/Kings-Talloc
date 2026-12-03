'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Trash01 } from '@untitledui/icons';
import { Badge } from '@/components/untitled/badge';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import { Select } from '@/components/untitled/select';
import { Toggle } from '@/components/untitled/toggle';
import { DatePicker } from '@/components/untitled/date-picker';
import { WEEKDAYS, weekStartOf } from '@/lib/schools/schoolCalendar';
import { cleanSchool } from '@/lib/schools/schoolValidation';
import { formatDisplayDate } from '@/utils/displayDate';
import PeriodsEditor, { periodRows, rowsToPeriods } from './PeriodsEditor';
import { describeWeek, formatTermRange, fromIsoDate, toIsoDate } from './schoolFormat';
import styles from '@/styles/schoolsAdmin.module.css';

const LETTER_ITEMS = [{ id: 'A', label: 'Week A' }, { id: 'B', label: 'Week B' }, { id: 'none', label: 'Not set' }];
const DAY_NAMES = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };
let nextOverrideKey = 0;

/** Create or edit a school: its calendar, Week A/B rule and bell times. */
const SchoolEditor = ({ school, calendars, today, onSave, onCancel }) => {
    const [name, setName] = useState(school?.name || '');
    const [calendarId, setCalendarId] = useState(school?.calendarId || (calendars.length === 1 ? calendars[0].id : null));
    // Letters for other years stay as saved; the form edits the chosen calendar's year.
    const [letters, setLetters] = useState(() => Object.fromEntries((school?.firstWeekLetters || []).map(item => [`${item.year}-${item.term}`, item.letter])));
    const [overrides, setOverrides] = useState(() => Object.entries(school?.weekOverrides || {})
        .map(([weekStart, letter]) => ({ key: ++nextOverrideKey, date: fromIsoDate(weekStart), letter })));
    const [periods, setPeriods] = useState(() => periodRows(school?.bellTimes?.periods));
    const [weekdays, setWeekdays] = useState(() => Object.fromEntries(WEEKDAYS.map(day => [day, school?.bellTimes?.weekdays?.[day] ? periodRows(school.bellTimes.weekdays[day]) : null])));
    const [pendingDates, setPendingDates] = useState({});
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const calendar = calendars.find(item => item.id === calendarId);

    const draft = useMemo(() => ({
        name, calendarId,
        firstWeekLetters: Object.entries(letters).filter(([, letter]) => letter).map(([key, letter]) => {
            const [year, term] = key.split('-').map(Number);
            return { year, term, letter };
        }),
        weekOverrides: Object.fromEntries(overrides.filter(item => item.date).map(item => [weekStartOf(toIsoDate(item.date)), item.letter])),
        bellTimes: { periods: rowsToPeriods(periods), weekdays: Object.fromEntries(WEEKDAYS.filter(day => weekdays[day]).map(day => [day, rowsToPeriods(weekdays[day])])) },
    }), [name, calendarId, letters, overrides, periods, weekdays]);
    const preview = describeWeek(draft, calendar, today);

    const submit = async event => {
        event.preventDefault();
        setError('');
        try {
            if (Object.values(pendingDates).some(Boolean)) throw new Error('Finish typing each date as DD/MM/YYYY, or clear it.');
            if (overrides.some(item => !item.date)) throw new Error('Choose a date for each week override, or remove it.');
            const weeks = overrides.map(item => weekStartOf(toIsoDate(item.date)));
            const repeated = weeks.find((week, index) => weeks.indexOf(week) !== index);
            if (repeated) throw new Error(`Two overrides are for the week starting ${formatDisplayDate(repeated)}.`);
            const value = cleanSchool(draft);
            setSaving(true);
            await onSave(value);
        } catch (failure) {
            setError(failure.message);
            setSaving(false);
        }
    };

    const updateOverride = (key, changes) => setOverrides(previous => previous.map(item => (item.key === key ? { ...item, ...changes } : item)));

    return (
        <form className={styles.editor} onSubmit={submit} aria-labelledby="schoolEditorHeading" noValidate>
            <div className={styles.editorHeader}>
                <h3 id="schoolEditorHeading">{school ? `Edit ${school.name}` : 'New school'}</h3>
                <p className={styles.preview} aria-live="polite">
                    <span>This week:</span> <Badge color={preview.color} size="sm">{preview.label}</Badge> <span className={styles.hint}>{preview.detail}</span>
                </p>
            </div>
            <div className={styles.fieldRow}>
                <Input label="School name" size="md" value={name} onChange={setName} maxLength={120} isRequired hideRequiredIndicator className={styles.grow} />
                <Select label="Term calendar" size="md" placeholder="Choose a calendar" className={styles.grow}
                    selectedKey={calendarId} onSelectionChange={key => setCalendarId(key)}
                    items={calendars.map(item => ({ id: item.id, label: item.name, supportingText: String(item.year ?? '') }))}>
                    {item => <Select.Item id={item.id} label={item.label} supportingText={item.supportingText} />}
                </Select>
            </div>

            <fieldset className={styles.fieldset}>
                <legend>Week A/B</legend>
                <p className={styles.hint}>
                    Weeks run Monday to Sunday. The week a term starts in is week 1, and weeks alternate from there.
                </p>
                {!calendar ? <p className={styles.hint}>Choose a term calendar to set the first week of each term.</p>
                    : !calendar.terms.length ? <p className={styles.hint}>This calendar has no term dates yet.</p> : (
                        <div className={styles.letterGrid}>
                            {calendar.terms.map(term => {
                                const key = `${calendar.year}-${term.term}`;
                                return (
                                    <Select key={key} label={`Term ${term.term} week 1`} hint={formatTermRange(term)} size="sm"
                                        selectedKey={letters[key] || 'none'} items={LETTER_ITEMS}
                                        onSelectionChange={letter => setLetters(previous => ({ ...previous, [key]: letter === 'none' ? null : letter }))}>
                                        {item => <Select.Item id={item.id} label={item.label} />}
                                    </Select>
                                );
                            })}
                        </div>
                    )}
                <div className={styles.subsection}>
                    <h4>Week overrides</h4>
                    <p className={styles.hint}>For a week that breaks the pattern. Pick any day in the week; the override covers Monday to Sunday.</p>
                    {overrides.map((item, index) => (
                        <div key={item.key} className={styles.overrideRow}>
                            <div className={styles.dateField}>
                                <DatePicker id={`override-${item.key}`} label={`Override ${index + 1} week`} value={item.date}
                                    onChange={date => updateOverride(item.key, { date })}
                                    onDraftValidityChange={valid => setPendingDates(previous => ({ ...previous, [item.key]: !valid }))} />
                            </div>
                            <Select label={`Override ${index + 1} letter`} size="md" selectedKey={item.letter} items={LETTER_ITEMS.slice(0, 2)}
                                onSelectionChange={letter => updateOverride(item.key, { letter })} className={styles.letterSelect}>
                                {option => <Select.Item id={option.id} label={option.label} />}
                            </Select>
                            <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} className={styles.iconButton}
                                aria-label={`Remove override ${index + 1}`}
                                onPress={() => {
                                    setOverrides(previous => previous.filter(override => override.key !== item.key));
                                    setPendingDates(previous => ({ ...previous, [item.key]: false }));
                                }} />
                            {item.date && <span className={styles.hint}>Week starting {formatDisplayDate(weekStartOf(toIsoDate(item.date)))}</span>}
                        </div>
                    ))}
                    <div>
                        <Button color="secondary" size="sm" iconLeading={Plus}
                            onPress={() => setOverrides(previous => [...previous, { key: ++nextOverrideKey, date: null, letter: 'A' }])}>
                            Add override
                        </Button>
                    </div>
                </div>
            </fieldset>

            <fieldset className={styles.fieldset}>
                <legend>Bell times</legend>
                <p className={styles.hint}>The default day applies Monday to Friday unless a day has its own times.</p>
                <div className={styles.subsection}>
                    <h4>Default day</h4>
                    <PeriodsEditor dayLabel="Default day" rows={periods} onChange={setPeriods} />
                </div>
                {WEEKDAYS.map(day => (
                    <div key={day} className={styles.subsection}>
                        <Toggle label={`Different bell times on ${DAY_NAMES[day]}`} isSelected={Boolean(weekdays[day])}
                            onChange={selected => setWeekdays(previous => ({ ...previous, [day]: selected ? periodRows(rowsToPeriods(periods)) : null }))} />
                        {weekdays[day] && <PeriodsEditor dayLabel={DAY_NAMES[day]} rows={weekdays[day]}
                            onChange={rows => setWeekdays(previous => ({ ...previous, [day]: rows }))} />}
                    </div>
                ))}
            </fieldset>

            {error && <p className={styles.formError} role="alert">{error}</p>}
            <div className={styles.editorActions}>
                <Button color="secondary" size="sm" onPress={onCancel} isDisabled={saving}>Cancel</Button>
                <Button type="submit" color="primary" size="sm" isLoading={saving} showTextWhileLoading>
                    {school ? 'Save school' : 'Create school'}
                </Button>
            </div>
        </form>
    );
};

export default SchoolEditor;
