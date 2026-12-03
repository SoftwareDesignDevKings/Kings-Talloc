/** @jest-environment node */
// The real SDK builds the request; fetch is replaced, so nothing leaves this machine.
// This checks what would actually be sent, and that a streamed answer is put back together.
jest.mock('server-only', () => ({}), { virtual: true });

const period = (label, start, end) => ({ label, start, end });
const school = { id: 'partner', name: 'Partner High', bellTimes: { periods: [period('Period 1', '08:40', '09:40')], weekdays: {} } };
const days = { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [] };
const answer = { name: null, yearLevel: null, distinguishesWeeks: false, weeks: { A: { ...days, monday: [{ period: 'Period 1', kind: 'study', label: null }] }, B: days },
    unmapped: [], otherStudents: [], notes: [] };
const json = JSON.stringify(answer);
const sse = events => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
const streamed = sse([
    ['message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: json.slice(0, 20) } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: json.slice(20) } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } }],
    ['message_stop', { type: 'message_stop' }],
]);

let fetchSpy;
beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(streamed, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
});
afterEach(() => { jest.restoreAllMocks(); delete process.env.ANTHROPIC_API_KEY; });
beforeEach(() => jest.spyOn(console, 'info').mockImplementation(() => {}));

test('one streamed request to the Messages API, with the fallback opt-in and structured output, and its answer parsed', async () => {
    const { extractTimetable } = require('@/lib/schools/timetableExtraction');
    await expect(extractTimetable(school, { kind: 'image', mediaType: 'image/png', data: 'aW1n' }, { studentName: 'Jo Smith' })).resolves.toEqual(answer);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    const sent = new Headers(init.headers);
    // This SDK release sends the key as a bearer token.
    expect(sent.get('authorization')).toBe('Bearer test-key-not-real');
    expect(sent.get('anthropic-beta')).toBe('server-side-fallback-2026-07-01');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: 'claude-opus-5-5', stream: true, fallbacks: 'default', thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema' } } });
    expect(body.betas).toBeUndefined();
    expect(body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1n' } });
    expect(body.messages[0].content[1]).toEqual({ type: 'text', text: 'Read the timetable of the student named "Jo Smith" in this file.' });
});
