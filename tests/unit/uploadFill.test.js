import { IMAGE_LIMITS, nameMatch, nameParts, prepareUpload, sendableName, shouldShrink, withTimeout } from '@/components/timetables/uploadFill';

const mockCompress = jest.fn();
jest.mock('browser-image-compression', () => ({ __esModule: true, default: (...args) => mockCompress(...args) }));
const mockReadXlsx = jest.fn();
jest.mock('read-excel-file/browser', () => ({ __esModule: true, default: (...args) => mockReadXlsx(...args) }));

describe('matching the name on a file to the open student', () => {
    test.each([
        // Confident: surname in full, every word on the file paired, a given name in full.
        ['Jo Smith', 'Jo Smith', true],
        ['Smith, Jo', 'Jo Smith', true],
        ['SMITH Jo', 'Jo Smith', true],
        ['SMITH, JO', 'Jo Smith', true],
        ['  jo   smith ', 'Jo Smith', true],
        ['Jo Smith', 'Jo Ann Smith', true],
        ['Jo A. Smith', 'Jo Ann Smith', true],
        ['Smith, Jo A.', 'Jo Ann Smith', true],
        ['Zoë O’Brien-Hart', 'Zoe OBrien-Hart', true],
        // The reviewer's cases: none of these is confident.
        ['S. Smith', 'Jo Smith', false],
        ['Smith', 'Jo Smith', false],
        ['Jo', 'Jo Smith', false],
        ['J', 'Jack Smith', false],
        ['J. Smith', 'Jack Smith', false],
        ['Jo Jo Smith', 'Jo Smith', false],
        ['Smith Smith', 'Jo Smith', false],
        // Siblings, with both first names spelt out.
        ['Sam Smith', 'Jo Smith', false],
        ['Smith, Sam', 'Jo Smith', false],
        ['Jo Sam Smith', 'Jo Smith', false],
        // Reversed without a comma or capitals: the order cannot be told, so it is not confident.
        ['Smith Jo', 'Jo Smith', false],
        // An initial never stands for a surname.
        ['Jo S.', 'Jo Smith', false],
        ['Smith, J', 'Jo Smith', false],
        ['Ana Lee', 'Jo Smith', false],
    ])('%j for %j is confident: %s', (fileName, studentName, confident) => {
        expect(nameMatch(fileName, studentName).confident).toBe(confident);
    });

    test('no name on the file is reported as such', () => {
        expect(nameMatch(null, 'Jo Smith')).toEqual({ confident: false, reason: 'noName' });
        expect(nameMatch('  ', 'Jo Smith')).toEqual({ confident: false, reason: 'noName' });
        expect(nameMatch('Ana Lee', 'Jo Smith')).toEqual({ confident: false, reason: 'differs' });
    });

    test('a name is split into surname and given names by comma, capitals or last word', () => {
        expect(nameParts('Van Der Berg, Anna Maria')).toEqual({ surname: ['van', 'der', 'berg'], given: ['anna', 'maria'] });
        expect(nameParts('VAN DER BERG Anna')).toEqual({ surname: ['van', 'der', 'berg'], given: ['anna'] });
        expect(nameParts('Anna Maria Berg')).toEqual({ surname: ['berg'], given: ['anna', 'maria'] });
    });

    test('only a name, never an email address, is sent for the open student', () => {
        expect(sendableName('Jo Smith')).toBe('Jo Smith');
        expect(sendableName('jo.smith@school.test')).toBeNull();
    });
});

describe('preparing a file', () => {
    test.each([
        [{ size: 100000, width: 1200, height: 800 }, false],
        [{ size: 100000 }, false],
        [{ size: 100000, width: 4032, height: 3024 }, true],
        [{ size: 100000, width: 800, height: IMAGE_LIMITS.longEdge + 1 }, true],
        [{ size: IMAGE_LIMITS.targetBytes + 1 }, true],
    ])('an image %j is shrunk first: %s', (image, expected) => {
        expect(shouldShrink(image)).toBe(expected);
    });

    test('a large photo is shrunk in the browser, without a web worker, to Claude\'s long edge', async () => {
        const photo = new File([new Uint8Array(IMAGE_LIMITS.targetBytes + 10)], 'photo.jpg', { type: 'image/jpeg' });
        mockCompress.mockResolvedValue(new Blob([new Uint8Array(900000)], { type: 'image/jpeg' }));
        const { file } = await prepareUpload(photo);
        expect(mockCompress).toHaveBeenCalledWith(photo, expect.objectContaining({ maxWidthOrHeight: 2576, useWebWorker: false, fileType: 'image/jpeg' }));
        expect(file).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg', size: 900000 });
    });

    test('a photo still too large after shrinking is refused with what to do', async () => {
        mockCompress.mockResolvedValue(new Blob([new Uint8Array(3.75 * 1024 * 1024 + 1)], { type: 'image/png' }));
        await expect(prepareUpload(new File([new Uint8Array(5 * 1024 * 1024)], 'shot.png', { type: 'image/png' })))
            .rejects.toThrow('This image is still too large after shrinking it. Crop it to just the timetable and try again.');
    });

    test('a small screenshot is sent as it is', async () => {
        mockCompress.mockReset();
        const shot = new File(['png'], 'shot.png', { type: 'image/png' });
        expect((await prepareUpload(shot)).file).toBe(shot);
        expect(mockCompress).not.toHaveBeenCalled();
    });

    test('a spreadsheet that never finishes opening gives up after 15 seconds with advice', async () => {
        jest.useFakeTimers();
        mockReadXlsx.mockReturnValue(new Promise(() => {}));
        const pending = prepareUpload(new File(['PK'], 'term.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const outcome = expect(pending).rejects.toThrow('This spreadsheet could not be opened here. Save it as a CSV or PDF and try again.');
        await jest.advanceTimersByTimeAsync(15000);
        await outcome;
        jest.useRealTimers();
    });

    test('a spreadsheet the reader rejects gives the same advice', async () => {
        mockReadXlsx.mockRejectedValue(new Error('Worker blocked by policy'));
        await expect(prepareUpload(new File(['PK'], 'term.xlsx', { type: '' }))).rejects.toThrow('This spreadsheet could not be opened here.');
    });

    test('a timeout always settles and is cleared once the work finishes', async () => {
        jest.useFakeTimers();
        await expect(withTimeout(Promise.resolve('done'), 1000, 'late')).resolves.toBe('done');
        expect(jest.getTimerCount()).toBe(0);
        jest.useRealTimers();
    });
});
