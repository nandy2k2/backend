const test = require('node:test'), assert = require('node:assert/strict'), S = require('../services/examConductSeating');
const c = (id, x = {}) => ({ id, course: `Course ${id}`, coursecode: id, coursetype: 'Theory', program: 'B', programcode: 'B', semester: '1', semkey: '1', regulation: '', examcode: 'E', class: 'e|b|1', count: 10, from: '', to: '', date: '', start: '', end: '', slot: '', elective: false, ...x });
const at = (date, start = '10:00', end = '13:00') => ({ date, start, end, slot: S.slotText(start, end) });
const plan = x => S.cleanPlan({ from: '2026-12-07', to: '2026-12-12', days: [1, 2, 3, 4, 5, 6], slots: [{ start: '10:00', end: '13:00' }], ...x });

test('times are read in the ways people write them', () => { assert.deepEqual(S.parseSlot('10:00 AM - 1:00 PM'), { start: '10:00', end: '13:00' }); assert.equal(S.parseSlot('Slot 1'), null); assert.deepEqual(['12:15 am', '12.15 PM', '0.4375', '25:00', '10'].map(S.toTime), ['00:15', '12:15', '10:30', '', '']); assert.equal(S.slotText('09:05', '12:00'), '9:05 AM - 12:00 PM'); });
test('a student never has two papers together', () => {
  const day = at('2026-12-08'), bad = S.checkTimetable([c('A', day), c('B', { ...day, ...at('2026-12-08', '12:00', '14:00') })], [], []); assert.match(bad.errors['A.date'], /same class has Course B/);
  assert.deepEqual(S.checkTimetable([c('A', day), c('B', at('2026-12-08', '13:00', '15:00'))], [], []).errors, {}); assert.deepEqual(S.checkTimetable([c('A', { ...day, regnos: new Set(['1']) }), c('B', { ...day, regnos: new Set(['2']) })], [], []).errors, {}, 'different students');
  assert.match(S.checkTimetable([c('A', { ...day, class: 'x', regnos: new Set(['1']) })], [c('Z', { ...day, class: 'y', examcode: 'E2', regnos: new Set(['1']) })], []).errors['A.date'], /1 student has Course Z \(Z, E2\)/);
  assert.match(S.checkTimetable([c('A', { ...day, from: '2026-12-10', to: '2026-12-20' })], [], []).errors['A.date'], /10/); assert.equal(S.checkTimetable([c('A', at('2026-12-13')), c('B', day)], [], [{ date: '2026-12-08', name: 'Fest' }]).warnings.length, 2);
});
test('the automatic plan respects holidays, gaps, exam dates and shared courses', () => {
  const p = plan({ gap: 1 }).value, off = [{ date: '2026-12-07', name: 'H' }], l = S.makeTimetable([c('A'), c('B'), c('A2', { coursecode: 'A', class: 'e|c|1', programcode: 'C' })], [], off, p), by = Object.fromEntries(l.map(x => [x.id, x.date])); assert.equal(by.A, by.A2, 'same course together'); assert(!l.some(x => x.date === '2026-12-07')); assert(Math.abs(new Date(by.A) - new Date(by.B)) / 864e5 > 1);
  assert.equal(S.makeTimetable([c('A'), c('B'), c('C')], [], [], plan({ to: '2026-12-08' }).value).filter(x => x.date).length, 2); assert.equal(S.makeTimetable([c('A')], [c('X', at('2026-12-07'))], [], p)[0].date, '2026-12-09');
  assert.deepEqual(Object.keys(plan({ from: '', days: [], slots: [{ start: '10:00', end: '09:00' }], gap: 99 }).errors).sort(), ['days', 'from', 'gap', 'slots.0.end']);
});
test('AI dates are used only when they are allowed', () => {
  const p = plan().value, l = [c('A'), c('B'), c('C')], w = S.readWishes([{ n: 1, date: '2026-12-10', slot: 1, note: 'first' }, { n: 2, date: '2026-12-10', slot: 1 }, { n: 3, date: '2027-01-01', slot: 1 }, { n: 9, date: 'x', slot: 1 }], l, p), out = S.makeTimetable(l, [], [], p, w); assert.deepEqual([out[0].date, out[0].by, out[0].note], ['2026-12-10', 'ai', 'first']); assert.deepEqual([out[1].by, out[2].by], ['auto', 'auto']); assert.match(out[1].note, /same time as A/); assert.equal(new Set(out.map(x => x.date)).size, 3);
  const q = S.timetablePrompt([{ ...c('A'), regnos: new Set(['REG77']) }], [], p, 'wish'); assert(!q.message.includes('REG77') && !q.message.includes('reg77')); assert.match(q.message, /wish/);
});
const e = (regno, coursecode, x = {}) => ({ id: regno + coursecode, regno, student: regno, program: 'B', programcode: 'B', semester: '1', semkey: '1', examcode: 'E', course: coursecode, coursecode, seatno: '', ...x });
test('seat numbers are given in order, kept and never repeated', () => {
  const v = x => S.cleanSeats({ start: '1', digits: 3, prefix: 'W-', ...x }).value, l = S.people([e('R10', 'A'), e('R2', 'A'), e('R2', 'B'), e('R3', 'A', { seatno: 'W-001' }), e('R3', 'B')], 'exam'), r = S.giveSeats(l, v()); assert.deepEqual(r.set.map(x => [x.regno, x.seatno]), [['R2', 'W-002'], ['R10', 'W-003'], ['R3', 'W-001']], 'R3 is copied to course B'); assert.deepEqual([r.fresh, r.kept], [2, 1]);
  assert.equal(S.people([e('R1', 'A'), e('R1', 'B')], 'course').length, 2); assert.deepEqual(Object.keys(S.cleanSeats({ start: '0', digits: 11, prefix: '*' }).errors).sort(), ['digits', 'prefix', 'start']);
  const s = S.people([e('R1', 'A', { seatno: '1' }), e('R2', 'A', { seatno: '2' }), e('R3', 'A', { seatno: '3', locked: true })], 'exam'), k = i => s[i].key; assert.match(S.checkSeats(s, [{ key: k(0), seatno: '2' }]).errors[k(0)], /R2/); assert.deepEqual(S.checkSeats(s, [{ key: k(0), seatno: '2' }, { key: k(1), seatno: '1' }]).errors, {}, 'a swap is fine'); assert.match(S.checkSeats(s, [{ key: k(2), seatno: '9' }]).errors[k(2)], /Attendance/); assert(S.checkSeats(s, [{ key: k(0), seatno: 'a*b' }]).errors[k(0)]);
});
