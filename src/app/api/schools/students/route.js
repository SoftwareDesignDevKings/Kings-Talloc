import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminSession } from '@/lib/security/serverAuth';
import { findAccountProfile, validAccountEmail } from '@/lib/security/accountState';
import { invalidateAccountDirectory } from '@/lib/security/accountDirectory';
import { readClassDirectory } from '@/lib/canvas/canvasReference';
import { emailOf } from '@/lib/scheduling/eventRules';
import { invalidateSchoolDirectory } from '@/lib/schools/schoolDirectory';
import { cleanStudentLink } from '@/lib/schools/schoolValidation';

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const fail = (condition, message, status = 400) => { if (condition) throw Object.assign(new Error(message), { status }); };
// One transaction writes every profile, and Firestore allows 500 writes per commit.
const MAX_CLASS_SIZE = 400;

/**
 * Links every signed-in student in a synced Canvas class to a school (or unlinks
 * them with schoolId null), optionally setting their year level. Partner-school
 * students arrive as class groups, so the class roster is the unit.
 */
const DUPLICATE = Symbol('duplicate profiles');
export async function POST(request) {
    const { error } = await getRequiredAdminSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json().catch(() => null);
        fail(typeof input?.courseId !== 'string' || !input.courseId || input.courseId.length > 64, 'Choose a Canvas class.');
        const { schoolId, yearLevel } = cleanStudentLink(input);
        fail(schoolId === undefined, 'Choose a school, or none to unlink the class.');
        // Unlinking keeps each student's year level unless the request clears it with null.
        fail(schoolId === null && yearLevel != null, 'Unlinking a class cannot set a year level.');
        const course = (await readClassDirectory()).find(item => String(item.id) === input.courseId);
        fail(!course, 'This Canvas class is not synced.', 404);
        const emails = [...new Set((course.students || []).map(student => emailOf(student.email)).filter(validAccountEmail))];
        fail(emails.length > MAX_CLASS_SIZE, `Classes of more than ${MAX_CLASS_SIZE} students cannot be linked at once.`);
        const result = await adminDb.runTransaction(async transaction => {
            const school = schoolId ? await transaction.get(adminDb.collection('schools').doc(schoolId)) : null;
            fail(school && !school.exists, 'This school no longer exists.', 404);
            // A legacy student with two profiles is reported, not allowed to fail the whole class.
            const profiles = await Promise.all(emails.map(email => findAccountProfile(email, ref => transaction.get(ref))
                .catch(failure => { if (/Multiple profiles/.test(failure.message)) return DUPLICATE; throw failure; })));
            const link = { schoolId: schoolId ?? FieldValue.delete(), ...(yearLevel !== undefined && { yearLevel: yearLevel ?? FieldValue.delete() }) };
            const found = profiles.filter(profile => profile && profile !== DUPLICATE);
            found.forEach(profile => transaction.update(profile.ref, link));
            // Students get a profile on first sign-in; until then there is nothing to link.
            return {
                linked: found.length,
                notSignedIn: emails.filter((_email, index) => !profiles[index]),
                duplicates: emails.filter((_email, index) => profiles[index] === DUPLICATE),
            };
        });
        await Promise.all([invalidateSchoolDirectory(), invalidateAccountDirectory()]);
        return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        if (!error.status) console.error('Class school link failed', error);
        return Response.json({ message: error.status ? error.message : 'The class could not be linked. Please retry.' }, { status: error.status || 500 });
    }
}
