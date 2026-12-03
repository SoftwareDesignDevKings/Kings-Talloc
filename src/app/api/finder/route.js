import { DateTime } from 'luxon';
import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { accountRoles } from '@/lib/security/accountState';
import { readAccountDirectory } from '@/lib/security/accountDirectory';
import { readClassDirectory, readStudentEligibility } from '@/lib/canvas/canvasReference';
import { readAvailability } from '@/lib/scheduling/readAvailability';
import { availabilityCache } from '@/lib/scheduling/availabilityCache';
import { readTutorDirectory } from '@/lib/scheduling/tutorDirectory';
import { documentEvent } from '@/lib/scheduling/readSchedule';
import { SYDNEY_ZONE, emailOf, overlaps, studentEmails } from '@/lib/scheduling/eventRules';
import { readSchoolDirectory } from '@/lib/schools/schoolDirectory';
import { YEAR_LEVELS } from '@/lib/schools/schoolCalendar';
import { validDocumentId, validIsoDate } from '@/lib/schools/schoolValidation';
import { FREE_MODES, findFreeTime, finderWeek, selectStudents } from '@/lib/schools/freeTimeFinder';

const fail = (condition, message, status = 400) => { if (condition) throw Object.assign(new Error(message), { status }); };
const noStore = { headers: { 'Cache-Control': 'no-store' } };
// Firestore allows 30 values in an 'in' filter; the student cap keeps this to two queries.
const IN_LIMIT = 30;
// Generous per-query ceilings. Past them the answer would be incomplete, so it fails instead.
const MAX_TIMETABLES = 500;
const MAX_PENDING = 1000;

// As on the Timetables page: only enabled accounts with the student role have timetables.
const isActiveStudent = data => {
    if (!data || data.disabled === true) return false;
    const { defaultRole, userRoles } = accountRoles(data);
    return defaultRole === 'student' || userRoles.includes('student');
};
const classLabel = course => (course.courseCode ? `${course.name} (${course.courseCode})` : course.name);

const readTimetables = async emails => {
    const chunks = [];
    for (let index = 0; index < emails.length; index += IN_LIMIT) chunks.push(emails.slice(index, index + IN_LIMIT));
    const snapshots = await Promise.all(chunks.map(chunk => adminDb.collection('studentTimetables').where('studentEmail', 'in', chunk).limit(MAX_TIMETABLES).get()));
    fail(snapshots.some(snapshot => snapshot.size >= MAX_TIMETABLES), 'These students have too many timetables to compare at once.', 503);
    return snapshots.flatMap(snapshot => snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
};

// Pending requests last at most a day, so starts from the day before cover the week.
const readPendingRequests = async (start, end, emails) => {
    const snapshot = await adminDb.collection('studentEventRequests').where('approvalStatus', '==', 'pending')
        .where('start', '>=', new Date(+start - 86400000)).where('start', '<', end).limit(MAX_PENDING).get();
    fail(snapshot.size >= MAX_PENDING, 'There are too many pending requests this week to compare at once.', 503);
    const group = new Set(emails);
    return snapshot.docs.map(documentEvent).filter(event => overlaps(event, { start, end })
        && studentEmails(event).some(email => group.has(email)));
};

/**
 * Staff only, read only. `?schoolId=&week=YYYY-MM-DD` (any day of the week), with
 * optional `year`, `classId` and `free=both|study`: which of the school's students
 * are free together in each period that week, and which tutors could take them.
 */
export async function GET(request) {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    try {
        const params = new URL(request.url).searchParams;
        const schoolId = params.get('schoolId');
        fail(!validDocumentId(schoolId), 'Choose a school.');
        const weekParam = params.get('week');
        fail(!validIsoDate(weekParam) || weekParam < '2000-01-01' || weekParam > '2100-12-31', 'Choose a valid week.');
        const yearParam = params.get('year');
        const yearLevel = yearParam ? Number(yearParam) : null;
        fail(yearParam && !YEAR_LEVELS.includes(yearLevel), 'Year level must be from 7 to 12.');
        const classId = params.get('classId');
        fail(classId !== null && !validDocumentId(classId), 'Choose a valid class.');
        const free = params.get('free') ?? 'both';
        fail(!Object.hasOwn(FREE_MODES, free), 'Choose what counts as free.');

        const directory = await readSchoolDirectory();
        const school = directory.schools.find(item => item.id === schoolId);
        fail(!school, 'This school no longer exists.', 404);
        const calendar = directory.calendars.find(item => item.id === school.calendarId) || null;
        const week = finderWeek(school, calendar, weekParam);

        const [accounts, classes] = await Promise.all([readAccountDirectory(), readClassDirectory()]);
        const schoolStudents = accounts.filter(account => isActiveStudent(account) && account.schoolId === schoolId)
            .map(account => ({ ...account, email: emailOf(account.id) }));
        const schoolEmails = new Set(schoolStudents.map(student => student.email));
        // Only classes with students at this school are worth offering.
        const classOptions = classes.map(course => ({
            id: String(course.id), label: classLabel(course),
            studentCount: new Set((course.students || []).map(student => emailOf(student.email)).filter(email => schoolEmails.has(email))).size,
        })).filter(course => course.studentCount).sort((a, b) => a.label.localeCompare(b.label));
        const course = classId ? classes.find(item => String(item.id) === classId) : null;
        fail(classId && !course, 'This class is not synced from Canvas.', 404);
        const { students, matched, overCap, max } = selectStudents(schoolStudents, {
            schoolId, yearLevel, classEmails: course ? (course.students || []).map(student => student.email) : null,
        });

        const base = {
            school: { id: school.id, name: school.name }, week, free, classes: classOptions,
            limit: { max, matched, overCap }, students: [], missing: [], slots: [], bestTimes: [], bestTimesTotal: 0, tutors: [], tutorDays: {},
        };
        // Nothing to compare: skip the schedule reads.
        if (week.status !== 'school' || overCap || !students.length) return Response.json(base, noStore);

        const emails = students.map(student => student.email);
        const start = DateTime.fromISO(week.weekStart, { zone: SYDNEY_ZONE }).toJSDate();
        const end = DateTime.fromISO(week.weekEnd, { zone: SYDNEY_ZONE }).plus({ days: 1 }).toJSDate();
        const [timetables, schedule, pendingRequests, eligibility, tutorDirectory] = await Promise.all([
            readTimetables(emails),
            readAvailability(adminDb, start, end, null, emails, { cache: availabilityCache }),
            readPendingRequests(start, end, emails),
            Promise.all(emails.map(readStudentEligibility)),
            readTutorDirectory(),
        ]);
        const directoryByEmail = new Map(tutorDirectory.map(tutor => [emailOf(tutor.email), tutor]));
        const tutors = schedule.tutors.map(email => ({ email, name: directoryByEmail.get(email)?.name || email, roles: directoryByEmail.get(email)?.roles || ['tutor'] }))
            .sort((a, b) => a.name.localeCompare(b.name));
        const result = findFreeTime({
            school, calendar, weekStart: week.weekStart, students, timetables, free, now: new Date(),
            bookings: schedule.shifts, pendingRequests, tutors, availability: schedule.availability,
            eligibility: Object.fromEntries(emails.map((email, index) => [email, eligibility[index].eligibleTutorEmails || []])),
        });
        return Response.json({ ...base, ...result, tutors }, noStore);
    } catch (error) {
        if (error.status) return Response.json({ message: error.message }, { status: error.status });
        console.error('Free time finder failed', error);
        return Response.json({ message: 'Unable to find free times. Please retry.' }, { status: 503 });
    }
}
