'use client';

import React, { forwardRef, useEffect, useMemo, useState } from 'react';
import { CalendarPlus01 } from '@untitledui/icons';
import { Badge } from '@/components/untitled/badge';
import { Button } from '@/components/untitled/button';
import { Checkbox } from '@/components/untitled/checkbox';
import { RadioButton, RadioGroup } from '@/components/untitled/radio-buttons';
import { KIND_LABELS, LOCATION_TEXT, REASON_TEXT, count, longDate, sydneyTime } from './finderFormat';
import shared from '@/styles/schoolsAdmin.module.css';
import styles from '@/styles/finder.module.css';

const NO_TUTOR = 'none';
const range = item => `${sydneyTime(item.start)}–${sydneyTime(item.end)}`;
const year = student => (student?.yearLevel ? `Year ${student.yearLevel}` : null);
// A label that only repeats the kind ("Study") is not shown twice.
const kindText = item => (item.label && item.label.toLowerCase() !== KIND_LABELS[item.kind].toLowerCase() ? `${KIND_LABELS[item.kind]}: ${item.label}` : KIND_LABELS[item.kind]);
const names = (emails, students) => emails.map(email => students.get(email)?.name || email).join(', ');

const TutorDay = ({ intervals }) => (
    <span className={styles.tutorDay}>
        {intervals?.length ? `That day: ${intervals.map(item => `${range(item)} ${LOCATION_TEXT[item.locationType] || item.locationType}`).join(', ')}` : 'No other bookable time that day'}
    </span>
);

const TutorGroup = ({ title, tutors, students, tutorDays, date, children }) => (tutors.length > 0 && (
    <div className={styles.group}>
        <h5>{title} <span className={styles.groupCount}>({tutors.length})</span></h5>
        <ul className={styles.people}>
            {tutors.map(tutor => (
                <li key={tutor.email}>
                    <span className={styles.personName}>{tutor.name}</span>
                    {children(tutor, students)}
                    <TutorDay intervals={tutorDays[tutor.email]?.[date]} />
                </li>
            ))}
        </ul>
    </div>
));

/**
 * One period: who is free and how, who is not and why, which tutors can take it,
 * and the choices handed to the booking form. Nothing here saves anything.
 */
const SlotDetail = forwardRef(({ slot, total, students, tutorDays, onBook }, headingRef) => {
    const [chosen, setChosen] = useState(() => new Set(slot.free.map(item => item.email)));
    const [tutorKey, setTutorKey] = useState(NO_TUTOR);
    useEffect(() => { setChosen(new Set(slot.free.map(item => item.email))); setTutorKey(NO_TUTOR); }, [slot]);

    const groups = {
        ready: slot.tutors.filter(tutor => tutor.status === 'available' && tutor.eligible),
        notEligible: slot.tutors.filter(tutor => tutor.status === 'available' && !tutor.eligible),
        partial: slot.tutors.filter(tutor => tutor.status === 'partial'),
        booked: slot.tutors.filter(tutor => tutor.status === 'booked'),
    };
    // The scheduling service refuses a tutor who is not eligible for every booked student.
    const bookable = useMemo(() => slot.tutors.filter(tutor => tutor.status === 'available' && chosen.size > 0
        && !tutor.notEligibleFor.some(email => chosen.has(email))), [slot, chosen]);
    const tutor = bookable.find(item => item.email === tutorKey) || null;
    const toggle = (email, on) => setChosen(previous => {
        const next = new Set(previous);
        if (on) next.add(email); else next.delete(email);
        return next;
    });

    return (
        <section className={styles.detail} aria-labelledby="slotHeading">
            <div className={styles.detailHeader}>
                <h3 id="slotHeading" ref={headingRef} tabIndex={-1}>{`${longDate(slot.date)}, ${slot.period}`}</h3>
                <p className={shared.hint}>{`${slot.startTime}–${slot.endTime} · Term ${slot.term}, Week ${slot.week} · Week ${slot.letter}`
                    + (slot.past ? ' · Past' : slot.started ? ' · In progress' : '')}</p>
                <p className={styles.detailCount}><strong>{slot.free.length} of {count(total, 'student', 'students')}</strong> free together</p>
            </div>
            <div className={styles.detailColumns}>
                <div className={styles.group}>
                    <h4>Free <span className={styles.groupCount}>({slot.free.length})</span></h4>
                    {slot.free.length ? <ul className={styles.people}>
                        {slot.free.map(item => {
                            const student = students.get(item.email);
                            return <li key={item.email}>
                                <span className={styles.personName}>{student?.name || item.email}</span>
                                <span className={styles.personMeta}>
                                    {[year(student), kindText(item)].filter(Boolean).join(' · ')}
                                </span>
                                {item.pendingRequest && <span className={styles.personWarning}>
                                    {`Has a pending request ${range(item.pendingRequest)}. Booking this time declines it.`}
                                </span>}
                            </li>;
                        })}
                    </ul> : <p className={shared.hint}>Nobody is free in this period.</p>}
                </div>
                <div className={styles.group}>
                    <h4>Not free <span className={styles.groupCount}>({slot.unavailable.length})</span></h4>
                    {slot.unavailable.length ? <ul className={styles.people}>
                        {slot.unavailable.map(item => {
                            const student = students.get(item.email);
                            return <li key={item.email}>
                                <span className={styles.personName}>{student?.name || item.email}</span>
                                <span className={styles.personMeta}>
                                    {[year(student), REASON_TEXT[item.reason]].filter(Boolean).join(' · ')}
                                    {item.label && item.reason === 'class' && ` (${item.label})`}
                                    {item.booking && ` (${item.booking.title ? `${item.booking.title}, ` : ''}${range(item.booking)})`}
                                </span>
                            </li>;
                        })}
                    </ul> : <p className={shared.hint}>Everyone is free.</p>}
                </div>
                <div className={styles.group}>
                    <h4>Tutors</h4>
                    {!slot.tutors.length && <p className={shared.hint}>No tutor has availability in this period.</p>}
                    <TutorGroup title="Available for the whole period" tutors={groups.ready} students={students} tutorDays={tutorDays} date={slot.date}>
                        {item => <>
                            <span className={styles.personMeta}>{item.locations.map(location => LOCATION_TEXT[location] || location).join(' or ')}</span>
                            {item.pendingRequest && <span className={styles.personWarning}>{`Has a pending request ${range(item.pendingRequest)}. Booking this time declines it.`}</span>}
                        </>}
                    </TutorGroup>
                    <TutorGroup title="Available, but not eligible" tutors={groups.notEligible} students={students} tutorDays={tutorDays} date={slot.date}>
                        {(item, people) => <span className={styles.personWarning}>
                            {slot.free.length ? `Not eligible for ${names(item.notEligibleFor, people)}` : 'Nobody is free to check eligibility for'}
                        </span>}
                    </TutorGroup>
                    <TutorGroup title="Only part of the period" tutors={groups.partial} students={students} tutorDays={tutorDays} date={slot.date}>
                        {item => <span className={styles.personMeta}>{`Free ${item.overlap.map(range).join(', ')}`}</span>}
                    </TutorGroup>
                    <TutorGroup title="Already booked then" tutors={groups.booked} students={students} tutorDays={tutorDays} date={slot.date}>
                        {() => <span className={styles.personMeta}>Has availability, but is in another session</span>}
                    </TutorGroup>
                </div>
            </div>

            <div className={styles.book}>
                <h4>Book this time</h4>
                {slot.started ? <p className={shared.hint}>{slot.past ? 'This period is over' : 'This period is already under way'}, so it cannot be booked from here.</p>
                    : !slot.free.length ? <p className={shared.hint}>There is nobody free to book in this period.</p> : <>
                    <div className={styles.bookChoices}>
                        <fieldset className={styles.choiceGroup}>
                            <legend>Students</legend>
                            {slot.free.map(item => (
                                <Checkbox key={item.email} isSelected={chosen.has(item.email)} onChange={on => toggle(item.email, on)}
                                    label={students.get(item.email)?.name || item.email} />
                            ))}
                        </fieldset>
                        <div className={styles.choiceGroup}>
                            <RadioGroup aria-label="Tutor" value={tutor ? tutor.email : NO_TUTOR} onChange={setTutorKey}>
                                <span className={styles.choiceLegend} aria-hidden="true">Tutor</span>
                                <RadioButton value={NO_TUTOR} label="Choose in the form" />
                                {bookable.map(item => <RadioButton key={item.email} value={item.email} label={item.name}
                                    hint={item.locations.map(location => LOCATION_TEXT[location] || location).join(' or ')} />)}
                            </RadioGroup>
                            {!bookable.length && <p className={shared.hint}>No tutor eligible for these students is free for the whole period.</p>}
                        </div>
                    </div>
                    <div className={styles.bookActions}>
                        <Badge color="gray" size="sm">{`${count(chosen.size, 'student', 'students')}${tutor ? ` with ${tutor.name}` : ''}`}</Badge>
                        <Button color="primary" size="sm" iconLeading={CalendarPlus01} isDisabled={!chosen.size}
                            onPress={() => onBook({ slot, students: slot.free.filter(item => chosen.has(item.email)).map(item => students.get(item.email) || { email: item.email, name: item.email }), tutor })}>
                            Book this time
                        </Button>
                    </div>
                    <p className={shared.hint}>Opens the usual event form with these details filled in. Nothing is saved until you add the event there.</p>
                </>}
            </div>
        </section>
    );
});
SlotDetail.displayName = 'SlotDetail';

export default SlotDetail;
