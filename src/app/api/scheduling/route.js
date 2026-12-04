import { getRequiredSession } from '@/lib/security/serverAuth';
import { adminDb } from '@/firestore/firestoreAdmin';
import { scheduleMutation } from '@/lib/scheduling/service';
import { invalidateAvailability } from '@/lib/scheduling/availabilityCache';
import { getMicrosoftAccessToken } from '@/lib/microsoft/tokenUtils';
import { isNewStudentRequest, sendBookingEmail } from '@/lib/scheduling/bookingEmail';

export async function POST(request) {
    const { session, error } = await getRequiredSession();
    if (error) return error;
    // Calendar mutations use the existing same-origin, HttpOnly session.
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return Response.json({ message: 'Forbidden' }, { status: 403 });
    try {
        const input = await request.json();
        const result = await scheduleMutation(adminDb, session.user, input);
        // The department hears about each new student request. Never blocks or fails the booking.
        if (isNewStudentRequest(input, result)) {
            const accessToken = await getMicrosoftAccessToken(request).catch(() => null);
            await sendBookingEmail(adminDb, { requestId: result.id, event: result.eventData, accessToken });
        }
        return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        if (!error.status) console.error('Scheduling operation failed', error);
        return Response.json({ message: error.status ? error.message : 'The change could not be saved. Please retry.', ...error.details }, { status: error.status || 500 });
    } finally {
        // Also after errors: a commit may have succeeded before a later failure.
        await invalidateAvailability();
    }
}
