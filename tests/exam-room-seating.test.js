const test = require('node:test'), assert = require('node:assert/strict'), S = require('../services/examRoomSeating');
const room = (id, n, o = {}) => ({ id, room: id, ready: true, layout: S.layoutFor(n), ...o }), people = (code, n, x = {}) => Array.from({ length: n }, (_, i) => ({ id: `${code}${i}`, regno: `${code}${i}`, student: code, coursecode: code, programcode: 'P', semester: '1', ...x })), none = rooms => new Map(rooms.map(r => [r.id, new Map()])), rule = o => S.cleanRule({ ...o });
const near = (set, rooms, list) => { const c = new Map(list.map(s => [s.id, s.coursecode])); let n = 0; for (const r of rooms) { const at = new Map(S.seatsOf(r.layout).map(s => [s.seat, s])), by = new Map(set.filter(x => x.room === r.id).map(x => { const p = at.get(x.seat); return [`${p.r},${p.c}`, c.get(x.id)]; })); for (const [p, v] of by) { const [a, b] = p.split(',').map(Number); if (by.get(`${a},${b + 1}`) === v) n++; if (by.get(`${a + 1},${b}`) === v) n++; } } return n; };
test('layouts keep their seat count and names', () => {
  for (const n of [1, 7, 24, 61, 300, 777, 1000]) { const l = S.layoutFor(n); assert.equal(S.seatsOf(l).length, n); assert.deepEqual(S.cleanLayout(l).errors, {}, String(n)); }
  assert.deepEqual(S.seatsOf({ cells: ['SGS', 'XSS'] }).map(s => s.seat), ['A1', 'A2', 'B2', 'B3']); assert.ok(S.cleanLayout({ cells: ['SS', 'S'] }).errors.layout); assert.ok(S.cleanLayout({ cells: ['GX'] }).errors.layout); assert.ok(S.cleanLayout({ cells: ['S<'] }).errors.layout);
  assert.equal(S.layoutOf({ noofseats: 5, layout: { cells: ['SS'] } }).drawn, false, 'the other page changed the number of seats'); assert.deepEqual(S.roomNames('101 to 103, Hall').list, ['101', '102', '103', 'Hall']); assert.match(S.roomNames('A1, a1').error, /twice/); assert.ok(S.roomNames('9 to 1').error);
});
test('Excel rows', () => {
  const r = S.cleanRoomRow({ campus: 'M', building: 'A', floor: 'G', room: '1', rows: '2', seatsinrow: '4', aisleafter: '2', door: 'Left' }); assert.deepEqual(r.errors, {}); assert.deepEqual(r.value.layout.cells, ['SSGSS', 'SSGSS']); assert.equal(r.value.layout.door, 'left');
  assert.deepEqual(Object.keys(S.cleanRoomRow({ campus: 'M', building: 'A', room: '1', rows: '99', seatsinrow: '4', aisleafter: '4', door: 'x' }).errors).sort(), ['aisleafter', 'door', 'floor', 'rows']);
});
test('students of one paper are kept apart when there is room, and nobody shares a seat', () => {
  const rooms = [room('r1', 30), room('r2', 30)], list = [...people('A', 25), ...people('B', 25)]; let r = S.place(list, rooms, none(rooms), rule()); assert.equal(r.set.length, 50); assert.equal(new Set(r.set.map(x => x.room + x.seat)).size, 50); assert.equal(r.near, 0); assert.equal(near(r.set, rooms, list), 0);
  r = S.place(people('A', 40), rooms, none(rooms), rule()); assert.equal(r.set.length, 40, 'one course still gets seats'); r = S.place(people('A', 30), rooms, none(rooms), rule({ every: 2 })); assert.equal(near(r.set, rooms, people('A', 30)), 0, 'every second seat'); r = S.place(people('A', 70), rooms, none(rooms), rule()); assert.deepEqual([r.set.length, r.left], [60, 10]);
  r = S.place(people('A', 30), rooms, none(rooms), rule({ share: 'even', mix: 'together' })); assert.equal(r.set.filter(x => x.room === 'r1').length, 15); const taken = none(rooms); taken.get('r1').set('A1', 'z'); assert.ok(!S.place(list, rooms, taken, rule()).set.some(x => x.room === 'r1' && x.seat === 'A1'));
});
test('AI plan: only what fits is used, the rest is placed by the system', () => {
  const rooms = [room('r1', 20), room('r2', 20)], list = [...people('A', 15), ...people('B', 15)], free = rooms.map(r => ({ ...r, free: 20 })), q = S.seatingPrompt(list, free, rule(), 'B downstairs'); assert.ok(!q.message.includes('A0') && q.message.includes('15 students'));
  const out = S.readSeating([{ room: 1, course: 1, count: 99, note: 'x' }, { room: 1, course: 2, count: 10 }, { room: 9, course: 1, count: 2 }, { room: 2, course: 2, count: -1 }], q.groups, free); assert.deepEqual(out.plan.map(p => p.count), [15, 5]); assert.equal(out.left, 10);
  const r = S.place(list, rooms, none(rooms), rule(), out.plan); assert.equal(r.set.length, 30); assert.equal(new Set(r.set.map(x => x.id)).size, 30); assert.equal(new Set(r.set.map(x => x.room + x.seat)).size, 30); assert.equal(r.set.filter(x => x.room === 'r1').length, 20);
});
test('checks: overlapping times, unknown seats and rooms', () => {
  const a = S.sittingOf('2026-12-07', '10:00 AM - 1:00 PM'), b = S.sittingOf('07/12/2026', '10.00 am to 1.00 pm'), c = S.sittingOf('2026-12-07', '12:00 PM - 3:00 PM'), d = S.sittingOf('2026-12-07', '2:00 PM - 5:00 PM'); assert.equal(a.key, b.key); assert.ok(S.overlaps(a, c)); assert.ok(!S.overlaps(a, d));
  const rooms = [room('r1', 4), room('r2', 4, { ready: false })], p = (id, r, seat, sitting) => ({ id, regno: id, room: r, seat, sitting }), all = l => S.checkSeats(l, new Set(l.map(x => x.id)), rooms, [p('z', 'r1', 'A4', c)]);
  assert.deepEqual(Object.keys(all([p('1', 'r1', 'A1', a), p('2', 'r1', 'A1', c), p('3', 'r1', 'A1', d), p('4', 'r1', 'Z9', a), p('5', 'r2', 'A1', a), p('6', 'r1', 'A4', a), p('7', '', '', a)])).sort(), ['2', '3', '4', '5', '6']); assert.deepEqual(all([p('1', 'r1', 'A1', a), p('3', 'r1', 'A1', d)]), {}, 'morning and afternoon share a seat');
  const seats = S.seatsOf(rooms[0].layout); assert.equal(S.seatIn({ seatno: 'Seat 3' }, seats), 'A3'); assert.equal(S.seatIn({ seatno: '1001' }, seats), ''); assert.equal(S.seatIn({ roomseat: 'q1', seatno: 'Seat 1' }, seats), '');
});
