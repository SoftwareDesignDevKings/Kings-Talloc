import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { accountRoles, findAccountProfile, validAccountEmail } from '@/lib/security/accountState';
import { readAccountDirectory } from '@/lib/security/accountDirectory';
import { rangesOverlap, timetableStatus } from '@/lib/schools/studentTimetable';
import { cleanTimetable, matchPeriods } from '@/lib/schools/timetableValidation';
import { validDocumentId } from '@/lib/schools/schoolValidation';
import { formatDisplayDate } from '@/utils/displayDate';

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const fail = (condition, message, status = 400, code) => { if (condition) throw Object.assign(new Error(message), { status, code }); };
const errorResponse = error => {
    if (!error.status) console.error('Timetable change failed', error);
    return Response.json({ message: error.status ? error.message : 'The timetable could not be saved. Please retry.', ...(error.code && { code: error.code }) },
        { status: error.status || 500 });
};
const noStore = { headers: { 'Cache-Control': 'no-store' } };
// Students without a school are listed under this key instead of a school ID.
const NO_SCHOOL = 'none';
// One school's timetables are read in one query. Past this the list would be
// incomplete, so it fails instead of showing a wrong status.
const MAX_SCHOOL_TIMETABLES = 1000;
const STALE = 'Someone else changed this timetable after you opened it. Reload it to see their changes, then make yours again.';

const timestamp = value => value?.toDate?.().toISOString() ?? null;
const revisionOf = data => (Number.isInteger(data?.revision) ? data.revision : 0);
const summary = doc => {
    const { schoolId, validFrom, validTo, status, source, entries = [], updatedByEmail = null, confirmedByEmail = null } = doc.data();
    return { id: doc.id, schoolId, validFrom, validTo, status, source, entryCount: entries.length, revision: revisionOf(doc.data()),
        updatedAt: timestamp(doc.data().updatedAt), updatedByEmail, confirmedAt: timestamp(doc.data().confirmedAt), confirmedByEmail };
};
// Any role can hold a schoolId, so timetables belong only to enabled accounts with the student role.
const isActiveStudent = data => {
    if (!data || data.disabled === true) return false;
    const { defaultRole, userRoles } = accountRoles(data);
    return defaultRole === 'student' || userRoles.includes('student');
};
// Saves send the revision they loaded, so a change by someone else is refused rather than overwritten.
const checkRevision = (input, current) => {
    fail(!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0, 'Reload this timetable before changing it.');
    fail(input.expectedRevision !== revisionOf(current.data()), STALE, 409, 'stale');
};

async function readSchoolTimetables(schoolId) {
    const snapshot = await adminDb.collection('studentTimetables').where('schoolId', '==', schoolId).limit(MAX_SCHOOL_TIMETABLES).get();
    fail(snapshot.size >= MAX_SCHOOL_TIMETABLES, 'This school has too many timetables to list at once.', 503);
    const byStudent = new Map();
    snapshot.docs.forEach(doc => {
        const email = doc.data().studentEmail;
        byStudent.set(email, [...(byStudent.get(email) || []), summary(doc)]);
    });
    return byStudent;
}

/**
 * Staff only. `?schoolId=` lists that school's students (or `none` for students
 * without one) with their timetables at that school and where they stand today;
 * `?id=` reads one timetable in full.
 */
export async function GET(request) {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    try {
        const params = new URL(request.url).searchParams;
        const id = params.get('id');
        if (id !== null) {
            fail(!validDocumentId(id), 'Choose a valid timetable.');
            const doc = await adminDb.collection('studentTimetables').doc(id).get();
            fail(!doc.exists, 'This timetable no longer exists.', 404);
            return Response.json({ timetable: { ...summary(doc), studentEmail: doc.data().studentEmail, entries: doc.data().entries || [] } }, noStore);
        }
        const schoolId = params.get('schoolId');
        fail(schoolId !== NO_SCHOOL && !validDocumentId(schoolId), 'Choose a school.');
        const accounts = (await readAccountDirectory()).filter(account => isActiveStudent(account)
            && (schoolId === NO_SCHOOL ? !account.schoolId : account.schoolId === schoolId));
        const students = accounts.map(account => ({
            email: account.id.toLowerCase(), name: account.name || account.id,
            yearLevel: account.yearLevel ?? null, schoolId: account.schoolId || null,
        }));
        // Students without a school have no status to work out, so skip the read.
        const timetables = schoolId === NO_SCHOOL ? new Map() : await readSchoolTimetables(schoolId);
        const today = new Date();
        return Response.json({
            students: students.map(student => {
                const own = timetables.get(student.email) || [];
                const { status, timetable } = timetableStatus(own, student.schoolId, today);
                return { ...student, status, timetableId: timetable?.id || null, timetables: own.sort((a, b) => a.validFrom.localeCompare(b.validFrom)) };
            }).sort((a, b) => a.name.localeCompare(b.name)),
        }, noStore);
    } catch (error) {
        if (error.status) return Response.json({ message: error.message }, { status: error.status });
        console.error('Timetable list failed', error);
        return Response.json({ message: 'Unable to load timetables.' }, { status: 503 });
    }
}

export async function POST(request) {
    const { session, error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!['create', 'update'].includes(input?.mode) || (input.mode === 'update' && !validDocumentId(input.id)), 'Choose a valid timetable action.');
        const studentEmail = typeof input.studentEmail === 'string' ? input.studentEmail.trim().toLowerCase() : '';
        fail(!validAccountEmail(studentEmail), 'Choose a student.');
        const timetable = cleanTimetable(input.timetable);
        const timetables = adminDb.collection('studentTimetables');
        const ref = input.mode === 'create' ? timetables.doc() : timetables.doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const [current, profile, school, existing] = await Promise.all([
                transaction.get(ref),
                findAccountProfile(studentEmail, target => transaction.get(target)),
                transaction.get(adminDb.collection('schools').doc(timetable.schoolId)),
                transaction.get(timetables.where('studentEmail', '==', studentEmail)),
            ]);
            fail(input.mode === 'update' && !current.exists, 'This timetable no longer exists.', 404);
            fail(current.exists && current.data().studentEmail !== studentEmail, 'This timetable belongs to another student.', 409);
            if (input.mode === 'update') checkRevision(input, current);
            fail(!profile, 'This student has no account yet. They need to sign in to the app first.', 404);
            fail(!isActiveStudent(profile.data()), 'Timetables can only be saved for active student accounts.', 409);
            fail(!school.exists, 'This school no longer exists.', 404);
            // The grid was drawn from this school's bell times, so a moved student needs a fresh look.
            fail(profile.data().schoolId !== timetable.schoolId, 'This student is not linked to this school any more. Reload the page to see their current school.', 409);
            // Only timetables at this school count. One kept from a previous school gives no
            // availability here and is not listed, so it must not block new dates either.
            const clash = existing.docs.find(doc => doc.id !== ref.id && doc.data().schoolId === timetable.schoolId && rangesOverlap(doc.data(), timetable));
            fail(clash, clash && `These dates overlap this student's other timetable for ${formatDisplayDate(clash.data().validFrom)} – ${formatDisplayDate(clash.data().validTo)}. Change the dates of one of them.`, 409);
            const confirmed = timetable.status === 'confirmed';
            // A full replace, so a draft never keeps an earlier confirmation.
            transaction.set(ref, {
                studentEmail, ...timetable, entries: matchPeriods(timetable.entries, school.data()),
                confirmedByEmail: confirmed ? session.user.email : null, confirmedAt: confirmed ? FieldValue.serverTimestamp() : null,
                revision: current.exists ? revisionOf(current.data()) + 1 : 1,
                updatedAt: FieldValue.serverTimestamp(), updatedByEmail: session.user.email,
            });
        });
        return Response.json({ message: timetable.status === 'confirmed' ? 'Timetable confirmed.' : 'Draft saved.', id: ref.id }, noStore);
    } catch (error) { return errorResponse(error); }
}

export async function DELETE(request) {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(!validDocumentId(input?.id), 'Choose a valid timetable.');
        const ref = adminDb.collection('studentTimetables').doc(input.id);
        await adminDb.runTransaction(async transaction => {
            const current = await transaction.get(ref);
            fail(!current.exists, 'This timetable no longer exists.', 404);
            checkRevision(input, current);
            transaction.delete(ref);
        });
        return Response.json({ message: 'Timetable deleted.' }, noStore);
    } catch (error) { return errorResponse(error); }
}
