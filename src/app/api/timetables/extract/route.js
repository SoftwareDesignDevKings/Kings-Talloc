import { adminDb } from '@/firestore/firestoreAdmin';
import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { checkExtractionRateLimit } from '@/lib/security/extractionRateLimit';
import { WEEKDAYS } from '@/lib/schools/schoolCalendar';
import { validDocumentId } from '@/lib/schools/schoolValidation';
import { periodsForWeekday } from '@/lib/schools/studentTimetable';
import { ExtractionError, extractTimetable, extractionConfigured } from '@/lib/schools/timetableExtraction';
import { UPLOAD_LIMITS, UploadError, cleanExtraction, cleanStudentName, readUpload } from '@/lib/schools/timetableUpload';

// One model call on a long PDF can take a minute or more.
export const maxDuration = 120;

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const noStore = { 'Cache-Control': 'no-store' };
const reply = (status, message, code) => Response.json({ message, ...(code && { code }) }, { status, headers: noStore });
// Room for the form's own fields and boundaries around a file at the limit.
const MAX_BODY = UPLOAD_LIMITS.bytes + 64 * 1024;

/**
 * Staff only. Reads one student's timetable from a file (`file`) against a school's
 * bell times (`schoolId`), looking for the open student by name (`studentName`,
 * optional; a name only, never an email). Returns what it found for a person to
 * check in the editor. Nothing is written to Firestore and the file stays in memory.
 */
export async function POST(request) {
    const { session, error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    if (!extractionConfigured()) {
        return reply(503, 'Reading uploaded timetables is not set up yet. Enter the timetable by hand for now.', 'notConfigured');
    }
    try {
        // Without a length the whole body would be buffered before its size could be checked.
        if (!request.headers.get('content-length')) return reply(411, 'Upload the file again.', 'lengthRequired');
        if (Number(request.headers.get('content-length')) > MAX_BODY) {
            return reply(413, 'This file is over 4 MB. Crop the screenshot, export only the pages you need, or save it as a smaller file.', 'tooLarge');
        }
        const form = await request.formData().catch(() => null);
        const schoolId = form?.get('schoolId');
        const file = form?.get('file');
        if (!validDocumentId(schoolId)) return reply(400, 'Choose a school.');
        if (!file || typeof file === 'string') return reply(400, 'Choose a file to read.');
        const upload = readUpload({ bytes: new Uint8Array(await file.arrayBuffer()), type: file.type, name: file.name });

        const doc = await adminDb.collection('schools').doc(schoolId).get();
        if (!doc.exists) return reply(404, 'This school no longer exists.');
        const school = { id: doc.id, ...doc.data() };
        if (!WEEKDAYS.some(day => periodsForWeekday(school, day).length)) {
            return reply(409, 'This school has no bell times yet, so a timetable cannot be matched to its periods. An admin can add them in Schools & Terms.', 'noBellTimes');
        }

        // Counted only when a valid file is about to be read, since that is the paid part.
        const limited = await checkExtractionRateLimit(session.user.email);
        if (limited) return limited;
        const studentName = cleanStudentName(form.get('studentName'));
        const result = cleanExtraction(await extractTimetable(school, upload, { studentName, signal: request.signal }), school);
        return Response.json(result, { headers: noStore });
    } catch (failure) {
        if (failure instanceof UploadError || failure instanceof ExtractionError) return reply(failure.status, failure.message, failure.code);
        // Never the file, its text or a student's name: only what kind of failure it was.
        console.error('Timetable upload failed', { error: failure?.constructor?.name });
        return reply(500, 'This file could not be read. Please try again.', 'failed');
    }
}
