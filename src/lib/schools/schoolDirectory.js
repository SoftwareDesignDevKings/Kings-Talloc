import 'server-only';
import { adminDb } from '@/firestore/firestoreAdmin';
import { bumpCacheGroup, cached } from '@/lib/cache/sharedCache';

const byName = (a, b) => a.name.localeCompare(b.name);

/**
 * Every school and term calendar, with how many students each school has. Staff
 * share one cached copy; school, calendar and student-link changes bump the group,
 * so the TTL only bounds console edits.
 */
export const readSchoolDirectory = () => cached('schools:directory', 86400, async () => {
    const [calendars, schools] = await Promise.all([adminDb.collection('schoolCalendars').get(), adminDb.collection('schools').get()]);
    const counts = await Promise.all(schools.docs.map(doc => adminDb.collection('users').where('schoolId', '==', doc.id).count().get()));
    return {
        calendars: calendars.docs.map(doc => {
            const { name = '', year = null, terms = [], closedDays = [] } = doc.data();
            return { id: doc.id, name, year, terms, closedDays };
        }).sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || byName(a, b)),
        schools: schools.docs.map((doc, index) => {
            const { name = '', calendarId = '', firstWeekLetters = [], weekOverrides = {}, bellTimes = { periods: [], weekdays: {} } } = doc.data();
            return { id: doc.id, name, calendarId, firstWeekLetters, weekOverrides, bellTimes, studentCount: counts[index].data().count };
        }).sort(byName),
    };
}, { group: 'schools' });

export const invalidateSchoolDirectory = () => bumpCacheGroup('schools');
