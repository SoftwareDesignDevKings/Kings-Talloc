/**
 * Calendar event functions
 * All functions prefixed with 'calendarEvent'
 */

import {
    updateEventInFirestore,
    createEventInFirestore,
    createScheduledEventInFirestore,
    deleteEventFromFirestore,
    addEventException,
    setRecurringUntilDate,
    removeEmailNotification,
    queueEmailNotification,
} from '@/firestore/firestoreOperations';
import {
    createTeamsMeeting,
    updateTeamsMeeting,
    deleteTeamsMeeting,
    getTeamsMeetingOccurrenceId,
    updateTeamsMeetingOccurrence,
    deleteTeamsMeetingOccurrence,
    updateTeamsMeetingRecurrenceEndDate,
    removeSkippedTeamsOccurrences,
} from '@/utils/msTeams';

/**
 * Alert for a failed Teams update. Only the organiser's account can find their
 * meeting, so another admin or teacher saving the session gets a short note.
 */
export const teamsUpdateFailureAlert = (error, prefix) => error?.code === 'TEAMS_EVENT_NOT_FOUND'
    ? ['warning', 'Saved. The Teams meeting wasn’t changed because only its organiser can update it.']
    : ['error', `${prefix}: ${error?.message}`];

const timeOf = value => (value ? new Date(value).getTime() : null);
const emailsOf = event => [...(event.students || []), ...(event.staff || [])].map(p => p.value || p).sort().join();

// Only these fields reach the Teams meeting, so other edits (such as completion status) need no sync.
export const teamsMeetingChanged = (before, after) => before.title !== after.title
    || (before.description || '') !== (after.description || '')
    || timeOf(before.start) !== timeOf(after.start)
    || timeOf(before.end) !== timeOf(after.end)
    || emailsOf(before) !== emailsOf(after)
    || (before.recurring || null) !== (after.recurring || null)
    || timeOf(before.until) !== timeOf(after.until)
    || (before.occurenceNum || null) !== (after.occurenceNum || null);

/**
 * Determines event type and Firestore collection name
 */
export const calendarEventGetType = (event) => {
    const isAvailability = !!event.tutor;
    const isStudentRequest = !!event.isStudentRequest;

    let collectionName = 'shifts';
    if (isAvailability) {
        collectionName = 'tutorAvailabilities';
    } else if (isStudentRequest) {
        collectionName = 'studentEventRequests';
    }

    return { isAvailability, isStudentRequest, collectionName };
};


/**
 * Get default event data based on user role
 */
export const calendarEventGetDefaults = (slotInfo, userRole, userEmail) => {
    const start = slotInfo.start;
    let end = slotInfo.end;

    // Default to 1 hour if slot is 30 minutes
    const duration = (end - start) / (1000 * 60);
    if (duration === 30) {
        end = new Date(start.getTime() + 60 * 60 * 1000);
    }

    if (userRole === 'tutor') {
        return {
            title: 'Availability',
            start,
            end,
            tutor: userEmail,
            workType: ['work'],
            locationType: '',
        };
    }

    if (userRole === 'student') {
        return {
            title: '',
            start,
            end,
            description: '',
            staff: [],
            students: [{ value: userEmail, label: userEmail }],

            createdByStudent: true,
            approvalStatus: 'pending',
            workStatus: 'notCompleted',
            locationType: '',
        };
    }

    // Teacher
    return {
        title: '',
        start,
        end,
        description: '',

        staff: [],
        classes: [],
        students: [],



        workStatus: 'notCompleted',
        workType: 'work',
        locationType: '',
    };
};


/**
 * Update event state optimistically
 */
export const calendarEventUpdateState = (
    eventId,
    updatedEvent,
    isAvailability,
    isStudentRequest,
    { setAllEvents, setAvailabilities, setStudentRequests },
) => {
    if (isAvailability) {
        setAvailabilities((prev) =>
            prev.map((avail) => (avail.id === eventId ? updatedEvent : avail)),
        );
    } else if (isStudentRequest) {
        setStudentRequests((prev) => prev.map((req) => (req.id === eventId ? updatedEvent : req)));
    } else {
        setAllEvents((prev) => prev.map((evt) => (evt.id === eventId ? updatedEvent : evt)));
    }
};

/**
 * Revert event state on error
 */
export const calendarEventRevertState = (
    previousEvents,
    previousAvailabilities,
    previousStudentRequests,
    isAvailability,
    isStudentRequest,
    { setAllEvents, setAvailabilities, setStudentRequests },
) => {
    if (isAvailability) {
        setAvailabilities(previousAvailabilities);
    } else if (isStudentRequest) {
        setStudentRequests(previousStudentRequests);
    } else {
        setAllEvents(previousEvents);
    }
};

// A session detached from a recurring series keeps the series' Teams ID. Passing its
// saved start tells the server to act on that one occurrence, never the whole series.
const singleSessionTeamsTarget = event => event.recurring ? { series: true } : { occurrenceStart: event.start };

/**
 * Update Teams meeting if exists
 */
export const calendarEventUpdateTeamsMeeting = async (
    event,
    start,
    end,
    isAvailability,
    isStudentRequest,
    { addAlert },
) => {
    if (!event.teamsEventId || isAvailability || isStudentRequest) return;

    const subject = event.title;
    const description = event.description || '';
    const startTime = new Date(start).toISOString();
    const endTime = new Date(end).toISOString();
    const attendees = [...(event.students || []), ...(event.staff || [])].map((p) => p.value || p);

    try {
        if (event.isRecurringInstance) {
            const occurrenceId = await getTeamsMeetingOccurrenceId(event.teamsEventId, event.start);
            await updateTeamsMeetingOccurrence(occurrenceId, subject, description, startTime, endTime, attendees);
        } else {
            await updateTeamsMeeting(event.teamsEventId, subject, description, startTime, endTime, attendees, null, singleSessionTeamsTarget(event));
        }
        addAlert('success', 'Teams meeting updated successfully');
    } catch (error) {
        console.error('Failed to update Teams meeting:', error);
        addAlert(...teamsUpdateFailureAlert(error, 'Event saved, but Teams could not update'));
    }
};

const teamsRecurrenceOptions = event => event.recurring ? {
    recurring: event.recurring,
    until: event.until,
    occurenceNum: event.occurenceNum,
    eventExceptions: event.eventExceptions || [],
} : null;

/**
 * Create Teams meeting for a new event
 */
export const calendarEventCreateTeamsMeeting = async (eventId, eventData, { addAlert }) => {

    if (!eventData.createTeamsMeeting) {
        return;
    }

    const attendeesEmailArr = [...(eventData.students || []), ...(eventData.staff || [])].map(
        (p) => p.value || p,
    );

    // Build recurrence options if event is recurring
    const recurrenceOptions = teamsRecurrenceOptions(eventData);

    try {
        const result = await createTeamsMeeting(
            eventData.title,
            eventData.description || '',
            new Date(eventData.start).toISOString(),
            new Date(eventData.end).toISOString(),
            attendeesEmailArr,
            recurrenceOptions,
        );

        await updateEventInFirestore(eventId, {
            teamsEventId: result.teamsEventId,
            teamsJoinUrl: result.joinUrl,
        });
        // Save the series ID before cleanup so a failed follow-up can retry an update.
        await removeSkippedTeamsOccurrences(result.teamsEventId, new Date(eventData.start).toISOString(), recurrenceOptions);

        addAlert(
            'success',
            eventData.recurring
                ? 'Recurring event and Teams meeting series created successfully'
                : 'Teams meeting created successfully'
        );
    } catch (error) {
        console.error('Failed to create Teams meeting:', error);
        addAlert('error', `Event saved, but Teams setup could not finish: ${error.message}`);
    }
};

/**
 * Handle Teams meeting when updating an existing event
 */
export const calendarEventHandleTeamsMeetingUpdate = async (eventToEdit, eventData, { addAlert }) => {
    const attendeesEmailArr = [...(eventData.students || []), ...(eventData.staff || [])].map(
        (p) => p.value || p,
    );

    // Case 1: User unchecked "Create Teams Meeting" - delete existing meeting
    if (!eventData.createTeamsMeeting && eventToEdit.teamsEventId) {
        try {
            await deleteTeamsMeeting(eventToEdit.teamsEventId, singleSessionTeamsTarget(eventToEdit));
            await updateEventInFirestore(eventToEdit.id, {
                teamsEventId: null,
                teamsJoinUrl: null,
            });
            addAlert('success', 'Teams meeting deleted successfully');
        } catch (error) {
            console.error('Failed to delete Teams meeting:', error);
            addAlert('error', `Failed to delete Teams meeting: ${error.message}`);
        }
        return;
    }

    // Case 2: Event needs Teams meeting (approval or createTeamsMeeting flag)
    if (
        (eventData.approvalStatus === 'approved' && eventToEdit.approvalStatus !== 'approved') ||
        eventData.createTeamsMeeting
    ) {
        if (eventToEdit.teamsEventId) {
            if (!teamsMeetingChanged(eventToEdit, eventData)) return;
            // Update existing Teams meeting
            try {
                // Build recurrence options if event is recurring
                const recurrenceOptions = teamsRecurrenceOptions(eventData);

                await updateTeamsMeeting(
                    eventToEdit.teamsEventId,
                    eventData.title,
                    eventData.description || '',
                    new Date(eventData.start).toISOString(),
                    new Date(eventData.end).toISOString(),
                    attendeesEmailArr,
                    recurrenceOptions,
                    eventToEdit.recurring ? {} : singleSessionTeamsTarget(eventToEdit),
                );
                addAlert('success', 'Teams meeting updated successfully');
            } catch (error) {
                console.error('Failed to update Teams meeting:', error);
                addAlert(...teamsUpdateFailureAlert(error, 'Failed to update Teams meeting'));
            }
        } else {
            // Create new Teams meeting
            try {
                await calendarEventCreateTeamsMeeting(eventToEdit.id, { ...eventData, createTeamsMeeting: true }, { addAlert });
            } catch (error) {
                console.error('Failed to create Teams meeting:', error);
                addAlert('error', `Event saved, but Teams setup could not finish: ${error.message}`);
            }
        }
    }
};

/**
 * Handle event drop (drag and drop)
 */
export const calendarEventHandleDrop = async (
    { event, start, end },
    updateOption,
    {
        userRole,
        allEvents,
        availabilities,
        studentRequests,
        setAllEvents,
        setAvailabilities,
        setStudentRequests,
        addAlert,
    },
) => {
    const { isAvailability, isStudentRequest, collectionName } = calendarEventGetType(event);

    // Permission checks — Firestore already ensures users only receive events they own
    if (userRole === 'student' && !isStudentRequest) return;
    if (userRole === 'tutor' && !isAvailability) return;

    const duration = event.end - event.start;
    const updatedEnd = new Date(start.getTime() + duration);
    const updatedEvent = { ...event, start, end: updatedEnd };

    const previousEvents = [...allEvents];
    const previousAvailabilities = [...availabilities];
    const previousStudentRequests = [...studentRequests];

    calendarEventUpdateState(event.id, updatedEvent, isAvailability, isStudentRequest, {
        setAllEvents,
        setAvailabilities,
        setStudentRequests,
    });

    try {
        if (event.isRecurringInstance && event.recurringEventId) {
            if (updateOption === 'this') {
                await addEventException(
                    event.recurringEventId,
                    event.occurrenceIndex,
                    collectionName,
                );
                const {
                    id,
                    recurringEventId,
                    isRecurringInstance,
                    occurrenceIndex,
                    recurring,
                    eventExceptions,
                    until,
                    teamsEventId,
                    teamsJoinUrl,
                    ...eventWithoutRecurringFields
                } = event;
                const newEvent = {
                    ...eventWithoutRecurringFields,
                    start: new Date(start),
                    end: updatedEnd,
                };
                await createEventInFirestore(newEvent, collectionName);

                // Update the Teams occurrence for this instance
                if (teamsEventId && !isAvailability && !isStudentRequest) {
                    try {
                        const attendees = [
                            ...(event.students || []),
                            ...(event.staff || []),
                        ].map((p) => p.value || p);

                        // Get the occurrence ID for this specific instance
                        const occurrenceId = await getTeamsMeetingOccurrenceId(
                            teamsEventId,
                            event.start,
                        );

                        // Update this specific occurrence
                        await updateTeamsMeetingOccurrence(
                            occurrenceId,
                            event.title,
                            event.description || '',
                            new Date(start).toISOString(),
                            updatedEnd.toISOString(),
                            attendees,
                        );

                        addAlert('success', 'Event moved and Teams occurrence updated');
                    } catch (error) {
                        console.error('Failed to update Teams meeting for instance:', error);
                        addAlert('error', `Event moved but Teams meeting failed: ${error.message}`);
                    }
                }
            } else if (updateOption === 'thisAndFuture') {
                const untilDate = new Date(event.start);
                untilDate.setDate(untilDate.getDate() - 1);
                await setRecurringUntilDate(event.recurringEventId, untilDate, collectionName);
                const {
                    id,
                    recurringEventId,
                    isRecurringInstance,
                    occurrenceIndex,
                    eventExceptions,
                    teamsEventId,
                    teamsJoinUrl,
                    ...eventWithoutInstanceFields
                } = event;
                const newEvent = {
                    ...eventWithoutInstanceFields,
                    start: new Date(start),
                    end: updatedEnd,
                };
                const committed = await createScheduledEventInFirestore(newEvent, collectionName);
                const newDocId = committed.id;
                const savedEvent = committed.eventData || newEvent;

                // Update Teams: end the old series and create a new one
                if (teamsEventId && !isAvailability && !isStudentRequest) {
                    try {
                        const attendees = [
                            ...(event.students || []),
                            ...(event.staff || []),
                        ].map((p) => p.value || p);

                        // End the original series one day before this occurrence
                        await updateTeamsMeetingRecurrenceEndDate(teamsEventId, untilDate);

                        // Create a new Teams meeting series for the new recurring event
                        const recurrenceOptions = teamsRecurrenceOptions(savedEvent);

                        const result = await createTeamsMeeting(
                            event.title,
                            event.description || '',
                            new Date(start).toISOString(),
                            updatedEnd.toISOString(),
                            attendees,
                            recurrenceOptions,
                        );

                        // Store the NEW teamsEventId with the new recurring event
                        await updateEventInFirestore(newDocId, {
                            teamsEventId: result.teamsEventId,
                            teamsJoinUrl: result.joinUrl,
                        });
                        await removeSkippedTeamsOccurrences(result.teamsEventId, new Date(savedEvent.start).toISOString(), recurrenceOptions);
                        addAlert('success', 'Future events moved and new Teams series created');
                    } catch (error) {
                        console.error('Failed to update Teams meeting for future events:', error);
                        addAlert(
                            'error',
                            `Events moved but Teams meeting failed: ${error.message}`
                        );
                    }
                }
            }
        } else {
            await updateEventInFirestore(
                event.id,
                {
                    start: new Date(start),
                    end: updatedEnd,
                },
                collectionName,
            );

            await calendarEventUpdateTeamsMeeting(
                event,
                start,
                updatedEnd,
                isAvailability,
                isStudentRequest,
                { addAlert },
            );
        }
    } catch (error) {
        console.error('Failed to update event:', error);
        calendarEventRevertState(
            previousEvents,
            previousAvailabilities,
            previousStudentRequests,
            isAvailability,
            isStudentRequest,
            { setAllEvents, setAvailabilities, setStudentRequests },
        );
    }
};

/**
 * Handle event resize
 */
export const calendarEventHandleResize = async (
    { event, start, end },
    updateOption,
    {
        userRole,
        allEvents,
        availabilities,
        studentRequests,
        setAllEvents,
        setAvailabilities,
        setStudentRequests,
        addAlert,
    },
) => {
    const { isAvailability, isStudentRequest, collectionName } = calendarEventGetType(event);

    // Permission checks — Firestore already ensures users only receive events they own
    if (userRole === 'student' && !isStudentRequest) return;
    if (userRole === 'tutor' && !isAvailability) return;

    const updatedEvent = { ...event, start, end };

    const previousEvents = [...allEvents];
    const previousAvailabilities = [...availabilities];
    const previousStudentRequests = [...studentRequests];

    calendarEventUpdateState(event.id, updatedEvent, isAvailability, isStudentRequest, {
        setAllEvents,
        setAvailabilities,
        setStudentRequests,
    });

    try {
        if (event.isRecurringInstance && event.recurringEventId) {
            if (updateOption === 'this') {
                await addEventException(
                    event.recurringEventId,
                    event.occurrenceIndex,
                    collectionName,
                );
                const {
                    id,
                    recurringEventId,
                    isRecurringInstance,
                    occurrenceIndex,
                    recurring,
                    eventExceptions,
                    until,
                    teamsEventId,
                    teamsJoinUrl,
                    ...eventWithoutRecurringFields
                } = event;
                const newEvent = {
                    ...eventWithoutRecurringFields,
                    start: new Date(start),
                    end: new Date(end),
                };
                await createEventInFirestore(newEvent, collectionName);

                // Update the Teams occurrence for this instance
                if (teamsEventId && !isAvailability && !isStudentRequest) {
                    try {
                        const attendees = [
                            ...(event.students || []),
                            ...(event.staff || []),
                        ].map((p) => p.value || p);

                        // Get the occurrence ID for this specific instance
                        const occurrenceId = await getTeamsMeetingOccurrenceId(
                            teamsEventId,
                            event.start,
                        );

                        // Update this specific occurrence
                        await updateTeamsMeetingOccurrence(
                            occurrenceId,
                            event.title,
                            event.description || '',
                            new Date(start).toISOString(),
                            new Date(end).toISOString(),
                            attendees,
                        );

                        addAlert('success', 'Event resized and Teams occurrence updated');
                    } catch (error) {
                        console.error('Failed to update Teams meeting for instance:', error);
                        addAlert('error', `Event resized but Teams meeting failed: ${error.message}`);
                    }
                }
            } else if (updateOption === 'thisAndFuture') {
                const untilDate = new Date(event.start);
                untilDate.setDate(untilDate.getDate() - 1);
                await setRecurringUntilDate(event.recurringEventId, untilDate, collectionName);
                const {
                    id,
                    recurringEventId,
                    isRecurringInstance,
                    occurrenceIndex,
                    eventExceptions,
                    teamsEventId,
                    teamsJoinUrl,
                    ...eventWithoutInstanceFields
                } = event;
                const newEvent = {
                    ...eventWithoutInstanceFields,
                    start: new Date(start),
                    end: new Date(end),
                };
                const committed = await createScheduledEventInFirestore(newEvent, collectionName);
                const newDocId = committed.id;
                const savedEvent = committed.eventData || newEvent;

                // Update Teams: end the old series and create a new one
                if (teamsEventId && !isAvailability && !isStudentRequest) {
                    try {
                        const attendees = [
                            ...(event.students || []),
                            ...(event.staff || []),
                        ].map((p) => p.value || p);

                        // End the original series one day before this occurrence
                        await updateTeamsMeetingRecurrenceEndDate(teamsEventId, untilDate);

                        // Create a new Teams meeting series for the new recurring event
                        const recurrenceOptions = teamsRecurrenceOptions(savedEvent);

                        const result = await createTeamsMeeting(
                            event.title,
                            event.description || '',
                            new Date(start).toISOString(),
                            new Date(end).toISOString(),
                            attendees,
                            recurrenceOptions,
                        );

                        // Store the NEW teamsEventId with the new recurring event
                        await updateEventInFirestore(newDocId, {
                            teamsEventId: result.teamsEventId,
                            teamsJoinUrl: result.joinUrl,
                        });
                        await removeSkippedTeamsOccurrences(result.teamsEventId, new Date(savedEvent.start).toISOString(), recurrenceOptions);
                        addAlert('success', 'Future events resized and new Teams series created');
                    } catch (error) {
                        console.error('Failed to update Teams meeting for future events:', error);
                        addAlert(
                            'error',
                            `Events resized but Teams meeting failed: ${error.message}`
                        );
                    }
                }
            }
        } else {
            await updateEventInFirestore(
                event.id,
                {
                    start: new Date(start),
                    end: new Date(end),
                },
                collectionName,
            );

            await calendarEventUpdateTeamsMeeting(
                event,
                start,
                end,
                isAvailability,
                isStudentRequest,
                {
                    addAlert,
                },
            );
        }
    } catch (error) {
        console.error('Failed to update event:', error);
        calendarEventRevertState(
            previousEvents,
            previousAvailabilities,
            previousStudentRequests,
            isAvailability,
            isStudentRequest,
            { setAllEvents, setAvailabilities, setStudentRequests },
        );
    }
};

/**
 * Handle event deletion
 */
export const calendarEventHandleDelete = async (
    eventToDelete,
    deleteOption,
    { setAllEvents, setAvailabilities, setStudentRequests, addAlert },
) => {
    if (!eventToDelete || !eventToDelete.id) return;

    const { isAvailability, isStudentRequest, collectionName } =
        calendarEventGetType(eventToDelete);
    const recurringEventId = eventToDelete.recurringEventId;
    const hasRecurring = !!eventToDelete.recurring;

    try {
        if (hasRecurring && deleteOption === 'all') {
            const seriesId = recurringEventId || eventToDelete.id;
            await deleteEventFromFirestore(seriesId, collectionName);
            await removeEmailNotification(seriesId);

            // Delete Teams meeting if the original recurring event had one
            if (eventToDelete.teamsEventId && !isAvailability && !isStudentRequest) {
                try {
                    await deleteTeamsMeeting(eventToDelete.teamsEventId, { series: true });
                    addAlert('success', 'Recurring event and Teams meeting deleted successfully');
                } catch (error) {
                    console.error('Failed to delete Teams meeting:', error);
                    addAlert('error', `Event deleted but Teams meeting failed: ${error.message}`);
                }
            }

            setAllEvents((prev) =>
                prev.filter(
                    (event) =>
                        event.id !== seriesId &&
                        event.recurringEventId !== seriesId,
                ),
            );
        } else if (recurringEventId && deleteOption === 'thisAndFuture') {
            const untilDate = new Date(eventToDelete.start);
            untilDate.setDate(untilDate.getDate() - 1);
            await setRecurringUntilDate(recurringEventId, untilDate, collectionName);

            // Update the end date of the Teams meeting series
            if (eventToDelete.teamsEventId && !isAvailability && !isStudentRequest) {
                try {
                    await updateTeamsMeetingRecurrenceEndDate(
                        eventToDelete.teamsEventId,
                        untilDate,
                    );
                    addAlert('success', 'Future occurrences and Teams meeting series updated');
                } catch (error) {
                    console.error('Failed to update Teams meeting recurrence:', error);
                    addAlert(
                        'error',
                        `Future occurrences deleted but updating Teams meeting failed: ${error.message}`
                    );
                }
            } else {
                addAlert('success', 'Future occurrences deleted successfully');
            }

            setAllEvents((prev) =>
                prev.filter((event) => {
                    if (
                        event.recurringEventId !== recurringEventId &&
                        event.id !== recurringEventId
                    )
                        return true;
                    if (event.id === recurringEventId) return true;
                    if (
                        event.recurringEventId === recurringEventId &&
                        event.occurrenceIndex >= eventToDelete.occurrenceIndex
                    )
                        return false;
                    return true;
                }),
            );
        } else if (recurringEventId) {
            // Delete just this instance
            await addEventException(
                recurringEventId,
                eventToDelete.occurrenceIndex,
                collectionName,
            );

            // Delete the specific Teams meeting occurrence
            if (eventToDelete.teamsEventId && !isAvailability && !isStudentRequest) {
                try {
                    // Get the occurrence ID for this specific instance
                    const occurrenceId = await getTeamsMeetingOccurrenceId(
                        eventToDelete.teamsEventId,
                        eventToDelete.start,
                    );
                    // Delete this specific occurrence
                    await deleteTeamsMeetingOccurrence(occurrenceId);
                    addAlert('success', 'Event instance and Teams occurrence deleted successfully');
                } catch (error) {
                    console.error('Failed to delete Teams meeting occurrence:', error);
                    addAlert(
                        'error',
                        `Event instance deleted but Teams occurrence deletion failed: ${error.message}`
                    );
                }
            } else {
                addAlert('success', 'Event instance deleted successfully');
            }

            setAllEvents((prev) => prev.filter((event) => event.id !== eventToDelete.id));
        } else {
            await deleteEventFromFirestore(eventToDelete.id, collectionName);

            if (eventToDelete.teamsEventId && !isAvailability && !isStudentRequest) {
                try {
                    await deleteTeamsMeeting(eventToDelete.teamsEventId, singleSessionTeamsTarget(eventToDelete));
                    addAlert('success', 'Event and Teams meeting deleted successfully');
                } catch (error) {
                    console.error('Failed to delete Teams meeting:', error);
                    addAlert('error', `Event deleted but Teams meeting failed: ${error.message}`);
                }
            }

            if (isAvailability) {
                setAvailabilities((prev) => prev.filter((a) => a.id !== eventToDelete.id));
            } else if (isStudentRequest) {
                setStudentRequests((prev) => prev.filter((r) => r.id !== eventToDelete.id));
            } else {
                setAllEvents((prev) => prev.filter((e) => e.id !== eventToDelete.id));
            }
        }

        await removeEmailNotification(eventToDelete.id);
    } catch (error) {
        console.error('Failed to delete event:', error);
        throw error;
    }
};

/**
 * Duplicate event
 */
export const calendarEventHandleDuplicate = async (
    event,
    { userRole, userEmail, availabilities, allEvents, setAvailabilities, setAllEvents },
) => {
    const nextDayStart = new Date(event.start);
    nextDayStart.setDate(nextDayStart.getDate() + 1);

    const nextDayEnd = new Date(event.end);
    nextDayEnd.setDate(nextDayEnd.getDate() + 1);

    // Handle tutor availability duplication — Firestore ensures only own availabilities are received
    if (event.tutor && userRole === 'tutor') {
        const { id, entityType, originalAvailabilityId, ...eventData } = event;
        const availabilityData = {
            ...eventData,
            start: nextDayStart,
            end: nextDayEnd,
        };

        try {
            const docId = await createEventInFirestore(availabilityData, 'tutorAvailabilities');
            availabilityData.id = docId;
            setAvailabilities([...availabilities, { ...availabilityData, id: docId }]);
        } catch (error) {
            console.error('Failed to duplicate availability:', error);
        }
        return;
    }

    // Handle regular event duplication (teachers only)
    if (!event.tutor && userRole === 'teacher') {
        const eventData = {
            ...event,
            start: nextDayStart,
            end: nextDayEnd,


            recurring: null,  // Duplicated shifts should always be non-recurring
            until: null,
            isRecurringInstance: false,
            recurringEventId: null,
        };

        try {
            const docId = await createEventInFirestore(eventData);
            eventData.id = docId;
            setAllEvents([...allEvents, { ...eventData, id: docId }]);
            await queueEmailNotification(eventData, 'allocated', userEmail);

            if (eventData.approvalStatus === 'approved') {
                const subject = eventData.title;
                const description = eventData.description || '';
                const startTime = new Date(eventData.start).toISOString();
                const endTime = new Date(eventData.end).toISOString();
                const attendeesEmailArr = [...eventData.students, ...eventData.staff].map(
                    (p) => p.value,
                );

                await createTeamsMeeting(
                    { ...eventData, id: docId },
                    subject,
                    description,
                    startTime,
                    endTime,
                    attendeesEmailArr,
                );
            }
        } catch (error) {
            console.error('Failed to duplicate event:', error);
        }
    }
};
