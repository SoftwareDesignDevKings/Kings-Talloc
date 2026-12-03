'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/untitled/button';
import { MultiSelect } from '@/components/untitled/multi-select';
import { Select } from '@/components/untitled/select';
import { fetchCacheClasses } from '@/firestore/firestoreFetch';
import { YEAR_LEVELS } from '@/lib/schools/schoolCalendar';
import styles from '@/styles/schoolsAdmin.module.css';

const NO_SCHOOL = 'none';
const KEEP_YEAR = 'keep';

/** Link a whole synced Canvas class to a school, since partner-school students arrive as class groups. */
const LinkStudentsForm = ({ schools, onLink }) => {
    const [classes, setClasses] = useState(null);
    const [classesError, setClassesError] = useState('');
    const [course, setCourse] = useState([]);
    const [classMenuOpen, setClassMenuOpen] = useState(false);
    const [schoolKey, setSchoolKey] = useState(null);
    const [yearKey, setYearKey] = useState(KEEP_YEAR);
    const [saving, setSaving] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');

    const loadClasses = useCallback(() => {
        setClassesError('');
        fetchCacheClasses().then(setClasses).catch(() => setClassesError('Could not load Canvas classes.'));
    }, []);
    useEffect(() => { loadClasses(); }, [loadClasses]);

    const classItems = useMemo(() => (classes || []).map(item => ({
        value: String(item.id), label: item.courseCode ? `${item.name} (${item.courseCode})` : item.name, students: item.students?.length || 0,
    })).sort((a, b) => a.label.localeCompare(b.label)), [classes]);
    const chosenClass = course[0];
    const chosenSchool = schools.find(item => item.id === schoolKey);

    const submit = async event => {
        event.preventDefault();
        setError('');
        setResult(null);
        if (!chosenClass || !schoolKey) { setError('Choose a class and a school.'); return; }
        setSaving(true);
        try {
            const linked = await onLink({
                courseId: chosenClass.value, schoolId: schoolKey === NO_SCHOOL ? null : schoolKey,
                ...(yearKey !== KEEP_YEAR && schoolKey !== NO_SCHOOL && { yearLevel: Number(yearKey) }),
            });
            setResult({ ...linked, className: chosenClass.label, schoolName: chosenSchool?.name });
        } catch (failure) {
            setError(failure.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <form className={styles.editor} onSubmit={submit} aria-labelledby="linkStudentsHeading" noValidate>
            <div className={styles.editorHeader}>
                <h3 id="linkStudentsHeading">Link a class to a school</h3>
                <p className={styles.hint}>Sets the school for every student in a synced Canvas class who has signed in to the app. To change one student, use Manage Users.</p>
            </div>
            <div className={styles.fieldRow}>
                <div className={styles.grow}>
                    <label htmlFor="linkClass" className={styles.fieldLabel}>Canvas class</label>
                    {classesError ? (
                        <div className={styles.inlineState} role="alert">{classesError} <Button color="link-color" size="sm" onPress={loadClasses}>Retry</Button></div>
                    ) : (
                        <MultiSelect id="linkClass" aria-label="Canvas class" placeholder={classes ? 'Search classes…' : 'Loading classes…'}
                            items={classItems} selectedItems={course} onSelectionChange={setCourse} isMulti={false} isDisabled={!classes}
                            isOpen={classMenuOpen} onOpenChange={setClassMenuOpen}
                            emptyMessage={query => (query ? 'No matching classes' : 'No Canvas classes synced')} />
                    )}
                    {chosenClass && <p className={styles.hint}>{chosenClass.students} {chosenClass.students === 1 ? 'student' : 'students'} in this class.</p>}
                </div>
                <Select label="School" size="md" placeholder="Choose a school" className={styles.grow} selectedKey={schoolKey}
                    onSelectionChange={key => { setSchoolKey(key); if (key === NO_SCHOOL) setYearKey(KEEP_YEAR); }}
                    items={[...schools.map(item => ({ id: item.id, label: item.name })), { id: NO_SCHOOL, label: 'No school (unlink)' }]}>
                    {item => <Select.Item id={item.id} label={item.label} />}
                </Select>
                {/* Unlinking keeps each student's year level, as the route requires. */}
                <Select label="Year level" size="md" className={styles.yearSelect} selectedKey={yearKey} onSelectionChange={setYearKey}
                    isDisabled={schoolKey === NO_SCHOOL}
                    items={[{ id: KEEP_YEAR, label: 'Keep current' }, ...YEAR_LEVELS.map(year => ({ id: String(year), label: `Year ${year}` }))]}>
                    {item => <Select.Item id={item.id} label={item.label} />}
                </Select>
            </div>
            {error && <p className={styles.formError} role="alert">{error}</p>}
            <div aria-live="polite">
                {result && <div className={styles.result}>
                    <p>{result.schoolName
                        ? `Linked ${result.linked} ${result.linked === 1 ? 'student' : 'students'} in ${result.className} to ${result.schoolName}.`
                        : `Unlinked ${result.linked} ${result.linked === 1 ? 'student' : 'students'} in ${result.className}.`}</p>
                    {result.notSignedIn.length > 0 && <>
                        <p>{result.notSignedIn.length} {result.notSignedIn.length === 1 ? 'student has' : 'students have'} not signed in yet, so {result.notSignedIn.length === 1 ? 'was' : 'were'} not changed. Link the class again after they sign in.</p>
                        <ul className={styles.emailList}>{result.notSignedIn.map(email => <li key={email}>{email}</li>)}</ul>
                    </>}
                    {result.duplicates?.length > 0 && <>
                        <p>{result.duplicates.length} {result.duplicates.length === 1 ? 'student has' : 'students have'} more than one account, so {result.duplicates.length === 1 ? 'was' : 'were'} not changed. Remove the extra account in Manage Users, then link the class again.</p>
                        <ul className={styles.emailList}>{result.duplicates.map(email => <li key={email}>{email}</li>)}</ul>
                    </>}
                </div>}
            </div>
            <div className={styles.editorActions}>
                <Button type="submit" color="primary" size="sm" isLoading={saving} showTextWhileLoading isDisabled={!schools.length}>Link students</Button>
            </div>
        </form>
    );
};

export default LinkStudentsForm;
