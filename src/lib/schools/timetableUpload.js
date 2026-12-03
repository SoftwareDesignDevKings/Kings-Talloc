import { WEEK_LETTERS, WEEKDAYS, YEAR_LEVELS, periodKey } from './schoolCalendar';
import { SCHOOL_LIMITS } from './schoolValidation';
import { TIMETABLE_KINDS, entryKey, periodsForWeekday } from './studentTimetable';
import { TIMETABLE_LIMITS, cleanTimetable, matchPeriods } from './timetableValidation';

// Vercel refuses request bodies over about 4.5 MB, so a file stays under 4 MB with room for the form.
// As base64 a 4 MB image is about 5.4 MB, inside the API's 10 MB per-image limit.
// Base64 grows a file by a third, so images stop at 3.75 MB to stay under the API's 5 MB per image.
export const UPLOAD_LIMITS = { bytes: 4 * 1024 * 1024, imageBytes: 3.75 * 1024 * 1024, textCharacters: 100000, unmapped: 40, notes: 10, otherStudents: 20, text: 200, studentName: 120 };
export const UPLOAD_ACCEPT = '.png,.jpg,.jpeg,.webp,.pdf,.csv,.tsv,.txt,.xlsx,image/png,image/jpeg,image/webp,application/pdf,text/csv';
const DAY_NAMES = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday' };

export class UploadError extends Error {
    constructor(message, code, status = 400) {
        super(message);
        Object.assign(this, { code, status });
    }
}
const fail = (condition, message, code, status) => { if (condition) throw new UploadError(message, code, status); };

const startsWith = (bytes, signature, offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
const ascii = value => [...value].map(char => char.charCodeAt(0));
// A text file has no NUL bytes; anything binary renamed to .csv does.
const looksLikeText = bytes => !bytes.includes(0);

// What each file may be declared as, its extensions, and how its contents must start.
// Some browsers send no type, and Windows often declares a CSV as an Excel file.
const UPLOAD_TYPES = [
    { kind: 'image', mediaType: 'image/png', types: ['image/png'], extensions: ['png'], matches: bytes => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    { kind: 'image', mediaType: 'image/jpeg', types: ['image/jpeg', 'image/pjpeg'], extensions: ['jpg', 'jpeg'], matches: bytes => startsWith(bytes, [0xff, 0xd8, 0xff]) },
    { kind: 'image', mediaType: 'image/webp', types: ['image/webp'], extensions: ['webp'], matches: bytes => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8) },
    { kind: 'pdf', mediaType: 'application/pdf', types: ['application/pdf'], extensions: ['pdf'], matches: bytes => startsWith(bytes, ascii('%PDF-')) },
    { kind: 'text', mediaType: 'text/plain', types: ['text/csv', 'application/vnd.ms-excel', 'text/plain', ''], extensions: ['csv'], matches: looksLikeText },
    { kind: 'text', mediaType: 'text/plain', types: ['text/tab-separated-values', 'text/plain', ''], extensions: ['tsv'], matches: looksLikeText },
    { kind: 'text', mediaType: 'text/plain', types: ['text/plain', ''], extensions: ['txt'], matches: looksLikeText },
];
export const ACCEPTED_FILES = 'Upload a screenshot (PNG, JPEG or WebP), a PDF, an Excel .xlsx file, or a CSV file.';
const TOO_LARGE = {
    image: 'This image is too large to read. Crop it to just the timetable and try again.',
    pdf: 'This PDF is over 4 MB. Export only this student\'s pages and try again.',
    text: 'This file is over 4 MB. Keep only the timetable rows and try again.',
};

export const fileExtension = name => (/\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1] || '').toLowerCase();

/** Advice for files the reader cannot take, so staff know what to save instead. */
export function unsupportedFileMessage(name) {
    const extension = fileExtension(name);
    if (['heic', 'heif'].includes(extension)) return 'iPhone photos (HEIC) cannot be read. Take a screenshot instead, or save the photo as JPEG or PNG.';
    if (['xls', 'xlsm', 'xlsb', 'ods', 'numbers'].includes(extension)) return 'This kind of spreadsheet cannot be read. Save it as an Excel .xlsx file or a CSV file and try again.';
    if (['doc', 'docx', 'pages'].includes(extension)) return 'Documents cannot be read. Save or print it as a PDF and try again.';
    return ACCEPTED_FILES;
}

/** The open student's name for the reader: a name only, never an email address, and bounded. */
export function cleanStudentName(value) {
    if (typeof value !== 'string') return null;
    const name = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, UPLOAD_LIMITS.studentName);
    return name && !name.includes('@') ? name : null;
}

const decodeText = bytes => {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        // Excel's plain "CSV" on Windows is not UTF-8.
        return new TextDecoder('windows-1252').decode(bytes);
    }
};

/**
 * Checks an uploaded file by its declared type, its extension and its first bytes,
 * and returns what the reader needs: base64 for images and PDFs, text otherwise.
 */
export function readUpload({ bytes, type, name }) {
    fail(!bytes?.length, 'This file is empty.', 'empty');
    const extension = fileExtension(name);
    const declared = String(type || '').toLowerCase().split(';')[0].trim();
    const match = UPLOAD_TYPES.find(item => item.extensions.includes(extension) && item.types.includes(declared));
    fail(!match, unsupportedFileMessage(name), 'badType', 415);
    fail(bytes.length > (match.kind === 'image' ? UPLOAD_LIMITS.imageBytes : UPLOAD_LIMITS.bytes), TOO_LARGE[match.kind], 'tooLarge', 413);
    fail(!match.matches(bytes), `This does not look like a real .${extension} file. Open it, save or export it again, and retry.`, 'badType', 415);
    if (match.kind !== 'text') return { kind: match.kind, mediaType: match.mediaType, data: Buffer.from(bytes).toString('base64') };
    const text = decodeText(bytes).trim();
    fail(!text, 'This file is empty.', 'empty');
    fail(text.length > UPLOAD_LIMITS.textCharacters, 'This file has too much text to read at once. Keep only the timetable rows and try again.', 'tooLarge', 413);
    return { kind: 'text', mediaType: 'text/plain', data: text };
}

const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const describe = entry => [WEEK_LETTERS.includes(entry.week) && `Week ${entry.week}`, DAY_NAMES[entry.day] || text(entry.day, 20),
    entry.period, entry.label].filter(Boolean).join(', ') || 'An unnamed lesson';
// Each entry is checked as the timetables route checks a save, with a placeholder range.
const CHECK = { schoolId: 'check', validFrom: '2000-01-01', validTo: '2000-01-01', status: 'draft', source: 'upload' };
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// The answer groups lessons by week and weekday to keep it short; checking works on flat entries.
const flatten = weeks => (isObject(weeks) ? Object.entries(weeks) : []).flatMap(([week, days]) =>
    (isObject(days) ? Object.entries(days) : []).flatMap(([day, lessons]) =>
        (Array.isArray(lessons) ? lessons : []).map(lesson => ({ week, day, period: lesson?.period, kind: lesson?.kind, label: lesson?.label }))));

/**
 * What the reader returned for one student, re-checked against the school's real
 * periods. Only the schema's fields are kept; anything that does not fit is dropped
 * and listed in `unmapped` with its original text, so nothing is guessed into the grid.
 */
export function cleanExtraction(raw, school) {
    if (!isObject(raw) || !isObject(raw.weeks)) throw new UploadError('The answer from Claude was not in the expected form. Please try again.', 'failed', 502);
    const distinguishesWeeks = raw.distinguishesWeeks === true;
    const unmapped = [];
    const report = (where, reason) => {
        if (unmapped.length < UPLOAD_LIMITS.unmapped) unmapped.push({ text: text(where, UPLOAD_LIMITS.text) || 'An unnamed lesson', reason: text(reason, UPLOAD_LIMITS.text) });
    };
    (Array.isArray(raw.unmapped) ? raw.unmapped : []).forEach(item => report(item?.text, item?.reason || 'Could not be matched to a period.'));

    const cells = new Map();
    const conflicts = new Set();
    flatten(raw.weeks).slice(0, TIMETABLE_LIMITS.entries * 2).forEach(item => {
        const entry = { week: item.week, day: item.day, period: text(item.period, SCHOOL_LIMITS.periodLabel), kind: item.kind, label: text(item.label, TIMETABLE_LIMITS.label) };
        const where = describe(entry);
        if (!WEEK_LETTERS.includes(entry.week) || !WEEKDAYS.includes(entry.day)) return report(where, 'Not a school day in Week A or Week B.');
        // A one-week timetable only fills Week A; staff choose whether it applies to Week B too.
        if (!distinguishesWeeks && entry.week !== 'A') return report(where, 'The timetable was read as one week, so this Week B lesson was left out.');
        if (!TIMETABLE_KINDS.includes(entry.kind)) return report(where, 'Not marked as study, tutored or class.');
        if (!periodsForWeekday(school, entry.day).some(period => periodKey(period.label) === periodKey(entry.period))) {
            return report(where, `Not a ${DAY_NAMES[entry.day]} period at this school.`);
        }
        let clean;
        try {
            [clean] = matchPeriods(cleanTimetable({ ...CHECK, entries: [entry] }).entries, school);
        } catch (error) {
            return report(where, error.message);
        }
        const key = entryKey(clean);
        if (conflicts.has(key)) return report(where, 'More than one lesson was read for this period, so it was left out.');
        const earlier = cells.get(key);
        if (earlier && (earlier.kind !== clean.kind || (earlier.label || '') !== (clean.label || ''))) {
            // Two different readings of one period: neither is trusted.
            cells.delete(key);
            conflicts.add(key);
            report(describe(earlier), 'More than one lesson was read for this period, so it was left out.');
            return report(where, 'More than one lesson was read for this period, so it was left out.');
        }
        cells.set(key, clean);
        return undefined;
    });

    const name = text(raw.name, SCHOOL_LIMITS.name) || null;
    const others = (Array.isArray(raw.otherStudents) ? raw.otherStudents : []).map(other => text(other, SCHOOL_LIMITS.name))
        .filter(other => other && other !== name);
    return {
        name,
        yearLevel: YEAR_LEVELS.includes(raw.yearLevel) ? raw.yearLevel : null,
        singleWeek: !distinguishesWeeks,
        entries: matchPeriods([...cells.values()], school),
        unmapped,
        otherStudents: [...new Set(others)].slice(0, UPLOAD_LIMITS.otherStudents),
        notes: (Array.isArray(raw.notes) ? raw.notes : []).map(note => text(note, UPLOAD_LIMITS.text)).filter(Boolean).slice(0, UPLOAD_LIMITS.notes),
    };
}
