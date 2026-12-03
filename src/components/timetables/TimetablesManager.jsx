'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Plus } from '@untitledui/icons';
import useAlert from '@/hooks/useAlert';
import useUnsavedChanges from '@/hooks/useUnsavedChanges';
import { Badge } from '@/components/untitled/badge';
import { Button } from '@/components/untitled/button';
import { Input } from '@/components/untitled/input';
import { MultiSelect } from '@/components/untitled/multi-select';
import { Select } from '@/components/untitled/select';
import { TableCard } from '@/components/untitled/table-card';
import { fetchCacheClasses } from '@/firestore/firestoreFetch';
import { YEAR_LEVELS } from '@/lib/schools/schoolCalendar';
import TimetableEditor from './TimetableEditor';
import { STATUS_BADGES, STATUS_FILTERS, formatRange } from './timetableFormat';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/timetables.module.css';

const NO_SCHOOL = 'none';
const ALL = 'all';
const DISCARD = 'This timetable has unsaved changes. Leave without saving them?';
const send = async (path, method, body) => {
    const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    // The code tells a change someone else made apart from other refusals.
    if (!response.ok) throw Object.assign(new Error(data.message || 'The change could not be saved. Please retry.'), { code: data.code });
    return data;
};
const read = async path => {
    const response = await fetch(path, { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Could not load. Please retry.');
    return data;
};
const readTimetable = async id => (await read(`/api/timetables?id=${encodeURIComponent(id)}`)).timetable;
const count = (value, one, many) => `${value} ${value === 1 ? one : many}`;

const Cell = ({ label, children, className }) => (
    <td className={className}><span aria-hidden="true" className={shared.compactLabel}>{label}</span>{children}</td>
);
const StateRow = ({ children }) => (
    <tr className={shared.stateRow}><td colSpan={5}><div className={shared.tableState}>{children}</div></td></tr>
);

/** Staff list students by school and status, then enter or check each one's Week A/B timetable. */
const TimetablesManager = () => {
    const { addAlert } = useAlert();
    const [directory, setDirectory] = useState(null);
    const [directoryError, setDirectoryError] = useState('');
    const [schoolKey, setSchoolKey] = useState(null);
    const [students, setStudents] = useState(null);
    const [studentsLoading, setStudentsLoading] = useState(false);
    const [studentsError, setStudentsError] = useState('');
    const [yearKey, setYearKey] = useState(ALL);
    const [statusKey, setStatusKey] = useState(ALL);
    const [search, setSearch] = useState('');
    const [classes, setClasses] = useState(null);
    const [course, setCourse] = useState([]);
    const [classMenuOpen, setClassMenuOpen] = useState(false);
    // The student being edited, and the timetable open for them (null: a new one).
    const [open, setOpen] = useState(null);
    const [opening, setOpening] = useState('');
    const [dirty, setDirty] = useState(false);
    // A save or delete is in flight; leaving now could drop what it is writing.
    const [busy, setBusy] = useState(false);
    const [today] = useState(() => new Date());
    const confirmLeave = useUnsavedChanges(dirty, DISCARD);

    const loadDirectory = useCallback(async () => {
        setDirectoryError('');
        try {
            const data = await read('/api/schools');
            setDirectory(data);
            setSchoolKey(previous => previous ?? data.schools[0]?.id ?? NO_SCHOOL);
        } catch {
            setDirectoryError('Could not load schools.');
        }
    }, []);
    useEffect(() => { loadDirectory(); }, [loadDirectory]);
    // Classes only narrow the list, so a failure just leaves the filter empty.
    useEffect(() => { fetchCacheClasses().then(setClasses).catch(() => setClasses([])); }, []);

    // Only the latest school's list is shown, however the requests finish.
    const latestSchool = useRef(null);
    const loadStudents = useCallback(async () => {
        if (!schoolKey) return null;
        latestSchool.current = schoolKey;
        setStudentsLoading(true);
        setStudentsError('');
        try {
            const data = await read(`/api/timetables?schoolId=${encodeURIComponent(schoolKey)}`);
            if (latestSchool.current !== schoolKey) return null;
            setStudents(data.students);
            return data.students;
        } catch {
            if (latestSchool.current === schoolKey) setStudentsError('Could not load students.');
            return null;
        } finally {
            if (latestSchool.current === schoolKey) setStudentsLoading(false);
        }
    }, [schoolKey]);
    useEffect(() => { setStudents(null); loadStudents(); }, [loadStudents]);

    const schools = directory?.schools || [];
    const schoolFor = id => schools.find(school => school.id === id);
    const calendarFor = school => directory?.calendars.find(calendar => calendar.id === school?.calendarId) || null;
    const classItems = useMemo(() => (classes || []).map(item => ({
        value: String(item.id), label: item.courseCode ? `${item.name} (${item.courseCode})` : item.name,
        emails: new Set((item.students || []).map(student => String(student.email || '').toLowerCase())),
    })).sort((a, b) => a.label.localeCompare(b.label)), [classes]);
    const query = search.trim().toLowerCase();
    const visible = (students || []).filter(student => (yearKey === ALL || String(student.yearLevel) === yearKey)
        && (statusKey === ALL || student.status === statusKey)
        && (!course[0] || course[0].emails.has(student.email))
        && (!query || student.name.toLowerCase().includes(query) || student.email.includes(query)));

    const openTimetable = async (student, id) => {
        if (!confirmLeave()) return;
        setOpening(student.email);
        try {
            const timetable = id ? await readTimetable(id) : null;
            setDirty(false);
            setOpen({ student, timetable });
        } catch (error) {
            addAlert('error', `Could not open the timetable: ${error.message}`);
        } finally {
            setOpening('');
        }
    };
    const backToList = () => {
        if (!confirmLeave()) return;
        setDirty(false);
        setOpen(null);
    };
    // The editor stays locked until this finishes, so nothing typed meanwhile is lost when it remounts.
    const save = async value => {
        const { student, timetable } = open;
        setBusy(true);
        try {
            const result = await send('/api/timetables', 'POST', {
                mode: timetable?.id ? 'update' : 'create', studentEmail: student.email, timetable: value,
                ...(timetable?.id && { id: timetable.id, expectedRevision: timetable.revision ?? 0 }),
            });
            addAlert('success', `${result.message} ${student.name}`);
            try {
                const [list, saved] = await Promise.all([loadStudents(), readTimetable(result.id)]);
                setDirty(false);
                setOpen({ student: list?.find(item => item.email === student.email) || student, timetable: saved });
            } catch {
                // Saved, but it could not be read back: the list shows the new status.
                setDirty(false);
                setOpen(null);
            }
        } finally {
            setBusy(false);
        }
    };
    // Errors reach the editor, which offers a reload when someone else changed the timetable.
    const remove = async () => {
        const { student, timetable } = open;
        if (!window.confirm(`Delete ${student.name}'s timetable for ${formatRange(timetable)}? This cannot be undone.`)) return;
        setBusy(true);
        try {
            await send('/api/timetables', 'DELETE', { id: timetable.id, expectedRevision: timetable.revision ?? 0 });
            addAlert('success', `Deleted ${student.name}'s timetable.`);
            setDirty(false);
            setOpen(null);
            loadStudents();
        } finally {
            setBusy(false);
        }
    };
    // Shows the version someone else saved, discarding this person's unsaved edits.
    const reload = async () => {
        const { student, timetable } = open;
        try {
            const [list, saved] = await Promise.all([loadStudents(), readTimetable(timetable.id)]);
            setDirty(false);
            setOpen({ student: list?.find(item => item.email === student.email) || student, timetable: saved });
        } catch (error) {
            addAlert('error', `Could not reload the timetable: ${error.message}`);
            setDirty(false);
            setOpen(null);
        }
    };

    if (open) {
        const { student, timetable } = open;
        const school = schoolFor(student.schoolId);
        const others = student.timetables.filter(item => item.id !== timetable?.id);
        return (
            <div className={shared.container}>
                <div className={shared.editor}>
                    <div className={styles.editorTop}>
                        <Button color="tertiary" size="sm" iconLeading={ArrowLeft} onPress={backToList} isDisabled={busy}>Back to students</Button>
                        <div>
                            <h2 className={styles.studentName}>{student.name}</h2>
                            <p className={shared.hint}>{[student.yearLevel && `Year ${student.yearLevel}`, school?.name, student.email].filter(Boolean).join(' · ')}</p>
                        </div>
                    </div>
                    {student.timetables.length > 0 && <div className={styles.timetableList} role="group" aria-label="This student's timetables">
                        {student.timetables.map(item => (
                            <Button key={item.id} size="sm" color={item.id === timetable?.id ? 'primary' : 'secondary'}
                                aria-current={item.id === timetable?.id ? 'true' : undefined} isDisabled={busy || item.id === timetable?.id}
                                onPress={() => openTimetable(student, item.id)}>
                                {`${formatRange(item)} · ${STATUS_BADGES[item.status]?.label || item.status}`}
                            </Button>
                        ))}
                        <Button size="sm" color={timetable ? 'secondary' : 'primary'} iconLeading={Plus} isDisabled={busy || !timetable}
                            onPress={() => openTimetable(student, null)}>New timetable</Button>
                    </div>}
                    {!school ? <p className={shared.formError} role="alert">This student&apos;s school could not be found. Reload the page.</p> : (
                        <TimetableEditor key={timetable ? `${timetable.id}-${timetable.revision}` : 'new'} school={school} calendar={calendarFor(school)}
                            timetable={timetable} otherTimetables={others} today={today} studentName={student.name}
                            onSave={save} onDelete={remove} onReload={reload} onDirtyChange={setDirty} />
                    )}
                </div>
            </div>
        );
    }

    const listState = directoryError || studentsError ? (
        <StateRow>
            <span role="alert">{directoryError || studentsError}</span>
            <Button color="secondary" size="sm" onPress={directoryError ? loadDirectory : loadStudents}>Try again</Button>
        </StateRow>
    ) : !students || studentsLoading && !students.length ? (
        <StateRow><span role="status">Loading…</span></StateRow>
    ) : !students.length ? (
        <StateRow>{schoolKey === NO_SCHOOL ? 'Every student who has signed in is linked to a school.'
            : 'No students are linked to this school yet. An admin links them in Schools & Terms.'}</StateRow>
    ) : !visible.length ? <StateRow>No students match these filters.</StateRow> : null;

    return (
        <div className={shared.container}>
            <header className={shared.header}>
                <h2>Timetables</h2>
                <p>Each student&apos;s Week A and Week B periods, so free periods can be matched with tutors. Periods that are not entered are never treated as free.</p>
            </header>
            <TableCard.Root className={shared.tableCard}>
                <div className={styles.filters}>
                    <Select label="School" size="sm" placeholder="Choose a school" selectedKey={schoolKey} className={styles.filter}
                        isDisabled={!directory} onSelectionChange={key => { setSchoolKey(key); setCourse([]); }}
                        items={[...schools.map(school => ({ id: school.id, label: school.name })), { id: NO_SCHOOL, label: 'No school set' }]}>
                        {item => <Select.Item id={item.id} label={item.label} />}
                    </Select>
                    <Select label="Year level" size="sm" selectedKey={yearKey} onSelectionChange={setYearKey} className={styles.filterNarrow}
                        items={[{ id: ALL, label: 'All years' }, ...YEAR_LEVELS.map(year => ({ id: String(year), label: `Year ${year}` }))]}>
                        {item => <Select.Item id={item.id} label={item.label} />}
                    </Select>
                    <Select label="Status" size="sm" selectedKey={statusKey} onSelectionChange={setStatusKey} className={styles.filterNarrow}
                        isDisabled={schoolKey === NO_SCHOOL} items={STATUS_FILTERS}>
                        {item => <Select.Item id={item.id} label={item.label} />}
                    </Select>
                    <div className={styles.filter}>
                        <label htmlFor="timetableClass" className={shared.fieldLabel}>Canvas class</label>
                        <MultiSelect id="timetableClass" aria-label="Canvas class" placeholder={classes ? 'Any class' : 'Loading classes…'}
                            items={classItems} selectedItems={course} onSelectionChange={setCourse} isMulti={false} isClearable isDisabled={!classes}
                            isOpen={classMenuOpen} onOpenChange={setClassMenuOpen}
                            emptyMessage={text => (text ? 'No matching classes' : 'No Canvas classes synced')} />
                    </div>
                    <Input label="Search" size="sm" value={search} onChange={setSearch} placeholder="Name or email" className={styles.filter} />
                </div>
                <div className={shared.tableRegion} role="region" aria-label="Students table" tabIndex={0}>
                    <table className={shared.table} aria-label="Students" aria-busy={studentsLoading}>
                        <thead><tr>
                            <th scope="col">Student</th><th scope="col">Year</th><th scope="col">Status</th>
                            <th scope="col">Applies</th><th scope="col" className={shared.actionHeading}>Actions</th>
                        </tr></thead>
                        <tbody>
                            {listState || visible.map(student => {
                                const status = STATUS_BADGES[student.status];
                                const current = student.timetables.find(item => item.id === student.timetableId);
                                return <tr key={student.email}>
                                    <Cell label="Student" className={shared.primaryCell}>
                                        {student.name}<small className={shared.cellDetail}>{student.email}</small>
                                    </Cell>
                                    <Cell label="Year">{student.yearLevel ? `Year ${student.yearLevel}` : '—'}</Cell>
                                    <Cell label="Status"><Badge color={status.color} size="sm">{status.label}</Badge></Cell>
                                    <Cell label="Applies">{current ? formatRange(current) : '—'}</Cell>
                                    <Cell label="Actions"><div className={shared.rowActions}>
                                        {student.status === 'noSchool' ? <span className={shared.hint}>Link a school first</span> : (
                                            <Button color="secondary" size="sm" aria-label={`Open ${student.name}'s timetable`} isLoading={opening === student.email}
                                                onPress={() => openTimetable(student, student.timetableId)}>Open</Button>
                                        )}
                                    </div></Cell>
                                </tr>;
                            })}
                        </tbody>
                    </table>
                </div>
                <div className={shared.tableSummary}>
                    {students && `${count(visible.length, 'student', 'students')}${visible.length !== students.length ? ` of ${students.length}` : ''}`}
                    {schoolKey === NO_SCHOOL && students?.length > 0 && '. An admin links students to a school in Schools & Terms or Manage Users.'}
                </div>
            </TableCard.Root>
        </div>
    );
};

export default TimetablesManager;
