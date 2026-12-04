import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { checkSummaryRateLimit } from '@/lib/security/summaryRateLimit';
import { claudeConfigured } from '@/lib/ai/claude';
import { FinderError, loadFinder, parseFinderQuery, validFactsKey } from '@/lib/schools/finderData';
import { SummaryError, summarisePlan } from '@/lib/schools/finderSummary';
import { weekProblem } from '@/components/finder/finderFormat';

// One short model call; the deadline below stops it well before this.
export const maxDuration = 60;
const DEADLINE_MS = 45000;
// Reads slower than this leave too little of the deadline for the model, so the request stops before it is counted.
const READS_BUDGET_MS = 20000;
// The filters and a key are a few short fields.
const MAX_BODY = 4096;
const FIELDS = ['schoolId', 'week', 'year', 'classId', 'free', 'minGroup'];
const TOO_SLOW = 'Writing the summary took too long. Try again in a moment, or use the figures above.';

const sameOrigin = request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin;
const noStore = { 'Cache-Control': 'no-store' };
const reply = (status, message, code) => Response.json({ message, ...(code && { code }) }, { status, headers: noStore });
// A field is read as the GET reads its search params: a string, or a whole number written as one.
// Anything else becomes text no check accepts.
const field = value => (value == null ? null : typeof value === 'string' || Number.isInteger(value) ? String(value) : '\u0000');

// Outside term and the like get the same words the page shows for the week.
const nothingToSummarise = body => (body.week.status !== 'school'
    ? `${weekProblem(body.week, body.school.name) || 'There are no school days to compare this week. Choose a week in term.'} There is nothing to summarise.`
    : body.limit.overCap ? 'Too many students match to compare at once, so there is nothing to summarise. Choose a year level or class to narrow it.'
        : 'No students match these filters, so there is nothing to summarise.');

/**
 * Staff only. JSON `{ schoolId, week, year?, classId?, free?, minGroup?, factsKey }`:
 * the finder's own filters, and the key of the facts the page is showing. The
 * server works out the week's plan again from Firestore; if its facts no longer
 * match that key the page is out of date (409 `stale`). Otherwise only the
 * server's own name-free facts are sent to Claude, which words a short summary.
 * Nothing else from the browser is used. Nothing is stored.
 */
export async function POST(request) {
    const { session, error } = await getRequiredAdminOrTeacherSession();
    if (error) return error;
    if (!sameOrigin(request)) return Response.json({ message: 'Forbidden' }, { status: 403 });
    if (!claudeConfigured()) return reply(503, 'Written summaries are not set up yet. The figures on the page are complete without one.', 'notConfigured');
    // Covers the reads as well as the model call.
    const started = Date.now();
    const deadline = AbortSignal.timeout(DEADLINE_MS);
    try {
        if (Number(request.headers.get('content-length')) > MAX_BODY) return reply(413, 'Send only the finder filters.');
        const text = await request.text();
        if (text.length > MAX_BODY) return reply(413, 'Send only the finder filters.');
        let sent;
        try { sent = JSON.parse(text); } catch { sent = null; }
        if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return reply(400, 'Send the finder filters.');
        const values = Object.fromEntries(FIELDS.map(name => [name, field(sent[name])]));
        const query = parseFinderQuery(name => values[name]);
        // Only compared, never used.
        if (!validFactsKey(sent.factsKey)) return reply(400, 'Reload the page and try again.', 'badKey');

        const { body, facts, factsKey, comparable } = await loadFinder(query, { now: new Date() });
        if (!comparable) return reply(409, nothingToSummarise(body), 'nothingToSummarise');
        if (factsKey !== sent.factsKey) return reply(409, 'The figures have changed since the page loaded. Reload and try again.', 'stale');
        if (request.signal.aborted) return reply(499, 'The request was cancelled.', 'cancelled');
        if (deadline.aborted || Date.now() - started > READS_BUDGET_MS) return reply(504, TOO_SLOW, 'timeout');

        // Counted only when a summary is about to be written, since that is the paid part.
        const limited = await checkSummaryRateLimit(session.user.email);
        if (limited) return limited;
        const result = await summarisePlan(facts, { signal: request.signal, deadline });
        return Response.json(result, { headers: noStore });
    } catch (failure) {
        if (failure instanceof FinderError || failure instanceof SummaryError) return reply(failure.status, failure.message, failure.code);
        // Never the facts, the answer or a name: only what kind of failure it was.
        console.error('Finder summary failed', { error: failure?.constructor?.name });
        return reply(500, 'The summary could not be written. Please try again.', 'failed');
    }
}
