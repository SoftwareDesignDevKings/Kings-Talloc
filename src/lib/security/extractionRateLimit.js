import 'server-only';
import { hourlyRateLimit } from './hourlyRateLimit';

const LIMIT = 20;

// Per account, only for reading timetable uploads: each one is a paid model call.
export const checkExtractionRateLimit = hourlyRateLimit({
    limit: LIMIT, prefix: 'talloc:timetable-extract', name: 'Timetable upload',
    tooMany: `You have read ${LIMIT} timetable files in the last hour. Wait a while and try again, or enter this one by hand.`,
    busy: 'Reading uploads is busy. Please retry shortly.',
});
