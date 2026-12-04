'use client';

import React, { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import useAuthSession from '@/hooks/useAuthSession';
import useModalActionStrategy from '@/hooks/useModalActionStrategy';
import { useAppData } from '@/contexts/AppDataContext';
import { CalendarFlow } from '@/lib/patterns/calendarStrategy';
import { SYDNEY_ZONE } from '@/lib/scheduling/eventRules';
import { buildPrefilledStaffFromTutorFilter } from '@/utils/calendarStaffPrefill';

/**
 * The calendar's own "Add New Event" form, opened with a finder period filled in.
 * Loaded only when staff first book, so the finder page does not carry the form.
 * Saving goes through the form's usual path; nothing here writes.
 */
const FinderBooking = ({ request, onClose }) => {
    const { session, userRole } = useAuthSession();
    const { watchCalendarData, calendarDateRange, setCalendarDateRange } = useAppData();
    const flow = useModalActionStrategy(CalendarFlow.CREATE_SHIFT);
    const [draft, setDraft] = useState(() => {
        const { slot, students, tutor, tutors, tutorIntervals, title, description } = request;
        const start = new Date(slot.start);
        const end = new Date(slot.end);
        // The calendar's prefill turns the chosen tutor into a staff option with its location.
        const prefilledStaff = tutor ? buildPrefilledStaffFromTutorFilter([{ value: tutor.email, label: tutor.name }], tutors,
            tutorIntervals.map(item => ({ ...item, tutor: tutor.email })), start, end, 'work') : [];
        // The description, like the title, is the form's own field: staff can change it before saving.
        return { ...flow.createDraft({ start, end, userEmail: session.user.email, prefilledStaff }), title, ...(description && { description }),
            students: students.map(student => ({ value: student.email, label: student.name })) };
    });

    // The form marks tutors free or not from the calendar's data, so it needs the booked
    // week loaded. Only widen the shared range when it does not already cover the week,
    // and put it back however the form goes away (closed, or the page left).
    useEffect(() => {
        const start = DateTime.fromISO(request.weekStart, { zone: SYDNEY_ZONE }).toJSDate();
        const end = DateTime.fromISO(request.weekEnd, { zone: SYDNEY_ZONE }).endOf('day').toJSDate();
        const previous = calendarDateRange;
        if (previous && +previous.start <= +start && +previous.end >= +end) {
            watchCalendarData?.();
            return undefined;
        }
        watchCalendarData?.({ start, end });
        return () => { if (previous) setCalendarDateRange?.(previous); };
    // Once per opened form: the range from before it opened is the one to restore.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return <flow.Modal mode="create" newEvent={draft} setNewEvent={setDraft} setShowModal={onClose} userEmail={session.user.email} userRole={userRole} />;
};

export default FinderBooking;
