import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminOrTeacherSession, getRequiredAdminSession } from '@/lib/security/serverAuth';
import { invalidateSchoolDirectory, readSchoolDirectory } from '@/lib/schools/schoolDirectory';
import { cleanSchool, validDocumentId } from '@/lib/schools/schoolValidation';

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const fail = (condition, message, status = 400) => { if (condition) throw Object.assign(new Error(message), { status }); };
const errorResponse = error => {
    if (!error.status) console.error('School change failed', error);
    return Response.json({ message: error.status ? error.message : 'The school could not be saved. Please retry.' }, { status: error.status || 500 });
};
const noStore = { headers: { 'Cache-Control': 'no-store' } };
// A transaction holds at most 500 writes, so a school delete removes at most this many timetables with it.
const MAX_SCHOOL_TIMETABLES = 400;

// Schools and term calendars for staff (cached server-side).
export async function GET() {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    try {
        return Response.json(await readSchoolDirectory(), noStore);
    } catch (error) {
        console.error('School directory failed', error);
        return Response.json({ message: 'Unable to load schools.' }, { status: 503 });
    }
}

export async function POST(request) {
    const { session, error } = await getRequiredAdminSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!['create', 'update'].includes(input?.mode) || (input.mode === 'update' && !validDocumentId(input.id)), 'Choose a valid school action.');
        const school = cleanSchool(input.school);
        const schools = adminDb.collection('schools');
        const ref = input.mode === 'create' ? schools.doc() : schools.doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const [current, calendar] = await Promise.all([transaction.get(ref), transaction.get(adminDb.collection('schoolCalendars').doc(school.calendarId))]);
            fail(input.mode === 'update' && !current.exists, 'This school no longer exists.', 404);
            fail(!calendar.exists, 'The chosen term calendar no longer exists.', 409);
            // A full replace, so removed overrides and weekday bell times do not linger.
            transaction.set(ref, { ...school, updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.user.email });
        });
        await invalidateSchoolDirectory();
        return Response.json({ message: 'School saved.', id: ref.id }, noStore);
    } catch (error) { return errorResponse(error); }
}

export async function DELETE(request) {
    const { error } = await getRequiredAdminSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!validDocumentId(input?.id), 'Choose a valid school.');
        const ref = adminDb.collection('schools').doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const [current, linked, timetables] = await Promise.all([
                transaction.get(ref),
                transaction.get(adminDb.collection('users').where('schoolId', '==', input.id).limit(1)),
                transaction.get(adminDb.collection('studentTimetables').where('schoolId', '==', input.id).limit(MAX_SCHOOL_TIMETABLES + 1)),
            ]);
            fail(!current.exists, 'This school no longer exists.', 404);
            fail(!linked.empty, 'Students are still linked to this school. Link them to another school first.', 409);
            fail(timetables.size > MAX_SCHOOL_TIMETABLES, 'This school has too many stored timetables to delete at once.', 409);
            // Timetables are drawn from this school's bell times and mean nothing without it.
            timetables.docs.forEach(doc => transaction.delete(doc.ref));
            transaction.delete(ref);
        });
        await invalidateSchoolDirectory();
        return Response.json({ message: 'School deleted.' }, noStore);
    } catch (error) { return errorResponse(error); }
}
