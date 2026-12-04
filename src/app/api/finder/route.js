import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { loadFinder, parseFinderQuery } from '@/lib/schools/finderData';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

/**
 * Staff only, read only. `?schoolId=&week=YYYY-MM-DD` (any day of the week), with
 * optional `year`, `classId`, `free=both|study` and `minGroup=1|2|3`: which of the
 * school's students are free together in each period that week, which tutors could
 * take them, and a suggested plan (`plan`) with its name-free figures (`facts`).
 */
export async function GET(request) {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    try {
        const params = new URL(request.url).searchParams;
        const { body } = await loadFinder(parseFinderQuery(name => params.get(name)), { now: new Date() });
        return Response.json(body, noStore);
    } catch (error) {
        if (error.status) return Response.json({ message: error.message }, { status: error.status });
        console.error('Free time finder failed', error);
        return Response.json({ message: 'Unable to find free times. Please retry.' }, { status: 503 });
    }
}
