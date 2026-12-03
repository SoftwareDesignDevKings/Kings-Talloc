'use client';

import React, { forwardRef, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarPlus01 } from '@untitledui/icons';
import { Button } from '@/components/untitled/button';
import { RadioButton, RadioGroup } from '@/components/untitled/radio-buttons';
import { PLAN_LIMITS, UNPLACED_REASONS } from '@/lib/schools/finderPlan';
import { UNPLACED_TEXT, count, shortDate, sydneyTime } from './finderFormat';
import { SessionFocus, StudyFocusStatus } from './StudyFocus';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/finder.module.css';

const MIN_GROUPS = [1, 2, 3];
const IDLE = { state: 'idle' };
const names = people => people.map(person => person.name).join(', ');
const when = item => `${shortDate(item.date)}, ${item.period}`;

export const STALE_TEXT = 'The figures have changed, so the page has been refreshed. Press Write a summary again.';
// Only what planFacts sends: see finderPlan.js.
export const SENT_TEXT = 'Written by Claude from these figures. Only counts, days, periods, times and the school\'s name are sent, never a student\'s, tutor\'s or class\'s name. Check the figures before acting.';

/**
 * Asks for a written summary only when staff press the button, with the key of the
 * figures on screen so the server can tell when they are out of date. A newer
 * request, a change of filters or of the finder's data, or leaving the page cancels
 * the one in flight, and its answer is dropped even if it still arrives.
 * `onStale` reads the finder again when the server's figures differ.
 */
const PlanSummary = ({ filters, factsKey, resetKey, onStale }) => {
    const [summary, setSummary] = useState(IDLE);
    const requestId = useRef(0);
    const controller = useRef(null);
    useEffect(() => {
        // The refresh that follows a stale answer keeps its message until staff ask again.
        setSummary(previous => (previous.state === 'stale' ? previous : IDLE));
        return () => { requestId.current += 1; controller.current?.abort(); };
    }, [resetKey]);

    const write = async () => {
        if (summary.state === 'loading') return;
        controller.current?.abort();
        const id = ++requestId.current;
        const current = new AbortController();
        controller.current = current;
        setSummary({ state: 'loading' });
        try {
            const response = await fetch('/api/finder/summary', {
                method: 'POST', cache: 'no-store', signal: current.signal,
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...filters, factsKey }),
            });
            const data = await response.json().catch(() => ({}));
            if (id !== requestId.current) return;
            if (response.ok && data.summary) setSummary({ state: 'done', summary: data.summary });
            else if (data.code === 'stale') { setSummary({ state: 'stale', message: STALE_TEXT }); onStale(); }
            else setSummary({ state: data.code === 'notConfigured' ? 'notConfigured' : 'error', message: data.message || 'The summary could not be written. Please try again.' });
        } catch {
            if (id === requestId.current) setSummary({ state: 'error', message: 'The summary could not be written. Check your connection and try again.' });
        }
    };

    const status = summary.state === 'loading' ? 'Writing a summary…' : summary.state === 'done' ? 'Summary written.' : summary.message || '';
    return (
        <div className={styles.planSummary}>
            <div className={styles.bookActions}>
                {/* Pending rather than disabled, so keyboard focus stays on the button while it writes. */}
                <Button color="secondary" size="sm" isLoading={summary.state === 'loading'} showTextWhileLoading onPress={write}>
                    {summary.state === 'done' ? 'Write again' : 'Write a summary'}
                </Button>
                <span className={shared.hint}>Sends Claude only counts, days, periods, times and the school&apos;s name.</span>
            </div>
            {/* Announces each change, including when the summary is ready below. */}
            <p className={summary.state === 'error' ? styles.planError : styles.planStatus} aria-live="polite" role="status">{status}</p>
            {summary.state === 'done' && <section className={styles.summaryPanel} aria-labelledby="planSummaryHeading">
                <h4 id="planSummaryHeading">{summary.summary.headline}</h4>
                {summary.summary.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
                {summary.summary.points.length > 0 && <ul>{summary.summary.points.map((text, index) => <li key={index}>{text}</li>)}</ul>}
                <p className={shared.hint}>{SENT_TEXT}</p>
            </section>}
        </div>
    );
};

// Tutors at the best time, never "no tutor" while one suits some of the students.
const tutorText = best => (best.tutorsForEveryone ? count(best.tutorsForEveryone, 'tutor for everyone', 'tutors for everyone')
    : best.tutorsForSome ? count(best.tutorsForSome, 'tutor for some of them', 'tutors for some of them') : 'no eligible tutor free');

const Glance = ({ facts, classLabel }) => {
    const notPlaced = Object.values(facts.notPlaced).reduce((sum, value) => sum + value, 0);
    const best = facts.bestTimes[0];
    const items = [
        // The class name comes from the page's own filters; it is never in the facts.
        classLabel && ['Class', classLabel],
        ['Students compared', `${facts.students}${facts.studentsWithoutTimetable ? ` (${facts.studentsWithoutTimetable} without a confirmed timetable)` : ''}`],
        ['Sessions suggested', `${facts.proposals.length}${facts.planFull ? ' (the most suggested at once)' : ''}`],
        ['Students placed', `${facts.studentsPlaced} of ${facts.students}`],
        ['Not placed', String(notPlaced)],
        best && ['Best time', `${best.day}, ${best.period}: ${best.freeCount} of ${best.of} free, ${tutorText(best)}`],
        facts.daysWithNoTutor.length > 0 && ['No tutor at all', facts.daysWithNoTutor.join(', ')],
        facts.pendingRequestWarnings > 0 && ['Pending requests affected', String(facts.pendingRequestWarnings)],
    ].filter(Boolean);
    return (
        <div>
            <h4 className={styles.planSubhead}>At a glance</h4>
            <dl className={styles.glance}>
                {items.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
            </dl>
        </div>
    );
};

/**
 * The suggested plan under the best times: a few sessions that place the most
 * students, the figures behind them, who is left out and why, and an optional
 * summary. "Review and book" opens the usual event form; nothing is booked here.
 * `plan` is null while a new smallest group is loading; `loading` is true while the
 * finder reads again; `notice` is a short message about the last booking attempt;
 * `studyFocus` is what the students should study, from Kings Track (useStudyFocus);
 * `focusChoice` ({ isChosen, choose }) is which suggestions add it to their booking.
 */
const FinderPlan = forwardRef(({ plan, facts, factsKey, classLabel, minGroup, onMinGroup, onBook, loading, notice, filters, resetKey, onStale, studyFocus, focusChoice }, headingRef) => {
    const groups = plan ? UNPLACED_REASONS.map(reason => [reason, plan.unplaced.filter(item => item.reason === reason)]).filter(([, people]) => people.length) : [];
    return (
        <section className={styles.plan} aria-labelledby="planHeading" aria-busy={!plan}>
            <div className={styles.planHeader}>
                <div>
                    <h3 id="planHeading" ref={headingRef} tabIndex={-1} className={styles.sectionTitle}>Suggested plan</h3>
                    <p className={shared.hint}>
                        Sessions that fit the most students, each with one tutor free for the whole period and eligible for everyone in it.
                        Students who already have a session this week are left out. Nothing is booked until you save it in the event form.
                    </p>
                </div>
                <RadioGroup aria-label="Smallest group" value={String(minGroup)} onChange={value => onMinGroup(Number(value))} orientation="horizontal" className={styles.planGroup}>
                    <span className={shared.fieldLabel} aria-hidden="true">Smallest group</span>
                    {MIN_GROUPS.map(size => <RadioButton key={size} value={String(size)} label={count(size, 'student', 'students')} />)}
                </RadioGroup>
            </div>

            {!plan ? <p className={shared.hint} role="status">Updating the suggestions…</p> : <>
                <Glance facts={facts} classLabel={classLabel} />
                <p className={styles.planError} aria-live="polite" role="status">{notice}</p>

                <div>
                    <h4 className={styles.planSubhead} id="planListHeading">Suggested sessions</h4>
                    {plan.proposals.length ? <ol className={styles.planList} aria-labelledby="planListHeading">
                        {plan.proposals.map(item => (
                            <li key={item.id} className={styles.planItem}>
                                <div className={styles.planItemText}>
                                    <span className={styles.bestWhen}>{when(item)} <span>{item.startTime}–{item.endTime}</span></span>
                                    <span><span className={styles.personMeta}>Tutor:</span> {item.tutor.name}</span>
                                    <span><span className={styles.personMeta}>{count(item.students.length, 'student', 'students')}:</span> {names(item.students)}</span>
                                    {item.warnings.map(warning => (
                                        <span key={warning.student.email} className={styles.personWarning}>
                                            <AlertTriangle aria-hidden="true" className={styles.inlineIcon} />
                                            {` ${warning.student.name} has a pending request ${sydneyTime(warning.start)}–${sydneyTime(warning.end)}. Booking this time declines it.`}
                                        </span>
                                    ))}
                                    {studyFocus?.state === 'done' && <SessionFocus proposal={item} focus={studyFocus} when={`${when(item)} with ${item.tutor.name}`}
                                        chosen={Boolean(focusChoice?.isChosen(item.id))} onChoose={on => focusChoice?.choose(item.id, on)} />}
                                </div>
                                {/* While the finder reads again the suggestion may be out of date: pending, so focus stays put. */}
                                <Button color="primary" size="sm" iconLeading={CalendarPlus01} isLoading={loading} showTextWhileLoading onPress={() => onBook(item)}
                                    aria-label={`Review and book ${when(item)} with ${item.tutor.name}`}>Review and book</Button>
                            </li>
                        ))}
                    </ol> : <p className={shared.hint}>
                        {minGroup > 1 ? `No period fits a group of ${minGroup} or more with an eligible tutor. Try a smaller group.` : 'No session can be suggested for this week. See who is not placed and why.'}
                    </p>}
                    {studyFocus && <StudyFocusStatus focus={studyFocus} />}
                    {plan.truncated && <p className={shared.hint}>{`Showing the first ${PLAN_LIMITS.proposals} suggestions. Book some, and the rest are suggested after the page updates.`}</p>}
                </div>

                {groups.length > 0 && <div>
                    <h4 className={styles.planSubhead}>Not placed</h4>
                    <ul className={styles.people}>
                        {groups.map(([reason, people]) => (
                            <li key={reason}>
                                <span className={styles.personName}>{`${UNPLACED_TEXT[reason]} (${people.length})`}</span>
                                <span className={styles.personMeta}>{names(people)}</span>
                            </li>
                        ))}
                    </ul>
                </div>}

                <PlanSummary filters={filters} factsKey={factsKey} resetKey={resetKey} onStale={onStale} />
            </>}
        </section>
    );
});
FinderPlan.displayName = 'FinderPlan';

export default FinderPlan;
