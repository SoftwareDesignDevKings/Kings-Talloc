/** @jest-environment node */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/app/api/microsoft/msGraphFunctions', () => ({ msSendEmail: jest.fn() }));
const { BOOKING_EMAIL_RECIPIENT, bookingEmailContent, isNewStudentRequest, sendBookingEmail } = require('@/lib/scheduling/bookingEmail');

const event = {
    start: '2027-03-01T22:40:00.000Z', end: '2027-03-01T23:40:00.000Z', preference: 'Exam Help', sessionTopics: 'Loops <script>alert(1)</script>',
    staff: [{ value: 'tutor@kings.edu.au', label: 'Viraj Patel' }], students: [{ value: 'student@kings.edu.au', label: 'Sam & Co' }],
    createdByStudent: true, approvalStatus: 'pending',
};
const fakeDb = () => {
    const markers = new Set();
    return {
        markers,
        collection: name => ({ doc: id => ({
            create: async () => { const key = `${name}/${id}`; if (markers.has(key)) throw Object.assign(new Error('exists'), { code: 6 }); markers.add(key); },
            delete: async () => { markers.delete(`${name}/${id}`); },
        }) }),
    };
};

test('only a student creating a pending request counts as a new booking', () => {
    const input = { action: 'create', collectionName: 'studentEventRequests' };
    expect(isNewStudentRequest(input, { eventData: event })).toBe(true);
    expect(isNewStudentRequest({ ...input, action: 'update' }, { eventData: event })).toBe(false);
    expect(isNewStudentRequest({ ...input, collectionName: 'shifts' }, { eventData: event })).toBe(false);
    // A teacher booking for a student is saved approved, not as a request.
    expect(isNewStudentRequest(input, { eventData: { ...event, createdByStudent: false, approvalStatus: 'approved' } })).toBe(false);
});

test('the email names the student, tutor, time and focus, and escapes everything from the request', () => {
    const { subject, htmlContent } = bookingEmailContent(event, 'https://talloc.example');
    expect(subject).toMatch(/^New tutoring request: Sam & Co, /);
    expect(htmlContent).toContain('Sam &amp; Co');
    expect(htmlContent).toContain('Viraj Patel');
    expect(htmlContent).toContain('Exam preparation');
    expect(htmlContent).toContain('Loops &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlContent).not.toContain('<script>');
    expect(htmlContent).toContain('href="https://talloc.example/dashboard"');
});

test('it sends once per request to the department, with the student\'s token and without filling their Sent Items', async () => {
    const db = fakeDb();
    const send = jest.fn().mockResolvedValue(true);
    expect(await sendBookingEmail(db, { requestId: 'r1', event, accessToken: 'token', send })).toBe(true);
    expect(send).toHaveBeenCalledWith('token', expect.objectContaining({ targetEmail: BOOKING_EMAIL_RECIPIENT, saveToSentItems: false }));
    // A retried save of the same request does not email again.
    expect(await sendBookingEmail(db, { requestId: 'r1', event, accessToken: 'token', send })).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(BOOKING_EMAIL_RECIPIENT).toBe('computing@kings.edu.au');
});

test('a failed send never throws, logs no content, and lets a retry try again', async () => {
    const db = fakeDb();
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const send = jest.fn().mockRejectedValueOnce(Object.assign(new Error('Sam & Co student@kings.edu.au'), { status: 503 })).mockResolvedValue(true);
    expect(await sendBookingEmail(db, { requestId: 'r2', event, accessToken: 'token', send })).toBe(false);
    expect(error).toHaveBeenCalledWith('Booking email failed', { status: 503, code: null });
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/Sam|student@/);
    expect(await sendBookingEmail(db, { requestId: 'r2', event, accessToken: 'token', send })).toBe(true);
    error.mockRestore();
});

test('without a Microsoft token nothing is sent or marked', async () => {
    const db = fakeDb();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const send = jest.fn();
    expect(await sendBookingEmail(db, { requestId: 'r3', event, accessToken: null, send })).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(db.markers.size).toBe(0);
    warn.mockRestore();
});
