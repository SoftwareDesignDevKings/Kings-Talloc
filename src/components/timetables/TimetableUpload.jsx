'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Upload01 } from '@untitledui/icons';
import { Button } from '@/components/untitled/button';
import { Checkbox } from '@/components/untitled/checkbox';
import { RadioButton, RadioGroup } from '@/components/untitled/radio-buttons';
import { WEEK_LETTERS } from '@/lib/schools/schoolCalendar';
import { UPLOAD_ACCEPT } from '@/lib/schools/timetableUpload';
import { KIND_OPTIONS } from './timetableFormat';
import { conflicting, fillEntries, nameMatch, prepareUpload, sendableName } from './uploadFill';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/timetables.module.css';

const count = (value, one, many) => `${value} ${value === 1 ? one : many}`;
const weekSummary = (entries, letter) => {
    const week = entries.filter(entry => entry.week === letter);
    if (!week.length) return `Week ${letter}: nothing read`;
    const kinds = KIND_OPTIONS.map(kind => [kind.label.toLowerCase(), week.filter(entry => entry.kind === kind.id).length]).filter(([, total]) => total);
    return `Week ${letter}: ${count(week.length, 'period', 'periods')} (${kinds.map(([label, total]) => `${total} ${label}`).join(', ')})`;
};

const List = ({ title, hint, items }) => (items.length > 0 && (
    <div className={styles.uploadList}>
        <h5>{title}</h5>
        {hint && <p className={shared.hint}>{hint}</p>}
        <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </div>
));

/**
 * What was read for the open student. The name on the file is always shown beside
 * theirs; when they cannot be confirmed to match, staff must say they checked before
 * anything is filled. Remounted for each new read, so the choices start fresh.
 */
const UploadResult = ({ reading, studentName, cells, disabled, onApply, headingRef }) => {
    const [match] = useState(() => nameMatch(reading.name, studentName));
    const [checked, setChecked] = useState(false);
    const [weeks, setWeeks] = useState('A');
    const [conflicts, setConflicts] = useState('keep');
    const [done, setDone] = useState('');
    const entries = fillEntries(reading, weeks === 'both');
    const clashes = conflicting(cells, entries);
    const clashText = `${count(clashes.length, 'period already entered is', 'periods already entered are')} different in the file.`;
    const found = reading.entries.length > 0;

    const apply = () => {
        const filled = onApply(entries, conflicts === 'replace');
        setDone(filled ? `Filled ${count(filled, 'period', 'periods')} from the file. They are marked “From file” until you save. Check each one, then save.`
            : 'Nothing new to fill: those periods are already entered.');
    };

    return (
        <div className={styles.uploadResult} role="region" aria-label="What was read from the file">
            <h4 ref={headingRef} tabIndex={-1}>{`Read from ${reading.fileName}`}</h4>
            <dl className={styles.nameCheck}>
                <div><dt>Name on the file</dt><dd>{reading.name || 'No name shown'}</dd></div>
                <div><dt>Open student</dt><dd>{studentName}</dd></div>
            </dl>
            {!found ? (
                reading.otherStudents.length ? (
                    <p className={styles.warning} role="note">
                        <AlertTriangle aria-hidden="true" />
                        {` This file has timetables for ${reading.otherStudents.join(', ')}, and none is clearly ${studentName}'s. Nothing can be filled from it. Upload ${studentName}'s own timetable, or enter it by hand.`}
                    </p>
                ) : <p className={shared.hint}>{`No timetable periods were found for ${studentName} in this file. Check it is the right file, or enter the timetable by hand.`}</p>
            ) : <>
                {!match.confident && <>
                    <p className={styles.warning} role="note">
                        <AlertTriangle aria-hidden="true" />
                        {match.reason === 'noName' ? ` The file shows no name, so it could not be confirmed as ${studentName}'s timetable.`
                            : ` The name on the file does not clearly match ${studentName}. It may be another student's timetable.`}
                    </p>
                    <Checkbox label={`I have checked this is ${studentName}'s timetable`} isSelected={checked} onChange={setChecked} isDisabled={disabled} />
                </>}
                {reading.otherStudents.length > 0 && <p className={shared.hint}>{`Other students in this file: ${reading.otherStudents.join(', ')}.`}</p>}
                <p className={styles.uploadSummary}>{WEEK_LETTERS.map(letter => weekSummary(entries, letter)).join(' · ')}</p>
                {reading.singleWeek && (
                    <RadioGroup aria-label="This timetable shows one week" value={weeks} onChange={setWeeks} className={styles.kindOptions} isDisabled={disabled}>
                        <span className={styles.brushLabel} aria-hidden="true">This timetable shows one week.</span>
                        <RadioButton value="A" label="Fill Week A only" />
                        <RadioButton value="both" label="Fill Week A and Week B" hint="Only if this student's lessons are the same in both weeks." />
                    </RadioGroup>
                )}
                {clashes.length > 0 && (
                    <RadioGroup aria-label={clashText} value={conflicts} onChange={setConflicts} className={styles.kindOptions} isDisabled={disabled}>
                        <span className={styles.brushLabel} aria-hidden="true"><AlertTriangle className={styles.inlineIcon} />{` ${clashText}`}</span>
                        <RadioButton value="keep" label="Keep what is entered" hint="Only empty periods are filled." />
                        <RadioButton value="replace" label="Replace them with the file" hint="What is entered now for those periods is lost." />
                    </RadioGroup>
                )}
                <div><Button size="sm" color="primary" onPress={apply} isDisabled={disabled || (!match.confident && !checked)}>Fill the grid</Button></div>
            </>}
            <p className={shared.hint} role="status" aria-live="polite">{done}</p>
            <List title={`Not filled (${reading.unmapped.length})`} hint="Enter these by hand if they belong in the timetable."
                items={reading.unmapped.map(item => <><span>{item.text}</span>{item.reason && ` — ${item.reason}`}</>)} />
            <List title="Notes from reading the file" items={reading.notes} />
        </div>
    );
};

/**
 * Upload this student's timetable and fill the grid from it, as unsaved changes for
 * staff to check. Each read is for the open student only: leaving this editor stops
 * it, and an answer that arrives after that is thrown away.
 */
const TimetableUpload = ({ school, studentName, cells, disabled, onApply, onReadingChange }) => {
    const inputId = useId();
    const hintId = useId();
    const [file, setFile] = useState(null);
    const [reading, setReading] = useState(false);
    const [error, setError] = useState(null);
    const [status, setStatus] = useState('');
    const [result, setResult] = useState(null);
    const request = useRef(null);
    const headingRef = useRef(null);
    const errorRef = useRef(null);

    // The editor holds off saving while a read runs, since a save would cancel it.
    useEffect(() => { onReadingChange?.(reading); }, [reading, onReadingChange]);
    useEffect(() => () => onReadingChange?.(false), [onReadingChange]);
    // A read belongs to the student it was started for.
    useEffect(() => {
        setResult(null);
        return () => request.current?.abort();
    }, [studentName]);
    // After an answer or an error, focus moves to it so keyboard and screen reader users land there.
    useEffect(() => { if (result) headingRef.current?.focus(); }, [result]);
    useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

    const read = async () => {
        if (!file || reading) return;
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        setError(null);
        setStatus('');
        setReading(true);
        try {
            const prepared = await prepareUpload(file);
            const form = new FormData();
            form.append('schoolId', school.id);
            const name = sendableName(studentName);
            if (name) form.append('studentName', name);
            form.append('file', prepared.file);
            const response = await fetch('/api/timetables/extract', { method: 'POST', body: form, signal: controller.signal }).catch(failure => {
                throw controller.signal.aborted ? failure : new Error('The server could not be reached. Check your connection and try again.');
            });
            const data = await response.json().catch(() => ({}));
            if (controller.signal.aborted) return;
            if (!response.ok) throw Object.assign(new Error(data.message || 'This file could not be read. Please try again.'), { code: data.code });
            setResult({ fileName: file.name, name: data.name ?? null, yearLevel: data.yearLevel ?? null, singleWeek: Boolean(data.singleWeek),
                entries: data.entries || [], unmapped: data.unmapped || [], otherStudents: data.otherStudents || [], notes: [...prepared.notes, ...(data.notes || [])], id: Date.now() });
            setStatus(data.entries?.length ? `Read ${file.name}: ${count(data.entries.length, 'period', 'periods')} found.` : `Read ${file.name}: nothing to fill for ${studentName}.`);
        } catch (failure) {
            // A read stopped because this student was left is not an error for anyone.
            if (!controller.signal.aborted) setError({ code: failure.code, message: failure.message });
        } finally {
            if (request.current === controller) {
                request.current = null;
                setReading(false);
            }
        }
    };

    return (
        <fieldset className={shared.fieldset}>
            <legend>Fill from a file</legend>
            <p id={hintId} className={shared.hint}>
                Upload this student&apos;s timetable as a screenshot, PDF, Excel or CSV file. Claude reads it and fills the grid for you to check.
                Nothing is saved until you save. The file is sent to Anthropic&apos;s Claude service to be read. Talloc does not keep a copy.
            </p>
            <div className={styles.uploadRow}>
                <input id={inputId} type="file" accept={UPLOAD_ACCEPT} className={styles.fileInput} aria-describedby={hintId} disabled={disabled || reading}
                    onChange={event => { setFile(event.target.files?.[0] || null); setError(null); }} />
                <label htmlFor={inputId} className={styles.fileLabel}><Upload01 aria-hidden="true" />{file ? 'Choose a different file' : 'Choose a file'}</label>
                {file && <span className={styles.fileName}>{file.name}</span>}
                {/* Not disabled while reading, so keyboard focus stays on it; presses are ignored until the read ends. */}
                <Button size="sm" color="primary" onPress={read} isDisabled={!file || disabled} isLoading={reading} showTextWhileLoading>Read timetable</Button>
            </div>
            <p className={shared.hint} role="status" aria-live="polite">{reading ? `Reading ${file?.name}. This can take up to two minutes.` : status}</p>
            {error && (error.code === 'notConfigured' ? (
                <p ref={errorRef} tabIndex={-1} className={styles.notice} role="status">Reading uploaded timetables isn&apos;t set up yet. You can still enter this timetable by hand below.</p>
            ) : <p ref={errorRef} tabIndex={-1} className={shared.formError} role="alert">{error.message}</p>)}
            {result && <UploadResult key={result.id} reading={result} studentName={studentName} cells={cells} disabled={disabled} onApply={onApply} headingRef={headingRef} />}
        </fieldset>
    );
};

export default TimetableUpload;
