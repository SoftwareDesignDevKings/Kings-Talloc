import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminOrTeacherSession, getRequiredAdminSession } from '@/lib/security/serverAuth';
import { invalidateSchoolDirectory, readSchoolDirectory } from '@/lib/schools/schoolDirectory';
import { cleanCalendar, validDocumentId } from '@/lib/schools/schoolValidation';

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const fail = (condition, message, status = 400) => { if (condition) throw Object.assign(new Error(message), { status }); };
const errorResponse = error => {
    if (!error.status) console.error('Term calendar change failed', error);
    return Response.json({ message: error.status ? error.message : 'The term calendar could not be saved. Please retry.' }, { status: error.status || 500 });
};
const noStore = { headers: { 'Cache-Control': 'no-store' } };

// Term calendars for staff, from the same cached directory as /api/schools.
export async function GET() {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    try {
        return Response.json({ calendars: (await readSchoolDirectory()).calendars }, noStore);
    } catch (error) {
        console.error('Term calendar directory failed', error);
        return Response.json({ message: 'Unable to load term calendars.' }, { status: 503 });
    }
}

export async function POST(request) {
    const { session, error } = await getRequiredAdminSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!['create', 'update'].includes(input?.mode) || (input.mode === 'update' && !validDocumentId(input.id)), 'Choose a valid term calendar action.');
        const calendar = cleanCalendar(input.calendar);
        const calendars = adminDb.collection('schoolCalendars');
        const ref = input.mode === 'create' ? calendars.doc() : calendars.doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const current = await transaction.get(ref);
            fail(input.mode === 'update' && !current.exists, 'This term calendar no longer exists.', 404);
            transaction.set(ref, { ...calendar, updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.user.email });
        });
        await invalidateSchoolDirectory();
        return Response.json({ message: 'Term calendar saved.', id: ref.id }, noStore);
    } catch (error) { return errorResponse(error); }
}

export async function DELETE(request) {
    const { error } = await getRequiredAdminSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!validDocumentId(input?.id), 'Choose a valid term calendar.');
        const ref = adminDb.collection('schoolCalendars').doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const [current, used] = await Promise.all([transaction.get(ref), transaction.get(adminDb.collection('schools').where('calendarId', '==', input.id).limit(1))]);
            fail(!current.exists, 'This term calendar no longer exists.', 404);
            fail(!used.empty, 'A school still uses this term calendar. Choose another calendar for it first.', 409);
            transaction.delete(ref);
        });
        await invalidateSchoolDirectory();
        return Response.json({ message: 'Term calendar deleted.' }, noStore);
    } catch (error) { return errorResponse(error); }
}
