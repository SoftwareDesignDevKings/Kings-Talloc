import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminSession } from '@/lib/security/serverAuth';
import { countMissingTimetables } from '@/lib/schools/schoolSetup';

// Generous ceilings per school; past them the count would be wrong, so it is left out.
const MAX_STUDENTS = 2000;
const MAX_TIMETABLES = 2000;

/**
 * Admin only. For each school, how many linked students have no current confirmed
 * timetable. Uncached so it reflects saves at once; only Schools & Terms asks for it.
 */
export async function GET() {
    const { error } = await getRequiredAdminSession();
    if (error) return error;
    try {
        const schools = await adminDb.collection('schools').select().get();
        const today = new Date();
        const entries = await Promise.all(schools.docs.map(async doc => {
            const [students, timetables] = await Promise.all([
                adminDb.collection('users').where('schoolId', '==', doc.id).select('email').limit(MAX_STUDENTS).get(),
                adminDb.collection('studentTimetables').where('schoolId', '==', doc.id).select('studentEmail', 'status', 'validTo').limit(MAX_TIMETABLES).get(),
            ]);
            if (students.size >= MAX_STUDENTS || timetables.size >= MAX_TIMETABLES) return [doc.id, { missingTimetables: null }];
            const emails = students.docs.map(student => student.data().email || student.id);
            return [doc.id, { missingTimetables: countMissingTimetables(emails, timetables.docs.map(item => item.data()), today) }];
        }));
        return Response.json({ schools: Object.fromEntries(entries) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (failure) {
        console.error('School setup failed', failure);
        return Response.json({ message: 'Unable to check school setup.' }, { status: 503 });
    }
}
