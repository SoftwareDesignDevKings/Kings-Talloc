import 'server-only';
import { msSendEmail } from '@/app/api/microsoft/msGraphFunctions';
import { formatDisplayDateTime, formatDisplayTime } from '@/utils/displayDate';
import { sessionFocusLabel } from './sessionFocus';

// The department inbox told about every new student booking request.
export const BOOKING_EMAIL_RECIPIENT = 'computing@kings.edu.au';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const names = people => (people || []).map(person => person?.label || person?.value || person).filter(Boolean).join(', ');

/** A request a student has just made, as opposed to an edit, a decision or staff booking. */
export const isNewStudentRequest = (input, result) => input?.action === 'create' && input?.collectionName === 'studentEventRequests'
    && result?.eventData?.createdByStudent === true && result.eventData.approvalStatus === 'pending';

/** Subject and HTML body. Every value from the request is escaped. */
export function bookingEmailContent(event, appUrl = process.env.NEXTAUTH_URL || 'https://talloc.kings.edu.au') {
    const student = names(event.students) || 'A student';
    const tutor = names(event.staff) || 'No tutor chosen';
    const when = `${formatDisplayDateTime(event.start)} – ${formatDisplayTime(event.end)}`;
    const rows = [['Student', student], ['Tutor', tutor], ['When', when], ['Focus', sessionFocusLabel(event.preference)],
        ...(event.sessionTopics ? [['Topics', event.sessionTopics]] : [])];
    return {
        subject: `New tutoring request: ${student}, ${formatDisplayDateTime(event.start)}`,
        htmlContent: `<p>A student has requested a tutoring session.</p><table>${rows.map(([label, value]) =>
            `<tr><td><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>`
            + `<p><a href="${escapeHtml(appUrl)}/dashboard">Review it in Talloc</a></p>`,
    };
}

/**
 * Emails the department about a new request, sent with the student's own Microsoft
 * token. Best effort: it never throws, so the booking is saved whatever happens here.
 * A marker per request keeps a retried save from sending the email twice.
 */
export async function sendBookingEmail(db, { requestId, event, accessToken, send = msSendEmail }) {
    if (!accessToken) {
        console.warn('Booking email skipped: no Microsoft sign-in token.');
        return false;
    }
    const marker = db.collection('bookingEmails').doc(requestId);
    try {
        await marker.create({ recipient: BOOKING_EMAIL_RECIPIENT, sentAt: new Date() });
    } catch (error) {
        // Already sent for this request (gRPC ALREADY_EXISTS), or the marker could not be written.
        if (error?.code !== 6) console.error('Booking email marker failed', { code: error?.code ?? null });
        return false;
    }
    try {
        await send(accessToken, { targetEmail: BOOKING_EMAIL_RECIPIENT, ...bookingEmailContent(event), saveToSentItems: false });
        return true;
    } catch (error) {
        // Let a later retry try again. Never log the request's text or addresses.
        await marker.delete().catch(() => {});
        console.error('Booking email failed', { status: error?.status ?? null, code: error?.code ?? null });
        return false;
    }
}
