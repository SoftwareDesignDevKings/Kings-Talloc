'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { DateTime } from 'luxon';
import { AlertTriangle, ChevronLeft, ChevronRight } from '@untitledui/icons';
import { Button } from '@/components/untitled/button';
import { RadioButton, RadioGroup } from '@/components/untitled/radio-buttons';
import { Select } from '@/components/untitled/select';
import { TableCard } from '@/components/untitled/table-card';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';
import { WEEKDAYS, YEAR_LEVELS } from '@/lib/schools/schoolCalendar';
import { FINDER_LIMITS, defaultFinderWeek, finderWeek } from '@/lib/schools/freeTimeFinder';
import { PLAN_LIMITS } from '@/lib/schools/finderPlan';
import { focusDescription, sessionFocus } from '@/lib/schools/studyFocus';
import FinderGrid, { gridHint } from './FinderGrid';
import FinderPlan from './FinderPlan';
import SlotDetail from './SlotDetail';
import useStudyFocus from './useStudyFocus';
import { DAY_NAMES, DAY_SHORT, MISSING_TEXT, count, describeWeek, shortDate, weekProblem, weekRange, weekdayShort } from './finderFormat';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/finder.module.css';

const ALL = 'all';
// Phones show one day of the grid at a time below this width.
const COMPACT_WIDTH = 640;
const read = async path => {
    const response = await fetch(path, { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Could not load. Please retry.');
    return data;
};
const moveWeek = (weekStart, weeks) => DateTime.fromISO(weekStart, { zone: SYDNEY_ZONE }).plus({ weeks }).toISODate();
const list = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

// Shown in place of the form when its code cannot be downloaded, such as after a deploy or offline.
const BookingUnavailable = ({ onClose }) => (
    <div className={styles.bookingMessage} role="alert">
        <p>The event form could not be loaded. Check your connection, then reload the page and try again.</p>
        <Button color="secondary" size="sm" onPress={onClose}>Close</Button>
    </div>
);
// The event form, and the calendar data it reads, load only when staff first book.
const FinderBooking = dynamic(() => import('./FinderBooking').catch(() => ({ default: BookingUnavailable })), {
    ssr: false,
    loading: () => <p className={styles.bookingMessage} role="status">Opening the event form…</p>,
});

/**
 * Admins and teachers pick a school, week and group of students and see which
 * periods they are free together, with the tutors who could take them, then open
 * the usual event form to book one. This page only reads.
 */
const FreeTimeFinder = () => {
    const [directory, setDirectory] = useState(null);
    const [directoryError, setDirectoryError] = useState('');
    const [schoolKey, setSchoolKey] = useState(null);
    const [weekStart, setWeekStart] = useState(() => defaultFinderWeek(new Date()));
    const [yearKey, setYearKey] = useState(ALL);
    const [classKey, setClassKey] = useState(ALL);
    const [freeKey, setFreeKey] = useState('both');
    const [minGroup, setMinGroup] = useState(PLAN_LIMITS.minGroup.default);
    const [planNotice, setPlanNotice] = useState('');
    // The answer is kept with the exact filters it was asked for, so it is never shown under others.
    const [result, setResult] = useState(null);
    const [classOptions, setClassOptions] = useState({ schoolId: null, classes: [] });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selectedId, setSelectedId] = useState(null);
    const [phoneDay, setPhoneDay] = useState(null);
    const [compact, setCompact] = useState(false);
    const [booking, setBooking] = useState(null);
    // Suggestions staff ticked to add the study focus to the booking, kept with the data they were ticked under.
    const [focusChosen, setFocusChosen] = useState({ key: null, ids: [] });
    const detailHeading = useRef(null);
    const planHeading = useRef(null);
    const resultsRef = useRef(null);
    const focusDetail = useRef(false);
    const afterBooking = useRef(false);
    const requestId = useRef(0);

    const loadDirectory = useCallback(async () => {
        setDirectoryError('');
        try {
            const data = await read('/api/schools');
            setDirectory(data);
            setSchoolKey(previous => previous ?? data.schools[0]?.id ?? null);
        } catch {
            setDirectoryError('Could not load schools.');
        }
    }, []);
    useEffect(() => { loadDirectory(); }, [loadDirectory]);

    const filters = schoolKey ? {
        schoolId: schoolKey, week: weekStart, free: freeKey,
        ...(yearKey !== ALL && { year: yearKey }), ...(classKey !== ALL && { classId: classKey }),
    } : null;
    // The smallest group only changes the plan, so the grid stays while a new plan loads.
    const baseQuery = filters ? new URLSearchParams(filters).toString() : '';
    const query = filters ? new URLSearchParams({ ...filters, ...(minGroup !== PLAN_LIMITS.minGroup.default && { minGroup: String(minGroup) }) }).toString() : '';
    const load = useCallback(async () => {
        if (!query) return;
        // Each request has its own number, so an older answer (even to the same filters) never replaces a newer one.
        const id = ++requestId.current;
        setLoading(true);
        setError('');
        try {
            const data = await read(`/api/finder?${query}`);
            if (id !== requestId.current) return;
            setResult({ query, baseQuery, data });
            setClassOptions({ schoolId: data.school.id, classes: data.classes });
        } catch (failure) {
            if (id === requestId.current) { setResult(null); setError(failure.message); }
        } finally {
            if (id === requestId.current) setLoading(false);
        }
    }, [query, baseQuery]);
    useEffect(() => { load(); }, [load]);
    // A note about booking a suggestion belongs to the filters it was made under.
    useEffect(() => { setPlanNotice(''); }, [query]);

    const schools = directory?.schools || [];
    const school = schools.find(item => item.id === schoolKey) || null;
    const calendar = directory?.calendars.find(item => item.id === school?.calendarId) || null;
    // Worked out here as well, so the week label changes as soon as the week does.
    const week = useMemo(() => (school ? finderWeek(school, calendar, weekStart) : null), [school, calendar, weekStart]);
    const current = result?.baseQuery === baseQuery ? result.data : null;
    // The plan, unlike the grid, depends on the smallest group too.
    const plan = result?.query === query ? current?.plan : null;
    const slots = useMemo(() => current?.slots || [], [current]);
    const total = current?.students.length || 0;
    const students = useMemo(() => new Map((current?.students || []).map(student => [student.email, student])), [current]);
    const selected = slots.find(slot => slot.id === selectedId) || null;
    const schoolDays = current?.week.days.filter(day => day.status === 'school') || [];
    const shownDay = schoolDays.some(day => day.day === phoneDay) ? phoneDay : (selected?.day || schoolDays[0]?.day || WEEKDAYS[0]);
    const showResults = Boolean(current && !weekProblem(current.week, current.school.name) && total > 0);
    const planFilters = filters ? { ...filters, minGroup: String(minGroup) } : null;
    // Asked for in the background once there are suggestions; the plan never waits for it.
    const studyFocus = useStudyFocus({ filters: planFilters, resetKey: plan ? current : null, enabled: Boolean(showResults && plan?.proposals.length) });
    // A new plan, new data or new filters clear every tick.
    const chosenIds = plan && focusChosen.key === current ? focusChosen.ids : [];
    const focusChoice = {
        isChosen: id => chosenIds.includes(id),
        choose: (id, on) => setFocusChosen({ key: current, ids: [...chosenIds.filter(item => item !== id), ...(on ? [id] : [])] }),
    };

    // One source for the phone layout: the grid's keyboard and what CSS hides follow the same width.
    useLayoutEffect(() => {
        const node = resultsRef.current;
        if (!node) return undefined;
        const measure = () => {
            const width = node.getBoundingClientRect().width;
            setCompact(width > 0 && width <= COMPACT_WIDTH);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [showResults]);

    useEffect(() => {
        if (!focusDetail.current || !selected) return;
        focusDetail.current = false;
        detailHeading.current?.focus();
        detailHeading.current?.scrollIntoView?.({ block: 'nearest' });
    }, [selected]);
    // After the form closes the page reads again; if the Book button went with it, keep focus on the
    // period, or on the plan when the booking came from a suggestion.
    useEffect(() => {
        if (!afterBooking.current || loading) return;
        const from = afterBooking.current;
        afterBooking.current = false;
        if (document.activeElement && document.activeElement !== document.body) return;
        (from === 'plan' ? planHeading : detailHeading).current?.focus();
    }, [current, loading]);

    const select = id => {
        focusDetail.current = true;
        setSelectedId(id);
        const slot = slots.find(item => item.id === id);
        if (slot) setPhoneDay(slot.day);
    };
    const changeFilter = setter => key => { setter(key); setSelectedId(null); };
    const changeSchool = key => { setSchoolKey(key); setClassKey(ALL); setSelectedId(null); };
    const changeWeek = next => { setWeekStart(next); setSelectedId(null); };

    const openBooking = ({ slot, students: chosen, tutor }, from = 'slot', description = '') => {
        const className = classOptions.classes.find(item => item.id === classKey)?.label;
        setBooking({
            slot, students: chosen, tutor, tutors: current.tutors, tutorIntervals: current.tutorDays[tutor?.email]?.[slot.date] || [],
            title: `Tutoring: ${className || current.school.name}`, description, weekStart: current.week.weekStart, weekEnd: current.week.weekEnd, from,
        });
    };
    // A suggestion books just like its period: the same form, filled in with its students and tutor.
    const bookProposal = proposal => {
        const slot = slots.find(item => item.id === proposal.slotId);
        if (!slot || loading) return;
        // The plan may have been worked out a while ago: a period under way by now cannot be booked.
        if (Date.now() >= Date.parse(proposal.start)) {
            setPlanNotice(`${shortDate(proposal.date)}, ${proposal.period} has already started, so it can no longer be booked. The suggestions have been updated.`);
            load();
            return;
        }
        setPlanNotice('');
        // Only when staff ticked for it, as the tutor, students and invites show the booking; topic names only, editable in the form.
        const description = studyFocus.state === 'done' && chosenIds.includes(proposal.id)
            ? focusDescription(sessionFocus(proposal.students, studyFocus.students, studyFocus.unmatched)) : '';
        openBooking({
            slot, students: proposal.students.map(item => students.get(item.email) || item),
            tutor: slot.tutors.find(item => item.email === proposal.tutor.email) || proposal.tutor,
        }, 'plan', description);
    };
    const closeBooking = () => {
        // A saved booking changes who is free, so read again.
        afterBooking.current = booking?.from || 'slot';
        setBooking(null);
        load();
    };

    const problem = current && weekProblem(current.week, current.school.name);
    const partial = current?.students.filter(student => student.timetable === 'partial') || [];
    const stale = current?.students.filter(student => student.stale.length) || [];
    const best = (current?.bestTimes || []).map(id => slots.find(slot => slot.id === id)).filter(Boolean);
    const thisWeek = defaultFinderWeek(new Date());
    const emptyState = directoryError || error ? null
        : !directory ? 'Loading schools…'
            : !schools.length ? 'No schools are set up yet. An admin adds them in Schools & Terms.'
                : !current ? 'Finding free times…'
                    : problem ? problem
                        : current.limit.overCap ? null
                            : !current.limit.matched ? (yearKey === ALL && classKey === ALL ? `No students are linked to ${current.school.name} yet. An admin links them in Schools & Terms.` : 'No students match these filters.')
                                : null;

    return (
        <div className={shared.container}>
            <header className={shared.header}>
                <h2>Free Time Finder</h2>
                <p>See which periods a group of students are free together, with the tutors who could take them, then book one. Only confirmed timetables count.</p>
            </header>

            <TableCard.Root className={styles.card}>
                <div className={styles.filters}>
                    <div className={styles.filter}>
                        <Select label="School" size="sm" placeholder="Choose a school" selectedKey={schoolKey} isDisabled={!schools.length}
                            onSelectionChange={changeSchool} items={schools.map(item => ({ id: item.id, label: item.name }))}>
                            {item => <Select.Item id={item.id} label={item.label} />}
                        </Select>
                        <p className={shared.hint}>One school at a time, as each has its own terms and bell times.</p>
                    </div>
                    <div className={styles.weekPicker} role="group" aria-labelledby="finderWeekLabel">
                        <span id="finderWeekLabel" className={shared.fieldLabel}>Week</span>
                        <div className={styles.weekRow}>
                            <Button color="secondary" size="sm" iconLeading={ChevronLeft} aria-label="Previous week" onPress={() => changeWeek(moveWeek(weekStart, -1))} />
                            <div className={styles.weekText} aria-live="polite">
                                <strong>{week ? weekRange(week) : weekStart}</strong>
                                <span data-outside={week && week.status !== 'school' ? true : undefined}>{week ? describeWeek(week) : ''}</span>
                            </div>
                            <Button color="secondary" size="sm" iconLeading={ChevronRight} aria-label="Next week" onPress={() => changeWeek(moveWeek(weekStart, 1))} />
                            <Button color="tertiary" size="sm" isDisabled={weekStart === thisWeek} onPress={() => changeWeek(thisWeek)}>This week</Button>
                        </div>
                    </div>
                    <Select label="Year level" size="sm" selectedKey={yearKey} onSelectionChange={changeFilter(setYearKey)} className={styles.filterNarrow}
                        items={[{ id: ALL, label: 'All years' }, ...YEAR_LEVELS.map(year => ({ id: String(year), label: `Year ${year}` }))]}>
                        {item => <Select.Item id={item.id} label={item.label} />}
                    </Select>
                    <Select label="Class" size="sm" selectedKey={classKey} onSelectionChange={changeFilter(setClassKey)} className={styles.filter}
                        items={[{ id: ALL, label: 'Any class' }, ...(classOptions.schoolId === schoolKey ? classOptions.classes : [])
                            .map(item => ({ id: item.id, label: `${item.label} · ${count(item.studentCount, 'student', 'students')}` }))]}>
                        {item => <Select.Item id={item.id} label={item.label} />}
                    </Select>
                    <RadioGroup aria-label="Counts as free" value={freeKey} onChange={changeFilter(setFreeKey)} orientation="horizontal" className={styles.freeChoice}>
                        <span className={shared.fieldLabel} aria-hidden="true">Counts as free</span>
                        <RadioButton value="both" label="Study and tutored periods" />
                        <RadioButton value="study" label="Study periods only" />
                    </RadioGroup>
                </div>

                <div className={styles.body} aria-busy={loading}>
                    {(directoryError || error) && <div className={shared.tableState} role="alert">
                        <span>{directoryError || error}</span>
                        <Button color="secondary" size="sm" onPress={directoryError ? loadDirectory : load}>Try again</Button>
                    </div>}
                    {emptyState && <div className={shared.tableState} role="status">{emptyState}</div>}
                    {current?.limit.overCap && <p className={styles.warning} role="status">
                        <AlertTriangle aria-hidden="true" /> {current.limit.matched} students match. The finder compares up to {FINDER_LIMITS.students} at a time,
                        so nothing is shown rather than an incomplete answer. Choose a year level or class to narrow it.
                    </p>}

                    {showResults && <>
                        <p className={styles.summary}>
                            Comparing <strong>{count(total, 'student', 'students')}</strong> at {current.school.name}
                            {current.free === 'study' ? ': study periods only.' : ': study and tutored periods.'}
                            {loading && ' Updating…'}
                        </p>
                        {current.missing.length > 0 && <div className={styles.warning} role="note">
                            <p><AlertTriangle aria-hidden="true" /> <strong>{current.missing.length} of {count(total, 'student', 'students')}</strong>{' '}
                                {current.missing.length === 1 ? 'has' : 'have'} no confirmed timetable for this week, so they never show as free:</p>
                            <ul>{current.missing.map(item => <li key={item.email}>{item.name} ({MISSING_TEXT[item.reason]})</li>)}</ul>
                            <Button color="secondary" size="sm" href="/timetables">Open Timetables</Button>
                        </div>}
                        {partial.length > 0 && <p className={styles.notice} role="note">
                            {list(partial.map(student => `${student.name}'s timetable covers only ${student.coveredDays.map(weekdayShort).join(', ')}`))} this week.
                        </p>}
                        {stale.length > 0 && <p className={styles.notice} role="note">
                            {list(stale.map(student => student.name))} {stale.length === 1 ? 'has' : 'have'} periods this school no longer has
                            ({list([...new Set(stale.flatMap(student => student.stale.map(entry => `${DAY_NAMES[entry.day]} ${entry.period}`)))])}). They are skipped; fix them on the Timetables page.
                        </p>}

                        <div className={styles.results} ref={resultsRef} data-compact={compact || undefined}>
                            <div className={styles.gridColumn}>
                                <h3 className={styles.sectionTitle}>Week</h3>
                                <div className={styles.dayPicker} role="group" aria-label="Day">
                                    {current.week.days.map(day => (
                                        <button key={day.day} type="button" aria-pressed={shownDay === day.day} aria-label={DAY_NAMES[day.day]}
                                            disabled={day.status !== 'school'} className={styles.dayButton} onClick={() => setPhoneDay(day.day)}>{DAY_SHORT[day.day]}</button>
                                    ))}
                                </div>
                                <div className={styles.gridRegion}>
                                    <FinderGrid week={current.week} slots={slots} total={total} selectedId={selectedId} shownDay={shownDay}
                                        compact={compact} onSelect={select} onShowDay={setPhoneDay} />
                                </div>
                                <p className={shared.hint}>{gridHint(compact)}</p>
                            </div>
                            <div className={styles.bestColumn}>
                                <h3 className={styles.sectionTitle} id="bestTimesHeading">Best times</h3>
                                {best.length ? <>
                                    <ol className={styles.bestList} aria-labelledby="bestTimesHeading">
                                        {best.map(slot => (
                                            <li key={slot.id}>
                                                <button type="button" className={styles.bestItem} aria-current={slot.id === selectedId ? 'true' : undefined} onClick={() => select(slot.id)}>
                                                    <span className={styles.bestWhen}>{`${shortDate(slot.date)}, ${slot.period}`} <span>{slot.startTime}–{slot.endTime}</span></span>
                                                    <span className={styles.bestCount}><strong>{slot.free.length} of {total}</strong> free
                                                        {slot.tutorsReady ? ` · ${count(slot.tutorsReady, 'tutor', 'tutors')}` : ' · no eligible tutor free'}</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ol>
                                    <p className={shared.hint}>
                                        Most students free together first, then times an eligible tutor is free. Periods already under way are left out.
                                        {current.bestTimesTotal > best.length && ` Showing the best ${best.length} of ${current.bestTimesTotal} times.`}
                                    </p>
                                </> : <p className={shared.hint}>None of these students is free in any period still to come this week.</p>}
                            </div>
                        </div>
                        {current.facts && <FinderPlan ref={planHeading} plan={plan} facts={current.facts} factsKey={current.factsKey} minGroup={minGroup} onMinGroup={setMinGroup}
                            classLabel={classKey !== ALL ? classOptions.classes.find(item => item.id === classKey)?.label : null}
                            onBook={bookProposal} loading={loading} notice={planNotice} onStale={load}
                            filters={planFilters} resetKey={plan ? current : null} studyFocus={studyFocus} focusChoice={focusChoice} />}
                        {selected ? <SlotDetail ref={detailHeading} slot={selected} total={total} students={students} tutorDays={current.tutorDays} onBook={openBooking} />
                            : <p className={styles.notice}>Choose a period or one of the best times to see who is free, who is not and why, and which tutors could take them.</p>}
                    </>}
                </div>
            </TableCard.Root>

            {booking && <FinderBooking request={booking} onClose={closeBooking} />}
        </div>
    );
};

export default FreeTimeFinder;
