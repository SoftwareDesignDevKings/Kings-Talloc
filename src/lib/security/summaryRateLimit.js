import 'server-only';
import { hourlyRateLimit } from './hourlyRateLimit';

const LIMIT = 30;
// Cheap insurance on the bill: every account together, whatever each one has left.
const OVERALL_LIMIT = 150;
const OVERALL_KEY = 'all-accounts';

const perAccount = hourlyRateLimit({
    limit: LIMIT, prefix: 'talloc:finder-summary', name: 'Finder summary',
    tooMany: `You have asked for ${LIMIT} summaries in the last hour. Wait a while and try again; the figures on the page are still up to date.`,
    busy: 'Summaries are busy. Please retry shortly.',
});
const overall = hourlyRateLimit({
    limit: OVERALL_LIMIT, prefix: 'talloc:finder-summary-all', name: 'Finder summary (all accounts)',
    tooMany: 'The school has used this hour\'s summaries. Wait a while and try again; the figures on the page are still up to date.',
    busy: 'Summaries are busy. Please retry shortly.',
});

// Only for the finder's written summaries, each one a paid model call. The account's own limit is
// looked at first without counting, so a refusal from the school-wide limit never uses up an
// account's allowance, and one from the account's limit never uses up the school's.
export const checkSummaryRateLimit = async email => (await perAccount.peek(email)) || (await overall(OVERALL_KEY)) || perAccount(email);
