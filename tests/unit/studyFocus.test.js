import { FOCUS_LIMITS, focusDescription, sessionFocus, studentFocus } from '@/lib/schools/studyFocus';

// Cleaned entries, as the route returns them.
const topic = (name, scorePct, changes = {}) => ({ topic: name, syllabus: 'Enterprise Computing', scorePct, predictedBand: 2, confidence: 'medium',
    examCount: 2, partCount: 4, marksAvailable: 12, questions: [], ...changes });
const entry = (...topics) => ({ topics, lastResultAt: '2026-11-20T03:00:00.000Z' });
const people = emails => emails.map(email => ({ email, name: email.split('@')[0] }));

test('a student\'s focus is their weakest three topics, with low confidence marked as limited', () => {
    const focus = studentFocus(entry(topic('A', 10, { confidence: 'low' }), topic('B', 20), topic('C', 30, { confidence: 'high' }), topic('D', 40)));
    expect(focus.map(item => [item.topic, item.limited])).toEqual([['A', true], ['B', false], ['C', false]]);
    expect(studentFocus(null)).toEqual([]);
    expect(studentFocus({ topics: [] })).toEqual([]);
});

describe('sessionFocus', () => {
    const focus = {
        'ana@school.test': entry(topic('Data Science', 40), topic('Networks', 55), topic('Spreadsheets', 60), topic('Ethics', 10)),
        'ben@school.test': entry(topic('Networks', 35), topic('Data Science', 50), topic('Databases', 20)),
        'cat@school.test': entry(topic('Spreadsheets', 30), topic('Networks', 70)),
        'dan@school.test': { topics: [], lastResultAt: null },
    };

    test('ranks topics by how many students share them among their weakest three, then the lowest average score, then name', () => {
        const result = sessionFocus(people(['ana@school.test', 'ben@school.test', 'cat@school.test']), focus);
        // Networks: 3 students. Data Science (avg 45) and Spreadsheets (avg 45) tie on 2: name decides. Ethics is Ana's fourth, so not counted.
        expect(result.topics).toEqual([
            { topic: 'Networks', syllabus: 'Enterprise Computing', count: 3, of: 3 },
            { topic: 'Data Science', syllabus: 'Enterprise Computing', count: 2, of: 3 },
            { topic: 'Spreadsheets', syllabus: 'Enterprise Computing', count: 2, of: 3 },
        ]);
        expect(result).toMatchObject({ of: 3, noResults: 0, notMatched: 0, total: 3 });
    });

    test('a lower average score wins a tie on count', () => {
        const result = sessionFocus(people(['ben@school.test', 'cat@school.test']), focus);
        expect(result.topics.map(item => [item.topic, item.count])).toEqual([['Networks', 2], ['Databases', 1], ['Spreadsheets', 1]]);
    });

    test('at most three topics', () => {
        const many = { 'x@school.test': entry(topic('A', 1), topic('B', 2), topic('C', 3)), 'y@school.test': entry(topic('D', 4), topic('E', 5), topic('F', 6)) };
        expect(sessionFocus(people(['x@school.test', 'y@school.test']), many).topics.map(item => item.topic)).toEqual(['A', 'B', 'C']);
        expect(FOCUS_LIMITS.perSession).toBe(3);
    });

    test('counts students with no results and students Kings Track did not know, apart from those with results', () => {
        const result = sessionFocus(people(['ana@school.test', 'dan@school.test', 'eve@school.test']), focus, ['eve@school.test']);
        expect(result).toMatchObject({ of: 1, noResults: 1, notMatched: 1, total: 3 });
        expect(result.topics.every(item => item.of === 1 && item.count === 1)).toBe(true);
    });

    test('the same topic name in two syllabuses counts separately; a missing score sorts last', () => {
        const mixed = {
            'x@school.test': entry(topic('Projects', null, { syllabus: 'Software Engineering' }), topic('Projects', 50)),
            'y@school.test': entry(topic('Projects', 40)),
        };
        expect(sessionFocus(people(['x@school.test', 'y@school.test']), mixed).topics.map(item => [item.topic, item.syllabus, item.count]))
            .toEqual([['Projects', 'Enterprise Computing', 2], ['Projects', 'Software Engineering', 1]]);
    });

    test('a student Kings Track was not asked about (not in students or unmatched) is not counted as not matched', () => {
        const result = sessionFocus(people(['ana@school.test', 'fay@school.test']), focus, ['eve@school.test']);
        expect(result).toMatchObject({ of: 1, noResults: 0, notMatched: 0, total: 2 });
        expect(sessionFocus(people(['ana@school.test']), undefined)).toMatchObject({ topics: [], of: 0, notMatched: 0 });
        expect(sessionFocus([], focus)).toMatchObject({ topics: [], total: 0 });
    });
});

describe('focusDescription', () => {
    // Distinctive values, so any that leak into the booking are easy to spot.
    const distinctive = {
        'anastasia.pemberton@school.test': entry(
            topic('Data Science', 41.7, { predictedBand: 1, confidence: 'low', questions: [{ exam: '12ENC_Cycle6', question: 'Spreadsheet Formulae Zebra', part: 'A', mark: 1, marksAvailable: 4, outcomes: ['EC-12-04'], link: 'https://gradeo.example.test/q/987654' }] }),
            // Only Anastasia's: naming it in a two-student booking would say she is weak at it.
            topic('Quokka Networks', 63.25, { predictedBand: 4 })),
        'benedikt.szczepanski@school.test': entry(topic('Data Science', 37.5, { predictedBand: 2 }), topic('Wombat Ethics', 20)),
    };
    const anastasia = { email: 'anastasia.pemberton@school.test', name: 'Anastasia Pemberton-Quill' };
    const benedikt = { email: 'benedikt.szczepanski@school.test', name: 'Benedikt Szczepanski' };
    const students = [anastasia, benedikt];

    test('with two or more students with results, names only the topics at least two of them share', () => {
        expect(focusDescription(sessionFocus(students, distinctive))).toBe('Suggested focus: Data Science.');
    });

    test('never says which student has which topic: a topic only one student in the group has is left out', () => {
        const text = focusDescription(sessionFocus(students, distinctive));
        expect(sessionFocus(students, distinctive).topics.map(item => item.topic)).toEqual(expect.arrayContaining(['Quokka Networks', 'Wombat Ethics']));
        expect(text).not.toMatch(/Quokka|Wombat/);
        // A third student without results changes nothing.
        expect(focusDescription(sessionFocus([...students, { email: 'cat@school.test', name: 'Cat' }], { ...distinctive, 'cat@school.test': { topics: [], lastResultAt: null } })))
            .toBe('Suggested focus: Data Science.');
    });

    test('with no topic shared by two students it is empty, so nothing can be offered', () => {
        const apart = { [anastasia.email]: entry(topic('Quokka Networks', 50)), [benedikt.email]: entry(topic('Wombat Ethics', 20)) };
        expect(focusDescription(sessionFocus(students, apart))).toBe('');
    });

    test("a one-student session uses that student's topics", () => {
        expect(focusDescription(sessionFocus([anastasia], distinctive))).toBe('Suggested focus: Data Science; Quokka Networks.');
    });

    test('a group where only one student has results offers nothing, so that student is not singled out', () => {
        expect(focusDescription(sessionFocus(students, { [anastasia.email]: distinctive[anastasia.email], [benedikt.email]: { topics: [], lastResultAt: null } }))).toBe('');
        // Nor when the others are not in Kings Track at all.
        expect(focusDescription(sessionFocus([...students, { email: 'cat@school.test', name: 'Cat' }], { [anastasia.email]: distinctive[anastasia.email] }, ['cat@school.test']))).toBe('');
    });

    test('carries no mark, percentage, band, name, email, question or link', () => {
        for (const group of [students, [anastasia]]) {
            const text = focusDescription(sessionFocus(group, distinctive));
            expect(text).not.toMatch(/\d/);
            expect(text).not.toMatch(/band|of 2|Anastasia|Pemberton|Benedikt|Szczepanski|@|https?:|gradeo|Zebra|Formulae|12ENC|EC-12/i);
        }
    });

    test('adds the syllabus only where two topics share a name', () => {
        const focus = { of: 1, total: 1, topics: [{ topic: 'Projects', syllabus: 'Software Engineering' }, { topic: 'Projects', syllabus: 'Enterprise Computing' }, { topic: 'Networks', syllabus: 'Enterprise Computing' }] };
        expect(focusDescription(focus)).toBe('Suggested focus: Projects (Software Engineering); Projects (Enterprise Computing); Networks.');
    });

    test('is empty when there is nothing to suggest', () => {
        expect(focusDescription(sessionFocus(students, {}))).toBe('');
        expect(focusDescription(null)).toBe('');
        expect(focusDescription({ of: 1, total: 1, topics: [] })).toBe('');
        expect(focusDescription({ of: 0, topics: [{ topic: 'Networks', count: 0 }] })).toBe('');
    });

    test('leaves out a topic that looks like a mark, a band, a link or an address', () => {
        const focus = { of: 1, total: 1, topics: ['Scored 40%', 'Marks 3/4', 'Got 3 / 4', 'Band 5 work', 'band6', 'See https://evil.test', 'www.evil.test', 'Networks', 'Bandwidth 2', 'Year 12 Networks']
            .map(topic => ({ topic })) };
        expect(focusDescription(focus)).toBe('Suggested focus: Networks; Bandwidth 2; Year 12 Networks.');
    });

    test('stays within 300 characters, keeping whole topics', () => {
        const focus = { of: 1, total: 1, topics: ['A', 'B', 'C'].map(letter => ({ topic: `${letter}${'x'.repeat(119)}` })) };
        const text = focusDescription(focus);
        expect(text.length).toBeLessThanOrEqual(300);
        expect(text).toBe(`Suggested focus: A${'x'.repeat(119)}; B${'x'.repeat(119)}.`);
    });
});
