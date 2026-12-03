import { buildPrefilledStaffFromTutorFilter } from '@/utils/calendarStaffPrefill';

const at = time => new Date(`2027-02-08T${time}:00+11:00`);
const tutors = [{ email: 'una@kings.test', name: 'Una', roles: ['tutor'] }];
const prefill = availability => buildPrefilledStaffFromTutorFilter([{ value: 'una@kings.test', label: 'Una' }], tutors, availability, at('08:40'), at('09:40'));

test('onsite time joined to remote time covers the event, as the form decides', () => {
    const joined = [
        { tutor: 'una@kings.test', start: at('08:40'), end: at('09:10'), locationType: 'onsite' },
        { tutor: 'una@kings.test', start: at('09:10'), end: at('09:40'), locationType: 'remote' },
    ];
    expect(prefill(joined)).toEqual([{ value: 'una@kings.test', label: 'Una', roles: ['tutor'], locationType: 'onsite' }]);
});

test('a gap leaves the tutor unavailable, and one interval keeps its own location', () => {
    expect(prefill([{ tutor: 'una@kings.test', start: at('08:40'), end: at('09:00'), locationType: 'onsite' }])[0].locationType).toBe('unavailable');
    expect(prefill([{ tutor: 'una@kings.test', start: at('08:00'), end: at('10:00'), locationType: 'remote' }])[0].locationType).toBe('remote');
});
