/*
 * What students in a suggested session should study, from their Kings Track results
 * (see lib/results/kingsTrack.js, which cleans them first). Plain data in, plain
 * data out: nothing is read or written here.
 */

export const FOCUS_LIMITS = { perStudent: 3, perSession: 3, description: 300 };

const topicKey = item => `${item.topic}|${item.syllabus || ''}`.toLowerCase();

/** A student's weakest topics to show, each `limited` when Kings Track has little evidence for it. */
export const studentFocus = entry => (entry?.topics || []).slice(0, FOCUS_LIMITS.perStudent)
    .map(item => ({ ...item, limited: item.confidence === 'low' }));

/**
 * For one suggested session: the topics its students share, ranked by how many of
 * them have the topic among their weakest three, then by the lowest average score,
 * then by name; at most three, each with `count` and `of` (the students in the
 * session with any results). Also how many have no results yet (`noResults`) and
 * how many Kings Track does not know (`notMatched`). `focusByEmail` and `unmatched`
 * are the route's `students` and `unmatched`. A student in neither was not asked about
 * (the server's plan has changed since the page loaded) and is not counted at all.
 */
export function sessionFocus(proposalStudents = [], focusByEmail = {}, unmatched = []) {
    const topics = new Map();
    const unknown = new Set(unmatched);
    let withResults = 0, noResults = 0, notMatched = 0;
    for (const student of proposalStudents) {
        const entry = Object.hasOwn(focusByEmail || {}, student.email) ? focusByEmail[student.email] : null;
        if (!entry) { if (unknown.has(student.email)) notMatched += 1; continue; }
        const weakest = studentFocus(entry);
        if (!weakest.length) { noResults += 1; continue; }
        withResults += 1;
        // Once per student, even if Kings Track repeats a topic.
        new Map(weakest.map(item => [topicKey(item), item])).forEach((item, key) => {
            const topic = topics.get(key) || { topic: item.topic, syllabus: item.syllabus || null, count: 0, scores: [] };
            topic.count += 1;
            if (typeof item.scorePct === 'number') topic.scores.push(item.scorePct);
            topics.set(key, topic);
        });
    }
    const average = item => (item.scores.length ? item.scores.reduce((sum, value) => sum + value, 0) / item.scores.length : Infinity);
    const ranked = [...topics.values()].sort((a, b) => b.count - a.count || average(a) - average(b) || a.topic.localeCompare(b.topic)
        || (a.syllabus || '').localeCompare(b.syllabus || ''));
    return {
        topics: ranked.slice(0, FOCUS_LIMITS.perSession).map(({ topic, syllabus, count }) => ({ topic, syllabus, count, of: withResults })),
        of: withResults, noResults, notMatched, total: proposalStudents.length,
    };
}

// A topic name that looks like a mark ("3/4", "Band 5", "40%"), a link or an address is left out of
// the description. This is a guard, not a guarantee: names are free text from the other app and
// cannot be fully vetted here.
const unsafe = name => /[%@]|:\/\/|www\.|\d+\s*\/\s*\d+|\bband\s*\d/i.test(name);

/**
 * The text staff may choose to add to the booking's description (it is never added
 * unless they tick to), which the tutor (often a student), the students and the
 * Teams invite and calendar feeds show. Topic names only, with the syllabus only where
 * two topics share a name, so no marks, percentages, bands, names, questions or links.
 * So that it does not single out one student's weak topics in a group: with two or
 * more students with results, only topics shared by at least two of them; a student's
 * own topics only in a one-student session. In a group where only one student has
 * results, nothing is offered, as it would show the others whose weak topics they are.
 * Empty when there is nothing to suggest.
 */
export function focusDescription(focus) {
    const of = focus?.of ?? 0;
    const topics = (focus?.topics || []).filter(item => typeof item.topic === 'string' && item.topic && !unsafe(item.topic)
        && ((of === 1 && focus.total === 1) || (of >= 2 && item.count >= 2)));
    const shared = name => topics.filter(item => item.topic.toLowerCase() === name.toLowerCase()).length > 1;
    const labels = [...new Set(topics.map(item => (shared(item.topic) && item.syllabus && !unsafe(item.syllabus) ? `${item.topic} (${item.syllabus})` : item.topic)))];
    // Whole topics only: one that does not fit is left off rather than cut.
    const kept = [];
    const sentence = items => `Suggested focus: ${items.join('; ')}.`;
    for (const label of labels) {
        if (sentence([...kept, label]).length > FOCUS_LIMITS.description) break;
        kept.push(label);
    }
    return kept.length ? sentence(kept) : '';
}
