import 'server-only';
import { hourlyRateLimit } from './hourlyRateLimit';

const LIMIT = 120;

// Per account, counted only when Kings Track is about to be asked (answers it gave in the last few minutes are reused free).
export const checkStudyFocusRateLimit = hourlyRateLimit({
    limit: LIMIT, prefix: 'talloc:finder-study-focus', name: 'Finder study focus',
    tooMany: 'Too many study focus requests this hour. Try again later.',
    busy: 'Study focus is busy. Please retry shortly.',
});
