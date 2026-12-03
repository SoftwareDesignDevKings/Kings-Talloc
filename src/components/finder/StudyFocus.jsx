'use client';

import React from 'react';
import { DateTime } from 'luxon';
import { Button } from '@/components/untitled/button';
import { Checkbox } from '@/components/untitled/checkbox';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';
import { focusDescription, sessionFocus, studentFocus } from '@/lib/schools/studyFocus';
import styles from '@/styles/finder.module.css';

export const FOCUS_SOURCE_TEXT = 'From Kings Track (Gradeo results). Shown to teachers and admins only.';
export const FOCUS_FAILED_TEXT = 'Study focus is unavailable right now.';
export const FOCUS_CHOICE_TEXT = 'Add the suggested focus to the booking (the tutor and students will see it)';

const resultDate = value => DateTime.fromISO(value, { zone: SYDNEY_ZONE, locale: 'en-AU' }).toFormat('d LLL yyyy');
const topicLine = summary => summary.topics.map(item => `${item.topic} (${item.count} of ${item.of})`).join(', ');
const marks = question => (question.mark != null && question.marksAvailable != null ? `${question.mark} of ${question.marksAvailable} marks` : null);
const questionLabel = question => `${question.exam ? `${question.exam}: ` : ''}${question.question}${question.part ? ` (part ${question.part})` : ''}`;
const evidence = topic => [
    topic.scorePct != null && `${Math.round(topic.scorePct)}%`,
    topic.predictedBand != null && `predicted Band ${topic.predictedBand}`,
    topic.limited && 'limited evidence',
].filter(Boolean).join(' · ');

// `unknown`: Kings Track was asked and does not know them. A student in neither list was
// not asked about (the server's plan has changed since), so nothing is said about them.
const StudentResults = ({ student, entry, unknown }) => {
    const topics = studentFocus(entry);
    if (!entry && !unknown) return null;
    return (
        <li>
            <span className={styles.personName}>{student.name}</span>
            {!entry ? <span className={styles.personMeta}>Not found in Kings Track</span>
                : !topics.length ? <span className={styles.personMeta}>No results yet</span>
                    : <>
                        {entry.lastResultAt && <span className={styles.personMeta}>Latest result {resultDate(entry.lastResultAt)}</span>}
                        <ul className={styles.focusTopics}>
                            {topics.map(topic => (
                                <li key={`${topic.topic}|${topic.syllabus}`}>
                                    <span>{topic.topic}{topic.syllabus && <span className={styles.personMeta}>{` · ${topic.syllabus}`}</span>}</span>
                                    {evidence(topic) && <span className={styles.personMeta}>{` · ${evidence(topic)}`}</span>}
                                    {topic.questions.length > 0 && <ul className={styles.focusQuestions}>
                                        {topic.questions.map((question, index) => (
                                            <li key={index}>
                                                {question.link
                                                    ? <a href={question.link} target="_blank" rel="noopener noreferrer">{questionLabel(question)}<span className={styles.srOnly}> (opens in a new tab)</span></a>
                                                    : questionLabel(question)}
                                                {marks(question) && <span className={styles.personMeta}>{` · ${marks(question)}`}</span>}
                                            </li>
                                        ))}
                                    </ul>}
                                </li>
                            ))}
                        </ul>
                    </>}
        </li>
    );
};

/**
 * What one suggested session's students should study: the topics they share, and,
 * behind a disclosure, each student's weakest topics with their marks. Staff only,
 * like the rest of the page; none of the marks go into the booking. When there is
 * something safe to suggest (see focusDescription), staff may tick to add it to the
 * booking's description; it is never added otherwise.
 * `focus`: the page's study focus once loaded; `when` names the session for screen
 * readers; `chosen` and `onChoose` are whether that tick is set, and setting it.
 */
export const SessionFocus = ({ proposal, focus, when, chosen, onChoose }) => {
    const summary = sessionFocus(proposal.students, focus.students, focus.unmatched);
    const unknown = new Set(focus.unmatched);
    return (
        <div className={styles.focus}>
            <span>
                <span className={styles.personMeta}>Suggested focus:</span>{' '}
                {summary.topics.length ? topicLine(summary) : 'no Kings Track results for these students yet'}
            </span>
            <details className={styles.focusDetails}>
                <summary>Show results by student<span className={styles.srOnly}>{`, ${when}`}</span></summary>
                <ul className={styles.focusStudents}>
                    {proposal.students.map(student => <StudentResults key={student.email} student={student} entry={focus.students[student.email]} unknown={unknown.has(student.email)} />)}
                </ul>
            </details>
            {focusDescription(summary) && <Checkbox isSelected={chosen} onChange={onChoose} label={FOCUS_CHOICE_TEXT} className={styles.focusChoice} />}
        </div>
    );
};

/**
 * One quiet line for the whole plan: loading, the source once loaded, or a failure with
 * a retry (in the route's own words when the hourly limit is reached). Nothing when not set up.
 */
export const StudyFocusStatus = ({ focus }) => {
    if (focus.state === 'off') return null;
    const text = { loading: 'Loading study focus…', done: FOCUS_SOURCE_TEXT, error: focus.message || FOCUS_FAILED_TEXT }[focus.state] || '';
    return (
        <div className={styles.focusStatus}>
            <p className={styles.planStatus} role="status" aria-live="polite">{text}</p>
            {focus.state === 'error' && <Button color="secondary" size="sm" onPress={focus.retry} aria-label="Try again to load study focus">Try again</Button>}
        </div>
    );
};
