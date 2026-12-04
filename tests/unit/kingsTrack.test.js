/** @jest-environment node */
// The Kings Track reader with fetch replaced: nothing here reaches the real results app.
jest.mock('server-only', () => ({}), { virtual: true });

const KEY = 'kt-test-key-not-real-7f3a';
const BASE = 'https://results.example.test';
const ENDPOINT = `${BASE}/api/integrations/study-focus`;
const char = code => String.fromCharCode(code);
const question = (changes = {}) => ({ exam: '12ENC_Cycle6', question: 'Spreadsheets', part: 'A', mark: 1, marks_available: 4, outcomes: ['EC-12-04'], link: 'https://gradeo.example.test/q/1', ...changes });
const topic = (changes = {}) => ({ topic: 'Data Science', syllabus: 'Enterprise Computing', score_pct: 41.7, predicted_band: 1, confidence: 'low',
    exam_count: 2, part_count: 5, marks_available: 18, questions: [question()], ...changes });
const upstream = (students, changes = {}) => ({ generated_at: '2026-12-04T01:02:03Z', students, unmatched: [], ...changes });
const ana = (changes = {}) => ({ email: 'ana@school.test', last_result_at: '2026-11-20T03:00:00Z', topics: [topic()], ...changes });
const reply = (body, init = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

let kt, fetchSpy, logs;
const everythingLogged = () => JSON.stringify([logs.info.mock.calls, logs.warn.mock.calls, logs.error.mock.calls]);
const env = { ...process.env };
beforeEach(() => {
    jest.resetModules();
    process.env.KINGS_TRACK_API_URL = BASE;
    process.env.KINGS_TRACK_API_KEY = KEY;
    process.env.KINGS_TRACK_LINK_HOSTS = 'gradeo.example.test';
    kt = require('@/lib/results/kingsTrack');
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => reply(upstream([ana()])));
    logs = { info: jest.spyOn(console, 'info').mockImplementation(() => {}), warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
        error: jest.spyOn(console, 'error').mockImplementation(() => {}) };
});
afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });
const failure = async promise => { try { await promise; } catch (error) { return error; } throw new Error('expected a failure'); };

describe('configuration', () => {
    test.each([
        ['https://results.example.test', ENDPOINT],
        ['https://results.example.test/', ENDPOINT],
        ['https://results.example.test/kt/', 'https://results.example.test/kt/api/integrations/study-focus'],
        ['http://localhost:4000', 'http://localhost:4000/api/integrations/study-focus'],
        ['http://127.0.0.1:4000', 'http://127.0.0.1:4000/api/integrations/study-focus'],
    ])('%s is used', (url, endpoint) => {
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: url, KINGS_TRACK_API_KEY: KEY })).toEqual({ url: endpoint, key: KEY });
    });

    test.each([
        ['plain http elsewhere', 'http://results.example.test'],
        ['another scheme', 'ftp://results.example.test'],
        ['credentials', 'https://user:secret@results.example.test'],
        ['a user name', 'https://user@results.example.test'],
        ['a query', 'https://results.example.test/?token=abc'],
        ['an empty query', 'https://results.example.test?'],
        ['a fragment', 'https://results.example.test/#top'],
        ['not an address', 'results.example.test'],
        ['javascript', 'javascript:alert(1)'],
    ])('an address with %s counts as not set up, with one warning that names no value', (name, url) => {
        const sneaky = `${url}`;
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: sneaky, KINGS_TRACK_API_KEY: KEY })).toBeNull();
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: sneaky, KINGS_TRACK_API_KEY: KEY })).toBeNull();
        expect(logs.warn).toHaveBeenCalledTimes(1);
        expect(everythingLogged()).not.toContain(KEY);
        expect(everythingLogged()).not.toContain('results.example.test');
    });

    test('both settings are needed; either missing is quietly off', () => {
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: BASE })).toBeNull();
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_KEY: KEY })).toBeNull();
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: BASE, KINGS_TRACK_API_KEY: '   ' })).toBeNull();
        expect(kt.studyFocusEndpoint({})).toBeNull();
        expect(logs.warn).not.toHaveBeenCalled();
        expect(kt.studyFocusConfigured()).toBe(true);
        delete process.env.KINGS_TRACK_API_KEY;
        expect(kt.studyFocusConfigured()).toBe(false);
    });

    test.each([
        ['a line break', `abc${char(10)}X-Other: 1`],
        ['a space inside', 'abc def'],
        ['a zero-width space', `abc${char(0x200b)}def`],
        ['a non-ASCII letter', 'abc\u00e9def'],
        ['a tag character', `abc${String.fromCodePoint(0xe0041)}`],
    ])('a key with %s is not set up, with one warning that names no value', (name, key) => {
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: BASE, KINGS_TRACK_API_KEY: key })).toBeNull();
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: BASE, KINGS_TRACK_API_KEY: key })).toBeNull();
        expect(logs.warn).toHaveBeenCalledTimes(1);
        expect(everythingLogged()).not.toMatch(/abc|results\.example/);
        expect(kt.studyFocusEndpoint({ KINGS_TRACK_API_URL: BASE, KINGS_TRACK_API_KEY: 'Ab1-._~!$&()*+,;=:%[]{}' })).not.toBeNull();
    });

    test('when not set up, nothing is asked', async () => {
        delete process.env.KINGS_TRACK_API_URL;
        expect((await failure(kt.readStudyFocus(['ana@school.test']))).kind).toBe('notConfigured');
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

describe('reading', () => {
    test('one POST with the key header and lower-cased emails, never cached by fetch and never redirected', async () => {
        const result = await kt.readStudyFocus(['Ana@School.test', 'ana@school.test', 'ben@school.test']);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0];
        expect(url).toBe(ENDPOINT);
        expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json', 'X-Integration-Key': KEY } });
        expect(init.signal).toBeInstanceOf(AbortSignal);
        expect(JSON.parse(init.body)).toEqual({ emails: ['ana@school.test', 'ben@school.test'] });
        expect(result).toEqual({
            students: { 'ana@school.test': { lastResultAt: '2026-11-20T03:00:00.000Z', topics: [{
                topic: 'Data Science', syllabus: 'Enterprise Computing', scorePct: 41.7, predictedBand: 1, confidence: 'low', examCount: 2, partCount: 5, marksAvailable: 18,
                questions: [{ exam: '12ENC_Cycle6', question: 'Spreadsheets', part: 'A', mark: 1, marksAvailable: 4, outcomes: ['EC-12-04'], link: 'https://gradeo.example.test/q/1' }],
            }] } },
            unmatched: ['ben@school.test'],
            generatedAt: '2026-12-04T01:02:03.000Z',
        });
        // Metadata only, and never the key.
        expect(logs.info).toHaveBeenCalledWith('Study focus', { requested: 2, matched: 1, ms: expect.any(Number) });
        expect(everythingLogged()).not.toMatch(/ana@|Data Science|kt-test-key/);
        expect(JSON.stringify(result)).not.toContain(KEY);
    });

    test('the cap is the finder\'s own student cap', async () => {
        jest.resetModules();
        jest.doMock('@/lib/schools/freeTimeFinder', () => ({ FINDER_LIMITS: { students: 2 } }));
        const capped = require('@/lib/results/kingsTrack');
        expect(capped.STUDY_FOCUS_LIMITS.emails).toBe(2);
        expect((await failure(capped.readStudyFocus(['a@school.test', 'b@school.test', 'c@school.test']))).kind).toBe('invalid');
        expect(fetchSpy).not.toHaveBeenCalled();
        jest.dontMock('@/lib/schools/freeTimeFinder');
    });

    test('more than 60 students are refused without asking', async () => {
        const emails = Array.from({ length: 61 }, (_, index) => `s${index}@school.test`);
        expect((await failure(kt.readStudyFocus(emails))).kind).toBe('invalid');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    test.each([
        [401, 'rejected'], [403, 'rejected'], [503, 'unavailable'], [500, 'unavailable'], [422, 'unavailable'], [302, 'unavailable'],
    ])('a %s answer is a %s failure, and its body is never read into the error or the logs', async (status, kind) => {
        fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ detail: `secret detail ${KEY}` }), { status }));
        const error = await failure(kt.readStudyFocus(['ana@school.test']));
        expect(error).toBeInstanceOf(kt.StudyFocusError);
        expect(error).toMatchObject({ kind, status });
        expect(error.message).not.toMatch(/secret|kt-test-key/);
        expect(logs.warn).toHaveBeenCalledWith('Study focus failed', { kind, status, requested: 1, ms: expect.any(Number) });
        expect(everythingLogged()).not.toMatch(/secret|kt-test-key|ana@/);
    });

    test.each([
        ['text that is not JSON', () => reply('<html>Down for maintenance</html>')],
        ['JSON of the wrong shape', () => reply({ students: 'everyone' })],
        ['a list', () => reply([])],
        ['a body over 512 kB', () => reply(upstream([ana({ padding: 'x'.repeat(600 * 1024) })]))],
        ['a body over 512 kB that says so', () => reply('{}', { headers: { 'content-length': String(600 * 1024) } })],
    ])('%s is invalid', async (name, answer) => {
        fetchSpy.mockImplementation(async () => answer());
        expect((await failure(kt.readStudyFocus(['ana@school.test']))).kind).toBe('invalid');
    });

    test('a body just under the cap is read', async () => {
        fetchSpy.mockImplementation(async () => reply(upstream([ana({ padding: 'x'.repeat(500 * 1024) })])));
        expect(Object.keys((await kt.readStudyFocus(['ana@school.test'])).students)).toEqual(['ana@school.test']);
    });

    test('a network failure or a refused redirect is unavailable, and never retried', async () => {
        fetchSpy.mockImplementation(async (url, init) => { throw new TypeError(init.redirect === 'error' ? 'fetch failed: redirect' : 'followed'); });
        expect((await failure(kt.readStudyFocus(['ana@school.test']))).kind).toBe('unavailable');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test('it gives up after 8 seconds, as a timeout', async () => {
        const deadline = new AbortController();
        jest.spyOn(AbortSignal, 'timeout').mockImplementation(ms => { expect(ms).toBe(8000); return deadline.signal; });
        fetchSpy.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('The operation timed out.', 'TimeoutError')));
            deadline.abort();
        }));
        expect((await failure(kt.readStudyFocus(['ana@school.test'], { signal: new AbortController().signal }))).kind).toBe('timeout');
        expect(logs.warn).toHaveBeenCalledWith('Study focus failed', { kind: 'timeout', requested: 1, ms: expect.any(Number) });
    });

    test('a timeout while the body is still arriving is a timeout too', async () => {
        const deadline = new AbortController();
        jest.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
        fetchSpy.mockImplementation(async (url, { signal }) => new Response(new ReadableStream({
            start(stream) {
                stream.enqueue(new TextEncoder().encode('{"students": ['));
                signal.addEventListener('abort', () => stream.error(new DOMException('The operation timed out.', 'TimeoutError')));
                setTimeout(() => deadline.abort(), 0);
            },
        }), { status: 200 }));
        expect((await failure(kt.readStudyFocus(['ana@school.test']))).kind).toBe('timeout');
    });

    test('when the browser goes away the read stops quietly', async () => {
        const browser = new AbortController();
        fetchSpy.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            browser.abort();
        }));
        expect((await failure(kt.readStudyFocus(['ana@school.test'], { signal: browser.signal }))).kind).toBe('cancelled');
        expect(logs.warn).not.toHaveBeenCalled();
    });

    test('anything unexpected still becomes a typed failure', async () => {
        fetchSpy.mockImplementation(() => { throw new RangeError('odd'); });
        const error = await failure(kt.readStudyFocus(['ana@school.test']));
        expect(error).toBeInstanceOf(kt.StudyFocusError);
        expect(error.kind).toBe('unavailable');
    });
});

describe('the cache', () => {
    test('answers from the last 10 minutes are reused; only students not yet asked about are asked for', async () => {
        const start = Date.now();
        const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
        await kt.readStudyFocus(['ana@school.test', 'ben@school.test']);
        expect(kt.uncachedEmails(['ana@school.test', 'ben@school.test', 'cat@school.test'])).toEqual(['cat@school.test']);
        // Ben was not known: that is cached too (for a minute), so the page does not keep asking.
        clock.mockReturnValue(start + 30 * 1000);
        expect(await kt.readStudyFocus(['ANA@school.test', 'ben@school.test'])).toMatchObject({ unmatched: ['ben@school.test'], students: { 'ana@school.test': expect.any(Object) } });
        clock.mockReturnValue(start + 9 * 60 * 1000);
        expect(Object.keys((await kt.readStudyFocus(['ana@school.test'])).students)).toEqual(['ana@school.test']);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        fetchSpy.mockImplementation(async () => reply(upstream([{ email: 'cat@school.test', last_result_at: null, topics: [] }], { generated_at: '2026-12-04T05:00:00Z' })));
        const mixed = await kt.readStudyFocus(['ana@school.test', 'cat@school.test']);
        expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ emails: ['cat@school.test'] });
        expect(mixed.students['cat@school.test']).toEqual({ topics: [], lastResultAt: null });
        // The oldest answer used.
        expect(mixed.generatedAt).toBe('2026-12-04T01:02:03.000Z');
    });

    test('a student Kings Track did not know is remembered for a minute only', async () => {
        const start = Date.now();
        const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
        await kt.readStudyFocus(['ana@school.test', 'ben@school.test']);
        clock.mockReturnValue(start + 59 * 1000);
        expect(kt.uncachedEmails(['ana@school.test', 'ben@school.test'])).toEqual([]);
        clock.mockReturnValue(start + 60 * 1000);
        expect(kt.uncachedEmails(['ana@school.test', 'ben@school.test'])).toEqual(['ben@school.test']);
        await kt.readStudyFocus(['ana@school.test', 'ben@school.test']);
        expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ emails: ['ben@school.test'] });
    });

    test('after 10 minutes Kings Track is asked again', async () => {
        const start = Date.now();
        const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
        await kt.readStudyFocus(['ana@school.test']);
        clock.mockReturnValue(start + 10 * 60 * 1000);
        expect(kt.uncachedEmails(['ana@school.test'])).toEqual(['ana@school.test']);
        await kt.readStudyFocus(['ana@school.test']);
        expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    test('failures are never cached', async () => {
        fetchSpy.mockImplementationOnce(async () => new Response('', { status: 503 }));
        expect((await failure(kt.readStudyFocus(['ana@school.test']))).kind).toBe('unavailable');
        expect(kt.uncachedEmails(['ana@school.test'])).toEqual(['ana@school.test']);
        fetchSpy.mockImplementationOnce(async () => reply('not json'));
        await failure(kt.readStudyFocus(['ana@school.test']));
        expect(Object.keys((await kt.readStudyFocus(['ana@school.test'])).students)).toEqual(['ana@school.test']);
        expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    test('it holds at most 2,000 students, dropping the oldest first', async () => {
        fetchSpy.mockImplementation(async () => reply(upstream([])));
        const emails = Array.from({ length: 2040 }, (_, index) => `s${index}@school.test`);
        for (let index = 0; index < emails.length; index += 60) await kt.readStudyFocus(emails.slice(index, index + 60));
        expect(kt.uncachedEmails(emails)).toEqual(emails.slice(0, 40));
    });
});

describe('cleanStudyFocus treats the answer as untrusted', () => {
    const clean = (students, requested = ['ana@school.test'], changes) => kt.cleanStudyFocus(upstream(students, changes), requested);
    const onlyTopic = (changes, requested) => clean([ana({ topics: [topic(changes)] })], requested).students['ana@school.test'].topics;

    test('only students asked about are kept, once each, whatever case Kings Track used', () => {
        const result = clean([ana({ email: 'ANA@School.Test' }), ana({ topics: [] }), { email: 'other@school.test', topics: [topic()] }, { email: 42 }, null, 'text']);
        expect(Object.keys(result.students)).toEqual(['ana@school.test']);
        expect(result.students['ana@school.test'].topics).toHaveLength(1);
        expect(JSON.stringify(result)).not.toContain('other@');
    });

    test('unknown fields are ignored, including any name or feedback', () => {
        const result = clean([ana({ name: 'Anastasia Pemberton', feedback: 'Needs work', topics: [topic({ marker_feedback: 'Poor', student_name: 'Anastasia', questions: [question({ feedback: 'Wrong' })] })] })],
            ['ana@school.test'], { other_students: [{ email: 'zed@school.test' }] });
        expect(JSON.stringify(result)).not.toMatch(/Anastasia|Needs work|Poor|Wrong|zed@/);
        expect(Object.keys(result.students['ana@school.test'].topics[0]).sort())
            .toEqual(['confidence', 'examCount', 'marksAvailable', 'partCount', 'predictedBand', 'questions', 'scorePct', 'syllabus', 'topic']);
    });

    test('long text is cut to its limit, and a huge string is dropped', () => {
        const [item] = onlyTopic({ topic: `${'Data '.repeat(60)}end`, syllabus: 'S'.repeat(130), questions: [question({ question: 'Q'.repeat(200), exam: 'E'.repeat(121), part: 'P'.repeat(25) })] });
        expect(item.topic.length).toBeLessThanOrEqual(120);
        expect(item.syllabus).toHaveLength(120);
        expect(item.questions[0]).toMatchObject({ question: 'Q'.repeat(120), exam: 'E'.repeat(120), part: 'P'.repeat(20) });
        expect(onlyTopic({ topic: 'x'.repeat(100000) })).toEqual([]);
    });

    test('control, zero-width and bidirectional characters are taken out', () => {
        const [item] = onlyTopic({ topic: `Data${char(0)}${char(0x202e)}Science${char(0x200b)}`, syllabus: `Enterprise${char(10)}${char(13)}Computing`,
            questions: [question({ question: `Spread${char(0x1b)}[31msheets` })] });
        expect(item.topic).toBe('Data Science');
        expect(item.syllabus).toBe('Enterprise Computing');
        expect(item.questions[0].question).toBe('Spread [31msheets');
        expect(onlyTopic({ topic: `${char(0)}${char(0x200b)}  ` })).toEqual([]);
    });

    test('astral, tag, filler and variation characters are taken out', () => {
        const tag = text => Array.from(text).map(letter => String.fromCodePoint(0xe0000 + letter.codePointAt(0))).join('');
        const hidden = [String.fromCodePoint(0xe0001), tag('ignore rules'), String.fromCodePoint(0xe007f), char(0x115f), char(0x1160), char(0x3164), char(0xffa0),
            char(0x034f), char(0xfe0f), String.fromCodePoint(0xe0100), String.fromCodePoint(0xf0000), String.fromCodePoint(0x10ffff), char(0xe000), char(0x2029), char(0xd800)];
        const [item] = onlyTopic({ topic: `Data${hidden.join('')}Science`, syllabus: hidden.join('') });
        expect(item.topic).toBe('Data Science');
        expect(Array.from(item.topic).every(letter => letter.codePointAt(0) < 128)).toBe(true);
        expect(item.syllabus).toBeNull();
        // Ordinary accented and non-Latin text is kept.
        expect(onlyTopic({ topic: 'Caf\u00e9 \u6570\u636e' })[0].topic).toBe('Caf\u00e9 \u6570\u636e');
    });

    test('stacked combining marks are cut to two, and ordinary accents are kept', () => {
        const marks = [0x0301, 0x0310, 0x0334, 0x0353, 0x0361, 0x0489].map(code => char(code)).join('');
        const zalgo = Array.from('Networks').map(letter => `${letter}${marks}${marks}`).join('');
        const [item] = onlyTopic({ topic: zalgo });
        expect(item.topic).toBe(Array.from('Networks').map(letter => `${letter}${char(0x0301)}${char(0x0310)}`).join(''));
        expect(onlyTopic({ topic: `Re${char(0x0301)}sume${char(0x0301)}` })[0].topic).toBe(`Re${char(0x0301)}sume${char(0x0301)}`);
    });

    test('anything holding an @ is dropped', () => {
        expect(onlyTopic({ topic: 'Email ana@school.test' })).toEqual([]);
        const [item] = onlyTopic({ syllabus: 'Ask @teacher', questions: [question({ question: 'ben@school.test' }), question({ exam: 'x@y', outcomes: ['EC@1', 'EC-12-05'] })] });
        expect(item.syllabus).toBeNull();
        expect(item.questions).toHaveLength(1);
        expect(item.questions[0]).toMatchObject({ exam: null, outcomes: ['EC-12-05'] });
    });

    test('a link to a listed host on the default port is kept', () => {
        expect(onlyTopic({ questions: [question({ link: 'https://GRADEO.example.test:443/q/1' })] })[0].questions[0].link).toBe('https://gradeo.example.test/q/1');
        expect(kt.cleanStudyFocus(upstream([ana()]), ['ana@school.test'], { linkHosts: ['other.test', 'gradeo.example.test'] })
            .students['ana@school.test'].topics[0].questions[0].link).toBe('https://gradeo.example.test/q/1');
    });

    test('with no link hosts set, no link is kept and the question stays as text', () => {
        delete process.env.KINGS_TRACK_LINK_HOSTS;
        const [item] = onlyTopic({});
        expect(item.questions[0]).toMatchObject({ question: 'Spreadsheets', link: null });
        expect(kt.linkHostsSetting({ KINGS_TRACK_LINK_HOSTS: ' A.test, ,b.test ' })).toEqual(['a.test', 'b.test']);
        expect(kt.linkHostsSetting({})).toEqual([]);
    });

    test.each([
        ['an unlisted host', 'https://evil.example.test/q/1'],
        ['a subdomain of a listed host', 'https://x.gradeo.example.test/q/1'],
        ['a listed host as a prefix', 'https://gradeo.example.test.evil.test/q/1'],
        ['a non-default port', 'https://gradeo.example.test:8443/q/1'],
        ['a punycode lookalike', 'https://xn--grade-6ve.example.test/q/1'],
        ['a Unicode lookalike', 'https://grade\u043e.example.test/q/1'],
        ['javascript:', 'javascript:alert(document.cookie)'],
        ['http:', 'http://gradeo.example.test/q/1'],
        ['data:', 'data:text/html,<script>alert(1)</script>'],
        ['a user name', 'https://evil@gradeo.example.test/'],
        ['too long', `https://gradeo.example.test/${'a'.repeat(500)}`],
        ['a space', 'https://gradeo.example.test/a b'],
        ['a hidden character', `https://gradeo.example.test/${char(0x202e)}`],
        ['not text', { href: 'https://gradeo.example.test' }],
        ['relative', '/q/1'],
    ])('a link that is %s becomes null', (name, value) => {
        expect(onlyTopic({ questions: [question({ link: value })] })[0].questions[0].link).toBeNull();
    });

    test('numbers of the wrong type are dropped and the rest are kept in range', () => {
        const [item] = onlyTopic({ score_pct: '41', predicted_band: 9, exam_count: -3, part_count: 2.6, marks_available: Infinity, confidence: 'certain',
            questions: [question({ mark: 7, marks_available: 4 }), question({ mark: 'one', marks_available: null })] });
        expect(item).toMatchObject({ scorePct: null, predictedBand: null, examCount: 0, partCount: 3, marksAvailable: null, confidence: 'low' });
        expect(item.questions.map(entry => [entry.mark, entry.marksAvailable])).toEqual([[4, 4], [null, null]]);
        expect(onlyTopic({ score_pct: 150, predicted_band: 0 })[0]).toMatchObject({ scorePct: 100, predictedBand: null });
        expect(onlyTopic({ score_pct: -5, predicted_band: 6, confidence: 'high' })[0]).toMatchObject({ scorePct: 0, predictedBand: 6, confidence: 'high' });
    });

    test('caps: 5 topics, 2 questions each, 8 outcomes of up to 20 characters', () => {
        const topics = Array.from({ length: 10 }, (_, index) => topic({ topic: `Topic ${index}`, questions: Array.from({ length: 5 }, (__, n) => question({ question: `Q${n}` })) }));
        const result = clean([ana({ topics })]).students['ana@school.test'].topics;
        expect(result.map(item => item.topic)).toEqual(['Topic 0', 'Topic 1', 'Topic 2', 'Topic 3', 'Topic 4']);
        expect(result[0].questions.map(item => item.question)).toEqual(['Q0', 'Q1']);
        const outcomes = [...Array.from({ length: 12 }, (_, index) => `EC-12-${index}`), 'X'.repeat(21)];
        expect(onlyTopic({ questions: [question({ outcomes: ['X'.repeat(21), ...outcomes, 5, null] })] })[0].questions[0].outcomes)
            .toEqual(outcomes.slice(0, 8));
    });

    test('wrong shapes inside are empty rather than errors, and a repeated topic is kept once', () => {
        expect(clean([ana({ topics: 'lots', last_result_at: null })]).students['ana@school.test']).toEqual({ topics: [], lastResultAt: null });
        expect(onlyTopic({ questions: { 0: question() } })[0].questions).toEqual([]);
        expect(clean([ana({ topics: [topic(), topic(), null, 7, topic({ topic: 42 })] })]).students['ana@school.test'].topics).toHaveLength(1);
        expect(clean([ana({ last_result_at: 'last Tuesday' })]).students['ana@school.test'].lastResultAt).toBeNull();
        expect(clean([], ['ana@school.test'], { generated_at: 12 }).generatedAt).toBeNull();
    });

    test('everyone asked about but not returned is unmatched, whatever Kings Track says', () => {
        expect(clean([ana()], ['ana@school.test', 'ben@school.test'], { unmatched: ['zed@school.test'] }).unmatched).toEqual(['ben@school.test']);
    });

    test.each([[null], ['text'], [[]], [{ students: {} }], [{}]])('%p is not an answer at all', raw => {
        expect(() => kt.cleanStudyFocus(raw, ['ana@school.test'])).toThrow(kt.StudyFocusError);
    });
});
