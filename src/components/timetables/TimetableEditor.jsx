'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Copy01, Eraser, Trash01 } from '@untitledui/icons';
import { Badge } from '@/components/untitled/badge';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import { DatePicker } from '@/components/untitled/date-picker';
import { RadioButton, RadioGroup } from '@/components/untitled/radio-buttons';
import { Tabs } from '@/components/untitled/tabs';
import { WEEK_LETTERS, WEEKDAYS } from '@/lib/schools/schoolCalendar';
import { entryKey, periodsForWeekday, rangesOverlap, staleEntries } from '@/lib/schools/studentTimetable';
import { TIMETABLE_LIMITS, cleanTimetable } from '@/lib/schools/timetableValidation';
import { formatDisplayDateTime } from '@/utils/displayDate';
import { fromIsoDate, toIsoDate } from '@/components/schools/schoolFormat';
import TimetableGrid from './TimetableGrid';
import TimetableUpload from './TimetableUpload';
import { sameEntry } from './uploadFill';
import { DAY_NAMES, DAY_SHORT, KIND_LABELS, KIND_OPTIONS, STATUS_BADGES, defaultRange, formatRange, rangePresets } from './timetableFormat';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/timetables.module.css';

const BRUSHES = [{ id: 'select', label: 'Only select' }, ...KIND_OPTIONS.map(kind => ({ id: kind.id, label: `Set ${kind.label}` })), { id: 'clear', label: 'Clear' }];
const toCells = entries => Object.fromEntries((entries || []).map(entry => [entryKey(entry), entry]));
// Compares what a person can change, whatever order the cells were edited in.
const snapshot = (cells, range) => JSON.stringify([Object.keys(cells).sort().map(key => [key, cells[key].kind, cells[key].label || '']), range.validFrom, range.validTo]);

/**
 * Enter or check one student's Week A/B timetable at their school. Opens any saved
 * timetable, or an unsaved one passed in (such as an imported draft), and hands the
 * cleaned value to onSave with the chosen status. Periods can also be filled from an
 * uploaded file of this student's timetable, as unsaved changes marked until they are saved.
 */
const TimetableEditor = ({ school, calendar, timetable, otherTimetables = [], today, studentName, onSave, onDelete, onReload, onDirtyChange }) => {
    const [cells, setCells] = useState(() => toCells(timetable?.entries));
    const [range, setRange] = useState(() => (timetable?.validFrom ? { validFrom: timetable.validFrom, validTo: timetable.validTo } : defaultRange(calendar, today)));
    const [baseline] = useState(() => snapshot(cells, range));
    const [pendingDates, setPendingDates] = useState({});
    const [week, setWeek] = useState('A');
    const [selected, setSelected] = useState(null);
    const [phoneDay, setPhoneDay] = useState(WEEKDAYS[0]);
    const [brush, setBrush] = useState('select');
    const [saving, setSaving] = useState(null);
    const [readingFile, setReadingFile] = useState(false);
    const [error, setError] = useState('');
    const [conflict, setConflict] = useState(false);
    // What the file put in each cell. A cell stays marked while it still holds that.
    const [filled, setFilled] = useState(() => new Map());
    // Nothing changes while a save or delete is in flight, so no edit is lost when the saved version replaces this one.
    const busy = useRef(false);
    const editCells = updater => { if (!busy.current) setCells(updater); };
    const editRange = updater => { if (!busy.current) setRange(updater); };
    const hintId = useId();

    // A saved timetable is dirty once it differs; an unsaved one as soon as it holds anything.
    const dirty = timetable?.id ? snapshot(cells, range) !== baseline : Object.keys(cells).length > 0;
    useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

    const hasPeriods = WEEKDAYS.some(day => periodsForWeekday(school, day).length);
    const stale = staleEntries({ entries: Object.values(cells) }, school);
    const staleKeys = new Set(stale.map(entryKey));
    const cellsIn = letter => WEEKDAYS.flatMap(day => periodsForWeekday(school, day).map(period => ({ week: letter, day, period: period.label })));
    const unsetIn = letter => cellsIn(letter).filter(cell => !cells[entryKey(cell)]).length;
    const unset = WEEK_LETTERS.reduce((total, letter) => total + unsetIn(letter), 0);
    const presets = rangePresets(calendar, today);
    const selectedCell = selected?.week === week ? selected : null;
    const selectedEntry = selectedCell ? cells[entryKey(selectedCell)] : null;
    const selectedPeriod = selectedCell && periodsForWeekday(school, selectedCell.day).find(period => period.label === selectedCell.period);
    const fromUpload = new Set([...filled].filter(([key, entry]) => sameEntry(cells[key], entry)).map(([key]) => key));

    const setKind = (cell, kind) => editCells(previous => {
        const key = entryKey(cell);
        const next = { ...previous };
        if (!kind) delete next[key];
        // A changed kind keeps the label, so "Enterprise Computing" can move from class to tutored.
        else next[key] = { week: cell.week, day: cell.day, period: cell.period, kind, ...(previous[key]?.label && { label: previous[key].label }) };
        return next;
    });
    const setLabel = (cell, label) => editCells(previous => {
        const key = entryKey(cell);
        return previous[key] ? { ...previous, [key]: { ...previous[key], label } } : previous;
    });
    const select = cell => { setSelected(cell); setPhoneDay(cell.day); };
    const activate = cell => {
        select(cell);
        if (brush !== 'select') setKind(cell, brush === 'clear' ? null : brush);
    };
    const showDay = day => {
        setPhoneDay(day);
        const first = periodsForWeekday(school, day)[0];
        if (first) setSelected({ week, day, period: first.label });
    };

    const copyAToB = () => {
        if (Object.values(cells).some(entry => entry.week === 'B') && !window.confirm('Replace everything in Week B with a copy of Week A?')) return;
        if (busy.current) return;
        editCells(previous => toCells([
            ...Object.values(previous).filter(entry => entry.week === 'A'),
            ...Object.values(previous).filter(entry => entry.week === 'A').map(entry => ({ ...entry, week: 'B' })),
        ]));
        // Copies of cells the file filled are still the file's, so they stay marked for checking.
        const copied = Object.values(cells).filter(entry => entry.week === 'A' && fromUpload.has(entryKey(entry))).map(entry => ({ ...entry, week: 'B' }));
        setFilled(previous => new Map([...previous, ...copied.map(entry => [entryKey(entry), entry])]));
        setWeek('B');
    };
    const fillClass = letter => editCells(previous => ({
        ...previous,
        ...Object.fromEntries(cellsIn(letter).filter(cell => !previous[entryKey(cell)]).map(cell => [entryKey(cell), { ...cell, kind: 'class' }])),
    }));
    const clearWeek = letter => {
        if (!window.confirm(`Clear every period in Week ${letter}? They will show as not entered.`)) return;
        editCells(previous => toCells(Object.values(previous).filter(entry => entry.week !== letter)));
    };
    // Fills from the file, keeping anything entered unless staff chose to replace it. Returns how many were filled.
    const applyUpload = (entries, replace) => {
        if (busy.current) return 0;
        const changes = entries.filter(entry => (replace ? !sameEntry(cells[entryKey(entry)], entry) : !cells[entryKey(entry)]));
        setCells(previous => ({ ...previous, ...Object.fromEntries(changes.map(entry => [entryKey(entry), entry])) }));
        setFilled(previous => new Map([...previous, ...changes.map(entry => [entryKey(entry), entry])]));
        return changes.length;
    };
    const removeStale = () => editCells(previous => toCells(Object.values(previous).filter(entry => !staleKeys.has(entryKey(entry)))));

    const run = async (action, task) => {
        setError('');
        setConflict(false);
        busy.current = true;
        setSaving(action);
        try {
            await task();
        } catch (failure) {
            setError(failure.message);
            setConflict(failure.code === 'stale');
        } finally {
            busy.current = false;
            setSaving(null);
        }
    };
    const save = status => run(status, async () => {
        if (Object.values(pendingDates).some(Boolean)) throw new Error('Finish typing each date as DD/MM/YYYY, or clear it.');
        if (!range.validFrom || !range.validTo) throw new Error('Choose the dates this timetable applies from and to.');
        if (stale.length) throw new Error('Remove the periods this school no longer has before saving.');
        // A save that includes anything still as the file filled it records the upload.
        const source = fromUpload.size ? 'upload' : timetable?.source;
        const value = cleanTimetable({ schoolId: school.id, ...range, status, source, entries: Object.values(cells) });
        // The server checks this too; checking here explains it before a round trip.
        const clash = otherTimetables.find(item => item.id !== timetable?.id && rangesOverlap(item, value));
        if (clash) throw new Error(`These dates overlap this student's other timetable for ${formatRange(clash)}. Change the dates of one of them.`);
        await onSave(value);
    });
    const remove = () => run('delete', onDelete);

    const status = timetable?.id ? STATUS_BADGES[timetable.status] : { label: 'Not saved yet', color: 'gray' };
    const movedSchool = timetable?.schoolId && timetable.schoolId !== school.id;

    return (
        <fieldset className={styles.editorBody} disabled={Boolean(saving)} aria-busy={Boolean(saving)}>
            <div className={styles.statusLine}>
                <Badge color={status.color} size="sm">{status.label}</Badge>
                {timetable?.status === 'confirmed' && timetable.confirmedAt && (
                    <span className={shared.hint}>Confirmed by {timetable.confirmedByEmail} on {formatDisplayDateTime(timetable.confirmedAt)}</span>
                )}
                {timetable?.updatedAt && <span className={shared.hint}>Last saved by {timetable.updatedByEmail} on {formatDisplayDateTime(timetable.updatedAt)}</span>}
                {timetable?.source === 'upload' && <span className={shared.hint}>Filled from an uploaded file</span>}
            </div>
            <p className={styles.notice}>
                <strong>Periods left as “Not entered” are never treated as free.</strong> Only Study and Tutored periods in a confirmed timetable count as available.
            </p>
            {movedSchool && (
                <p className={styles.warning} role="note">
                    <AlertTriangle aria-hidden="true" /> This timetable was entered for another school. Saving it moves it to {school.name}, using its bell times.
                </p>
            )}

            <fieldset className={shared.fieldset}>
                <legend>Applies</legend>
                <div className={styles.rangeRow}>
                    {['validFrom', 'validTo'].map(field => (
                        <div key={field} className={shared.dateField}>
                            <DatePicker id={`timetable-${field}`} label={field === 'validFrom' ? 'From' : 'To'} value={fromIsoDate(range[field])}
                                onChange={date => editRange(previous => ({ ...previous, [field]: toIsoDate(date) }))}
                                onDraftValidityChange={valid => setPendingDates(previous => ({ ...previous, [field]: !valid }))} />
                        </div>
                    ))}
                </div>
                {presets.length > 0 ? (
                    <div className={styles.presets} role="group" aria-label="Date presets from the term calendar">
                        {presets.map(preset => (
                            <Button key={preset.id} color="secondary" size="sm" aria-label={`${preset.label}, ${formatRange(preset)}`}
                                onPress={() => editRange({ validFrom: preset.validFrom, validTo: preset.validTo })}>{preset.label}</Button>
                        ))}
                    </div>
                ) : <p className={shared.hint}>This school&apos;s term calendar has no term dates, so enter the dates by hand.</p>}
                {otherTimetables.length > 0 && (
                    <p className={shared.hint}>Must not overlap this student&apos;s other {otherTimetables.length === 1 ? 'timetable' : 'timetables'}: {otherTimetables.map(formatRange).join('; ')}.</p>
                )}
            </fieldset>

            {hasPeriods && (
                <TimetableUpload school={school} studentName={studentName} cells={cells} disabled={Boolean(saving)} onApply={applyUpload} onReadingChange={setReadingFile} />
            )}

            <fieldset className={shared.fieldset}>
                <legend>Periods</legend>
                {!hasPeriods ? (
                    <p className={shared.hint}>{school.name} has no bell times yet. An admin can add them in Schools &amp; Terms.</p>
                ) : (
                    <Tabs selectedKey={week} onSelectionChange={setWeek}>
                        <Tabs.List type="underline" size="sm" aria-label="Week" className={shared.tabList}>
                            {WEEK_LETTERS.map(letter => (
                                <Tabs.Item key={letter} id={letter}>{`Week ${letter} `}<span className={styles.tabCount}>{unsetIn(letter) ? `${unsetIn(letter)} not entered` : 'All entered'}</span></Tabs.Item>
                            ))}
                        </Tabs.List>
                        {WEEK_LETTERS.map(letter => (
                            <Tabs.Panel key={letter} id={letter} className={styles.weekPanel}>
                                <div className={styles.actions} role="group" aria-label={`Week ${letter} actions`}>
                                    <Button color="secondary" size="sm" iconLeading={Copy01} onPress={copyAToB}>Copy Week A to Week B</Button>
                                    <Button color="secondary" size="sm" onPress={() => fillClass(letter)} isDisabled={!unsetIn(letter)}>Set unset periods to Class</Button>
                                    <Button color="secondary" size="sm" iconLeading={Eraser} onPress={() => clearWeek(letter)}
                                        isDisabled={!Object.values(cells).some(entry => entry.week === letter)}>Clear Week {letter}</Button>
                                </div>
                                <RadioGroup aria-label="Clicking a period" value={brush} onChange={setBrush} orientation="horizontal" className={styles.brushes}>
                                    <span className={styles.brushLabel} aria-hidden="true">Clicking a period:</span>
                                    {BRUSHES.map(option => <RadioButton key={option.id} value={option.id} label={option.label} />)}
                                </RadioGroup>
                                <p id={hintId} className={shared.hint}>Arrow keys move between periods. Press S for Study, T for Tutored, C for Class, Delete to clear.</p>
                                <div className={styles.dayPicker} role="group" aria-label="Day">
                                    {WEEKDAYS.map(day => (
                                        <button key={day} type="button" aria-pressed={phoneDay === day} aria-label={DAY_NAMES[day]}
                                            className={styles.dayButton} onClick={() => showDay(day)}>{DAY_SHORT[day]}</button>
                                    ))}
                                </div>
                                <div className={styles.workArea}>
                                    <div className={styles.gridRegion}>
                                        <TimetableGrid week={letter} school={school} cells={cells} fromUpload={fromUpload} selected={selected} phoneDay={phoneDay} hintId={hintId}
                                            onSelect={select} onActivate={activate} onSetKind={(cell, kind) => { select(cell); setKind(cell, kind); }} />
                                    </div>
                                    <div className={styles.cellPanel} aria-label="Selected period" role="region">
                                        {!selectedCell || !selectedPeriod ? <p className={shared.hint}>Choose a period to set what the student has then.</p> : <>
                                            <h4>{`Week ${selectedCell.week}, ${DAY_NAMES[selectedCell.day]}`}</h4>
                                            <p className={styles.cellPanelPeriod}>{selectedPeriod.label} <span>{selectedPeriod.start}–{selectedPeriod.end}</span></p>
                                            <RadioGroup aria-label={`${selectedPeriod.label} is`} value={selectedEntry?.kind || 'unset'}
                                                onChange={value => setKind(selectedCell, value === 'unset' ? null : value)} className={styles.kindOptions}>
                                                <RadioButton value="unset" label="Not entered" hint="Not treated as free." />
                                                {KIND_OPTIONS.map(kind => <RadioButton key={kind.id} value={kind.id} label={`${kind.label} (${kind.key.toUpperCase()})`} hint={kind.hint} />)}
                                            </RadioGroup>
                                            <Input label="Label (optional)" size="sm" value={selectedEntry?.label || ''} isDisabled={!selectedEntry}
                                                maxLength={TIMETABLE_LIMITS.label} placeholder="e.g. Maths Adv"
                                                hint={selectedEntry ? 'As written on the timetable.' : 'Choose what this period is first.'}
                                                onChange={value => setLabel(selectedCell, value)} />
                                        </>}
                                    </div>
                                </div>
                            </Tabs.Panel>
                        ))}
                    </Tabs>
                )}
            </fieldset>

            {stale.length > 0 && (
                <div className={styles.warning} role="alert">
                    <p><AlertTriangle aria-hidden="true" /> {stale.length === 1 ? 'One entry is for a period' : `${stale.length} entries are for periods`} {school.name} no longer has on that day:</p>
                    <ul>{stale.map(entry => (
                        <li key={entryKey(entry)}>Week {entry.week}, {DAY_NAMES[entry.day]}, {entry.period}: {KIND_LABELS[entry.kind]}{entry.label ? ` (${entry.label})` : ''}</li>
                    ))}</ul>
                    <Button color="secondary" size="sm" onPress={removeStale}>Remove {stale.length === 1 ? 'this entry' : 'these entries'}</Button>
                </div>
            )}

            {error && <div className={shared.formError} role="alert">
                <p className={styles.errorText}>{error}</p>
                {conflict && onReload && <Button color="secondary" size="sm" onPress={onReload}>Reload the saved version</Button>}
            </div>}
            <div className={styles.footer}>
                <p className={shared.hint} aria-live="polite">
                    {unset ? `${unset} ${unset === 1 ? 'period is' : 'periods are'} not entered and will not count as free.` : 'Every period is entered.'}
                    {fromUpload.size > 0 && ` ${fromUpload.size} ${fromUpload.size === 1 ? 'period shows' : 'periods show'} “From file”: check them before saving.`}
                    {timetable?.status === 'confirmed' && ' Saving as a draft stops this timetable counting until it is confirmed again.'}
                </p>
                <div className={shared.editorActions}>
                    {timetable?.id && <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} onPress={remove} isLoading={saving === 'delete'} isDisabled={Boolean(saving) || readingFile}>Delete timetable</Button>}
                    <Button color="secondary" size="sm" onPress={() => save('draft')} isLoading={saving === 'draft'} showTextWhileLoading isDisabled={Boolean(saving) || readingFile}>Save draft</Button>
                    <Button color="primary" size="sm" onPress={() => save('confirmed')} isLoading={saving === 'confirmed'} showTextWhileLoading isDisabled={Boolean(saving) || readingFile}>Confirm timetable</Button>
                </div>
            </div>
        </fieldset>
    );
};

export default TimetableEditor;
