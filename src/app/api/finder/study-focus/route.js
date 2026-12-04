import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { checkStudyFocusRateLimit } from '@/lib/security/studyFocusRateLimit';
import { FinderError, loadFinder, parseFinderQuery } from '@/lib/schools/finderData';
import { StudyFocusError, readStudyFocus, studyFocusConfigured, uncachedEmails } from '@/lib/results/kingsTrack';

// The finder's reads, then one Kings Track request of at most 8 seconds.
export const maxDuration = 30;
// The filters are a few short fields.
const MAX_BODY = 4096;
const FIELDS = ['schoolId', 'week', 'year', 'classId', 'free', 'minGroup'];

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const noStore = { 'Cache-Control': 'no-store' };
const reply = (status, message, code) => Response.json({ message, ...(code && { code }) }, { status, headers: noStore });
const answer = body => Response.json(body, { headers: noStore });
const NOTHING = { configured: true, students: {}, unmatched: [], generatedAt: null };
// As the summary reads them: a string, or a whole number written as one; anything else fails the checks.
const field = value => (value == null ? null : typeof value === 'string' || Number.isInteger(value) ? String(value) : '\u0000');

// Each kind of failure in a few plain words; Kings Track's own answer never reaches the browser.
const UNAVAILABLE = 'Study focus is unavailable right now.';
const FAILURES = {
    timeout: [504, 'Kings Track took too long to answer. Try again in a moment.', 'timeout'],
    cancelled: [499, 'The request was cancelled.', 'cancelled'],
    rejected: [502, UNAVAILABLE, 'rejected'],
    invalid: [502, UNAVAILABLE, 'invalid'],
    unavailable: [502, UNAVAILABLE, 'unavailable'],
};

/**
 * Staff only, read only. JSON `{ schoolId, week, year?, classId?, free?, minGroup? }`:
 * the finder's own filters, checked as its GET checks them. The server works out
 * the week's plan again and asks Kings Track only about the students in its
 * suggested sessions; no email is ever taken from the browser. Answers
 * `{ configured: true, students: { [email]: { topics, lastResultAt } }, unmatched,
 * generatedAt }`, or `{ configured: false }` while Kings Track is not set up. Results
 * are shown to staff only and never sent to Claude. Nothing is stored.
 */
export async function POST(request) {
    const { session, error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    // Not an error: the page simply shows nothing.
    if (!studyFocusConfigured()) return answer({ configured: false });
    try {
        if (Number(request.headers.get('content-length')) > MAX_BODY) return reply(413, 'Send only the finder filters.');
        const text = await request.text();
        if (text.length > MAX_BODY) return reply(413, 'Send only the finder filters.');
        let sent;
        try { sent = JSON.parse(text); } catch { sent = null; }
        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return reply(400, 'Send the finder filters.');
        const values = Object.fromEntries(FIELDS.map(name => [name, field(sent[name])]));
        const query = parseFinderQuery(name => values[name]);

        const { body, comparable } = await loadFinder(query, { now: new Date() });
        // Only the students the page shows a suggestion for.
        const emails = [...new Set((comparable ? body.plan.proposals : []).flatMap(item => item.students.map(student => student.email)))].sort();
        if (!emails.length) return answer(NOTHING);
        if (request.signal.aborted) return reply(499, 'The request was cancelled.', 'cancelled');

        // Counted only when Kings Track is about to be asked; reused answers are free.
        if (uncachedEmails(emails).length) {
            const limited = await checkStudyFocusRateLimit(session.user.email);
            if (limited) return limited;
        }
        const result = await readStudyFocus(emails, { signal: request.signal });
        return answer({ configured: true, ...result });
    } catch (failure) {
        if (failure instanceof FinderError) return reply(failure.status, failure.message);
        if (failure instanceof StudyFocusError) {
            if (failure.kind === 'notConfigured') return answer({ configured: false });
            return reply(...(FAILURES[failure.kind] || FAILURES.unavailable));
        }
        // Never a name, an email or a result: only what kind of failure it was.
        console.error('Finder study focus failed', { error: failure?.constructor?.name });
        return reply(500, UNAVAILABLE, 'failed');
    }
}
