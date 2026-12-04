'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Edit01, Plus, Trash01 } from '@untitledui/icons';
import useAlert from '@/hooks/useAlert';
import { Badge } from '@/components/untitled/badge';
import { Button } from '@/components/untitled/button';
import { TableCard } from '@/components/untitled/table-card';
import { Tabs } from '@/components/untitled/tabs';
import CalendarEditor from './CalendarEditor';
import SchoolEditor from './SchoolEditor';
import LinkStudentsForm from './LinkStudentsForm';
import { describeWeek, formatTermRange } from './schoolFormat';
import { setupIssues } from '@/lib/schools/schoolSetup';
import styles from '@/styles/schoolsAdmin.module.css';

const send = async (path, method, body) => {
    const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'The change could not be saved. Please retry.');
    return data;
};
const count = (value, one, many) => `${value} ${value === 1 ? one : many}`;

const Cell = ({ label, children, className }) => (
    <td className={className}><span aria-hidden="true" className={styles.compactLabel}>{label}</span>{children}</td>
);
const StateRow = ({ columns, children }) => (
    <tr className={styles.stateRow}><td colSpan={columns}><div className={styles.tableState}>{children}</div></td></tr>
);

const SchoolsManager = () => {
    const { addAlert } = useAlert();
    const [directory, setDirectory] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [activeTab, setActiveTab] = useState('schools');
    // null: list; 'new': create form; otherwise the record being edited.
    const [editingSchool, setEditingSchool] = useState(null);
    const [editingCalendar, setEditingCalendar] = useState(null);
    const [deleting, setDeleting] = useState(new Set());
    const [today] = useState(() => new Date());
    const [setup, setSetup] = useState({});

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError('');
        try {
            const response = await fetch('/api/schools', { cache: 'no-store' });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.message);
            setDirectory(data);
            // Timetable counts are a separate, uncached read; the table shows without them first.
            fetch('/api/schools/setup', { cache: 'no-store' }).then(reply => (reply.ok ? reply.json() : null))
                .then(result => setSetup(result?.schools || {})).catch(() => {});
        } catch {
            setLoadError('Could not load schools and term calendars.');
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const schools = directory?.schools || [];
    const calendars = directory?.calendars || [];
    const calendarById = new Map(calendars.map(calendar => [calendar.id, calendar]));

    const saveSchool = async value => {
        const editing = editingSchool !== 'new' ? editingSchool : null;
        await send('/api/schools', 'POST', editing ? { mode: 'update', id: editing.id, school: value } : { mode: 'create', school: value });
        addAlert('success', `${value.name} saved.`);
        setEditingSchool(null);
        await load();
    };
    const saveCalendar = async value => {
        const editing = editingCalendar !== 'new' ? editingCalendar : null;
        await send('/api/schools/calendars', 'POST', editing ? { mode: 'update', id: editing.id, calendar: value } : { mode: 'create', calendar: value });
        addAlert('success', `${value.name} saved.`);
        setEditingCalendar(null);
        await load();
    };
    const remove = async (path, record, what) => {
        if (!window.confirm(`Delete the ${what} "${record.name}"? This cannot be undone.`)) return;
        setDeleting(previous => new Set(previous).add(record.id));
        try {
            await send(path, 'DELETE', { id: record.id });
            addAlert('success', `${record.name} deleted.`);
            await load();
        } catch (error) {
            addAlert('error', `Could not delete ${record.name}: ${error.message}`);
        } finally {
            setDeleting(previous => { const next = new Set(previous); next.delete(record.id); return next; });
        }
    };
    const linkClass = async body => {
        const result = await send('/api/schools/students', 'POST', body);
        load();
        return result;
    };

    const tableState = (columns, empty) => (loading && !directory ? (
        <StateRow columns={columns}><span role="status">Loading…</span></StateRow>
    ) : loadError ? (
        <StateRow columns={columns}><span role="alert">{loadError}</span><Button color="secondary" size="sm" onPress={load}>Try again</Button></StateRow>
    ) : <StateRow columns={columns}>{empty}</StateRow>);

    const schoolsPanel = editingSchool ? (
        <SchoolEditor school={editingSchool === 'new' ? null : editingSchool} calendars={calendars} today={today}
            onSave={saveSchool} onCancel={() => setEditingSchool(null)} />
    ) : (
        <TableCard.Root className={styles.tableCard}>
            <div className={styles.toolbar}>
                <div>
                    <h3>Schools</h3>
                </div>
                <Button color="primary" size="sm" iconLeading={Plus} isDisabled={!calendars.length} onPress={() => setEditingSchool('new')}>Add school</Button>
            </div>
            <div className={styles.tableRegion} role="region" aria-label="Schools table" tabIndex={0}>
                <table className={styles.table} aria-label="Schools" aria-busy={loading}>
                    <thead><tr>
                        <th scope="col">School</th><th scope="col">This week</th><th scope="col">Term calendar</th>
                        <th scope="col">Students</th><th scope="col">Setup</th><th scope="col" className={styles.actionHeading}>Actions</th>
                    </tr></thead>
                    <tbody>
                        {!schools.length || loadError ? tableState(6, calendars.length ? <>
                            <span>No schools yet.</span>
                            <Button color="secondary" size="sm" onPress={() => setEditingSchool('new')}>Add school</Button>
                        </> : <>
                            <span>Add a term calendar first, then add schools that use it.</span>
                            <Button color="secondary" size="sm" onPress={() => setActiveTab('calendars')}>Go to term calendars</Button>
                        </>) : schools.map(school => {
                            const calendar = calendarById.get(school.calendarId);
                            const week = describeWeek(school, calendar, today);
                            const issues = setupIssues(school, calendar, { missingTimetables: setup[school.id]?.missingTimetables ?? null, today });
                            return <tr key={school.id}>
                                <Cell label="School" className={styles.primaryCell}>{school.name}</Cell>
                                <Cell label="This week">
                                    <Badge color={week.color} size="sm">{week.label}</Badge>
                                    <small className={styles.cellDetail}>{week.detail}</small>
                                </Cell>
                                <Cell label="Term calendar">{calendar ? calendar.name : '—'}</Cell>
                                <Cell label="Students">{school.studentCount ?? 0}</Cell>
                                <Cell label="Setup">
                                    {issues.length ? <Badge color="warning" size="sm">{count(issues.length, 'to do', 'to do')}</Badge> : <Badge color="success" size="sm">Ready</Badge>}
                                    {issues.length > 0 && <small className={styles.cellDetail}>{issues.join(' · ')}</small>}
                                </Cell>
                                <Cell label="Actions"><div className={styles.rowActions}>
                                    <Button color="tertiary" size="sm" iconLeading={Edit01} className={styles.iconButton}
                                        aria-label={`Edit ${school.name}`} onPress={() => setEditingSchool(school)} />
                                    <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} className={styles.iconButton}
                                        aria-label={`Delete ${school.name}`} isLoading={deleting.has(school.id)}
                                        onPress={() => remove('/api/schools', school, 'school')} />
                                </div></Cell>
                            </tr>;
                        })}
                    </tbody>
                </table>
            </div>
            <div className={styles.tableSummary}>{directory && count(schools.length, 'school', 'schools')}</div>
        </TableCard.Root>
    );

    const calendarsPanel = editingCalendar ? (
        <CalendarEditor calendar={editingCalendar === 'new' ? null : editingCalendar} onSave={saveCalendar} onCancel={() => setEditingCalendar(null)} />
    ) : (
        <TableCard.Root className={styles.tableCard}>
            <div className={styles.toolbar}>
                <div>
                    <h3>Term calendars</h3>
                </div>
                <Button color="primary" size="sm" iconLeading={Plus} onPress={() => setEditingCalendar('new')}>Add term calendar</Button>
            </div>
            <div className={styles.tableRegion} role="region" aria-label="Term calendars table" tabIndex={0}>
                <table className={`${styles.table} ${styles.calendarTable}`} aria-label="Term calendars" aria-busy={loading}>
                    <thead><tr>
                        <th scope="col">Calendar</th><th scope="col">Year</th><th scope="col">Terms</th>
                        <th scope="col">Schools</th><th scope="col" className={styles.actionHeading}>Actions</th>
                    </tr></thead>
                    <tbody>
                        {!calendars.length || loadError ? tableState(5, <>
                            <span>No term calendars yet.</span>
                            <Button color="secondary" size="sm" onPress={() => setEditingCalendar('new')}>Add term calendar</Button>
                        </>) : calendars.map(calendar => {
                            const users = schools.filter(school => school.calendarId === calendar.id);
                            return <tr key={calendar.id}>
                                <Cell label="Calendar" className={styles.primaryCell}>{calendar.name}</Cell>
                                <Cell label="Year">{calendar.year}</Cell>
                                <Cell label="Terms">
                                    {calendar.terms.length ? <ul className={styles.termList}>
                                        {calendar.terms.map(term => <li key={term.term}><strong>Term {term.term}</strong> {formatTermRange(term)}</li>)}
                                        {calendar.closedDays?.length > 0 && <li>{calendar.closedDays.length === 1 ? '1 closed day' : `${calendar.closedDays.length} closed days`}</li>}
                                    </ul> : 'No dates yet'}
                                </Cell>
                                <Cell label="Schools">{users.length ? users.map(school => school.name).join(', ') : 'None'}</Cell>
                                <Cell label="Actions"><div className={styles.rowActions}>
                                    <Button color="tertiary" size="sm" iconLeading={Edit01} className={styles.iconButton}
                                        aria-label={`Edit ${calendar.name}`} onPress={() => setEditingCalendar(calendar)} />
                                    <Button color="tertiary-destructive" size="sm" iconLeading={Trash01} className={styles.iconButton}
                                        aria-label={`Delete ${calendar.name}`} isLoading={deleting.has(calendar.id)}
                                        onPress={() => remove('/api/schools/calendars', calendar, 'term calendar')} />
                                </div></Cell>
                            </tr>;
                        })}
                    </tbody>
                </table>
            </div>
            <div className={styles.tableSummary}>{directory && count(calendars.length, 'term calendar', 'term calendars')}</div>
        </TableCard.Root>
    );

    return (
        <div className={styles.container}>
            <header className={styles.header}>
                <h2>Schools & Terms</h2>
            </header>
            <Tabs selectedKey={activeTab} onSelectionChange={setActiveTab} className={styles.tabs}>
                <Tabs.List type="underline" size="sm" aria-label="Schools and terms" className={styles.tabList}>
                    <Tabs.Item id="schools" badge={directory ? schools.length : undefined}>Schools</Tabs.Item>
                    <Tabs.Item id="calendars" badge={directory ? calendars.length : undefined}>Term calendars</Tabs.Item>
                    <Tabs.Item id="students">Link students</Tabs.Item>
                </Tabs.List>
                <Tabs.Panel id="schools" className={styles.panel}>{schoolsPanel}</Tabs.Panel>
                <Tabs.Panel id="calendars" className={styles.panel}>{calendarsPanel}</Tabs.Panel>
                <Tabs.Panel id="students" className={styles.panel}>
                    {loadError ? <div className={styles.tableState}><span role="alert">{loadError}</span><Button color="secondary" size="sm" onPress={load}>Try again</Button></div>
                        : !directory ? <div className={styles.tableState}><span role="status">Loading…</span></div>
                            : !schools.length ? <div className={styles.tableState}><span>Add a school before linking students to it.</span></div>
                                : <LinkStudentsForm schools={schools} onLink={linkClass} />}
                </Tabs.Panel>
            </Tabs>
        </div>
    );
};

export default SchoolsManager;
