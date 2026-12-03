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

// Per account, only for the finder's written summaries (each one is a paid model call), then across all accounts.
export const checkSummaryRateLimit = async email => (await perAccount(email)) || overall(OVERALL_KEY);
