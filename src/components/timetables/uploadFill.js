import { entryKey } from '@/lib/schools/studentTimetable';
import { UPLOAD_LIMITS, cleanStudentName, fileExtension, unsupportedFileMessage } from '@/lib/schools/timetableUpload';

// A spreadsheet is turned into text in the browser, so the server never opens an untrusted zip.
const SPREADSHEET_LIMITS = { sheets: 5, rows: 150, columns: 30, ms: 15000 };
// Claude reads images at up to 2576 px on the long edge, so larger ones lose nothing by shrinking first.
export const IMAGE_LIMITS = { longEdge: 2576, targetBytes: 2.5 * 1024 * 1024 };
const DIRECT = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'csv', 'tsv', 'txt'];
const IMAGES = ['png', 'jpg', 'jpeg', 'webp'];

/*
 * Name matching. A name is split into its surname and given names: the words before
 * a comma ("Smith, Jo"), a word in capitals beside others that are not ("SMITH Jo"),
 * or otherwise the last word.
 */
const clean = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`-]/g, '');
const words = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
export function nameParts(name) {
    const text = clean(name).trim();
    if (!text) return null;
    if (text.includes(',')) {
        const [surname, ...given] = text.split(',');
        return { surname: words(surname), given: words(given.join(' ')) };
    }
    const raw = text.split(/\s+/).map(word => word.replace(/[^A-Za-z0-9]/g, '')).filter(Boolean);
    const capitals = raw.filter(word => word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word));
    if (capitals.length && capitals.length < raw.length) {
        return { surname: capitals.map(word => word.toLowerCase()), given: raw.filter(word => !capitals.includes(word)).map(word => word.toLowerCase()) };
    }
    const all = words(text);
    return { surname: all.slice(-1), given: all.slice(0, -1) };
}

/**
 * Whether the name on the file is the open student's. Words pair one to one; an
 * initial pairs only with a given or middle name, never a surname. It is confident
 * only when the surname matches in full, every word on the file pairs up, and at
 * least one given name matches in full.
 */
export function nameMatch(fileName, studentName) {
    const file = nameParts(fileName);
    if (!file) return { confident: false, reason: 'noName' };
    const student = nameParts(studentName);
    if (!student) return { confident: false, reason: 'differs' };
    const surnameMatches = file.surname.length === student.surname.length && file.surname.every((word, index) => word === student.surname[index]);
    const unused = [...student.given];
    let fullGiven = 0;
    const givenPaired = file.given.every(word => {
        const exact = unused.indexOf(word);
        const index = exact >= 0 ? exact : word.length === 1 ? unused.findIndex(other => other.startsWith(word)) : -1;
        if (index < 0) return false;
        if (unused[index] === word && word.length > 1) fullGiven += 1;
        unused.splice(index, 1);
        return true;
    });
    return surnameMatches && givenPaired && fullGiven > 0 ? { confident: true, reason: 'match' } : { confident: false, reason: 'differs' };
}

/** The entries to fill: a one-week timetable can be copied into Week B when staff choose. */
export const fillEntries = (reading, bothWeeks) => [
    ...reading.entries,
    ...(reading.singleWeek && bothWeeks ? reading.entries.map(entry => ({ ...entry, week: 'B' })) : []),
];
export const sameEntry = (a, b) => Boolean(a && b) && a.kind === b.kind && (a.label || '') === (b.label || '');
/** Entries that would replace something different already in the grid. */
export const conflicting = (cells, entries) => entries.filter(entry => cells[entryKey(entry)] && !sameEntry(cells[entryKey(entry)], entry));

const pad = value => String(value).padStart(2, '0');
const cellText = value => {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) {
        // Excel keeps a time of day as a fraction of a day from 1899, so an early year means a time.
        return value.getUTCFullYear() < 1901 ? `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}` : value.toISOString().slice(0, 10);
    }
    return String(value).replace(/\s+/g, ' ').trim();
};

// Settles after `ms` at the latest, so a reader that never answers cannot leave the panel loading.
export const withTimeout = (promise, ms, message) => {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
        .finally(() => clearTimeout(timer));
};

/** Every sheet as tab-separated rows under its name, within the limits; notes say what was left out. */
export async function spreadsheetText(file) {
    const { default: readXlsxFile } = await import('read-excel-file/browser');
    const sheets = await readXlsxFile(file);
    const notes = [];
    if (sheets.length > SPREADSHEET_LIMITS.sheets) notes.push(`Only the first ${SPREADSHEET_LIMITS.sheets} sheets of this workbook were read.`);
    let cut = false;
    const parts = sheets.slice(0, SPREADSHEET_LIMITS.sheets).map(({ sheet, data }) => {
        const rows = data.map(row => row.slice(0, SPREADSHEET_LIMITS.columns).map(cellText))
            .map(row => { while (row.length && !row[row.length - 1]) row.pop(); return row; })
            .filter(row => row.length);
        if (rows.length > SPREADSHEET_LIMITS.rows || data.some(row => row.length > SPREADSHEET_LIMITS.columns)) cut = true;
        return [`Sheet: ${sheet}`, ...rows.slice(0, SPREADSHEET_LIMITS.rows).map(row => row.join('\t'))].join('\n');
    });
    if (cut) notes.push(`Only the first ${SPREADSHEET_LIMITS.rows} rows and ${SPREADSHEET_LIMITS.columns} columns of each sheet were read.`);
    let text = parts.join('\n\n');
    if (text.length > UPLOAD_LIMITS.textCharacters) {
        text = text.slice(0, UPLOAD_LIMITS.textCharacters);
        notes.push('This workbook was too long to read in full, so only its start was read.');
    }
    return { text, notes };
}

/** Whether an image should be shrunk before sending: too many bytes, or larger than Claude reads. */
export const shouldShrink = ({ size, width, height }) => size > IMAGE_LIMITS.targetBytes || Math.max(width || 0, height || 0) > IMAGE_LIMITS.longEdge;

const imageSize = async file => {
    // Without a way to measure it, the file size alone decides.
    if (typeof createImageBitmap !== 'function') return {};
    try {
        const bitmap = await createImageBitmap(file);
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close?.();
        return size;
    } catch {
        return {};
    }
};

/** A large photo or screenshot, shrunk in the browser to what Claude reads anyway. */
export async function shrinkImage(file) {
    if (!shouldShrink({ size: file.size, ...(await imageSize(file)) })) return file;
    const { default: imageCompression } = await import('browser-image-compression');
    // No web worker: this app's security policy does not allow the worker this library would start.
    const smaller = await imageCompression(file, { maxSizeMB: IMAGE_LIMITS.targetBytes / (1024 * 1024), maxWidthOrHeight: IMAGE_LIMITS.longEdge, useWebWorker: false, fileType: file.type });
    return new File([smaller], file.name, { type: file.type });
}

/**
 * The file to send, checked here first so a wrong file gets an answer at once. The
 * server checks it again. Large images are shrunk, and an .xlsx file is sent as its text.
 */
export async function prepareUpload(file) {
    const extension = fileExtension(file.name);
    if (!file.size) throw new Error('This file is empty.');
    if (IMAGES.includes(extension)) {
        let image;
        try {
            image = await shrinkImage(file);
        } catch {
            throw new Error('This image could not be prepared for reading. Save it as a PNG or JPEG and try again.');
        }
        if (image.size > UPLOAD_LIMITS.imageBytes) throw new Error('This image is still too large after shrinking it. Crop it to just the timetable and try again.');
        return { file: image, notes: [] };
    }
    if (file.size > UPLOAD_LIMITS.bytes) throw new Error('This file is over 4 MB. Export only this student\'s pages, or keep only the timetable rows, and try again.');
    if (DIRECT.includes(extension)) return { file, notes: [] };
    if (extension !== 'xlsx') throw new Error(unsupportedFileMessage(file.name));
    const CANNOT_OPEN = 'This spreadsheet could not be opened here. Save it as a CSV or PDF and try again.';
    let sheet;
    try {
        sheet = await withTimeout(spreadsheetText(file), SPREADSHEET_LIMITS.ms, CANNOT_OPEN);
    } catch {
        throw new Error(CANNOT_OPEN);
    }
    if (!sheet.text.trim()) throw new Error('This Excel file has nothing in it to read.');
    const name = `${file.name.replace(/\.xlsx$/i, '')}.tsv`;
    return { file: new File([sheet.text], name, { type: 'text/tab-separated-values' }), notes: sheet.notes };
}

/** The open student's name as it may be sent: a name only, never an email address. */
export const sendableName = cleanStudentName;
