const test = require('node:test'), assert = require('node:assert/strict'), I = require('../services/invigilationRules'), S = require('../services/examRoomSeating');
const day = '2099-01-05', am = S.sittingOf(day, '10:00 AM - 1:00 PM'), late = S.sittingOf(day, '12:00 PM - 3:00 PM'), pm = S.sittingOf(day, '2:00 PM - 5:00 PM'), who = (n, x = {}) => ({ email: `${n}@x.in`, name: n, off: [], maxduties: 0, active: 'Yes', ...x }), place = (sitting, room, x = {}) => ({ sitting, room, n: 30, now: [], courses: new Set(['c1']), ...x }), rule = b => I.cleanRule(b).value;
test('a random plan shares duties fairly and never uses one person twice at a time', () => {
  for (let i = 0; i < 40; i++) {
    const { rows, gaps } = I.planDuties([place(am, '1'), place(am, '2'), place(pm, '1'), place(pm, '2')], ['a', 'b', 'c', 'd'].map(n => who(n)), [], rule({}), new Map()); assert.equal(gaps.length, 0); const all = rows.flatMap(r => r.emails); assert.equal(new Set(all).size, 4, 'everyone has one duty');
  }
  const short = I.planDuties([place(am, '1'), place(late, '2')], [who('a')], [], rule({}), new Map()); assert.equal(short.gaps.length, 1, 'times that overlap need two people');
});
test('a plan respects days off, the most duties, own courses and existing invigilators', () => {
  const people = [who('off', { off: [day] }), who('full', { maxduties: 1 }), who('teach'), who('gone', { active: 'No' }), who('ok')], busy = [{ sitting: S.sittingOf('2099-01-01', '10:00 AM - 1:00 PM'), room: '9', email: 'full@x.in' }], teaches = new Map([['teach@x.in', new Set(['c1'])]]);
  const run = (b, x) => I.planDuties([place(am, '1', x)], people, busy, rule(b), teaches).rows[0].emails; assert.deepEqual(run({}), ['ok@x.in']); assert.deepEqual(run({ count: 2, avoid: false }).sort(), ['ok@x.in', 'teach@x.in']); assert.deepEqual(run({}, { now: ['teach@x.in'] }), ['teach@x.in']);
  assert.equal(I.needOf(rule({ mode: 'students', count: 25 }), 30), 2); assert.ok(I.cleanRule({ count: 11 }).errors.count);
});
test('saving checks clashes, days off, limits and marked duties', () => {
  const people = [who('a'), who('b', { off: [day] }), who('m', { maxduties: 1 })], at = (s, room, now = []) => [`${s.key}|${room}`, { sitting: s, room, now }], row = (s, room, ...e) => ({ sitting: s.key, room, emails: e.map(n => `${n}@x.in`) }), check = (rows, places, busy = []) => Object.values(I.checkDuties(rows, new Map(places), people, busy))[0] || '';
  assert.equal(check([row(am, '1', 'a')], [at(am, '1')]), ''); assert.match(check([row(am, '1', 'a'), row(late, '2', 'a')], [at(am, '1'), at(late, '2')]), /same time/); assert.equal(check([row(am, '1', 'a'), row(late, '1', 'a')], [at(am, '1'), at(late, '1')]), '', 'one room, two exams'); assert.match(check([row(am, '1', 'b')], [at(am, '1')]), /not available/); assert.match(check([row(am, '1', 'm'), row(pm, '1', 'm')], [at(am, '1'), at(pm, '1')]), /most allowed/); assert.match(check([row(am, '1', 'z')], [at(am, '1')]), /not in the list/);
  assert.match(check([row(am, '1')], [at(am, '1', [{ email: 'a@x.in', name: 'a', attendance: 'Present' }])]), /marked present/); const old = S.sittingOf('2020-01-01', '10:00 AM - 1:00 PM'); assert.match(check([row(old, '1', 'a')], [at(old, '1')]), /over/);
});
test('UFM levels run in order and nobody decides a case they reported', () => {
  const l = (level, n, x = {}) => ({ level, approvername: n, approveremail: `${n}@x.in`, active: 'Yes', ...x }), steps = I.stepsFor([l(3, 'c'), l(1, 'a'), l(1, 'b'), l(2, 'x', { active: 'No' })]); assert.deepEqual(steps.map(s => [s.level, s.approvers.length]), [[1, 2], [3, 1]]); const c = { approval: 'Pending', step: 0, steps, invigilatoremail: 'b@x.in' };
  assert.ok(I.mayDecide(c, [], 'A@x.in')); assert.ok(!I.mayDecide(c, [], 'b@x.in')); assert.ok(!I.mayDecide(c, [], 'c@x.in')); assert.ok(I.mayDecide(c, [l(1, 'new')], 'new@x.in')); assert.ok(!I.mayDecide({ ...c, approval: 'Returned' }, [], 'a@x.in')); assert.ok(I.cleanLevel({ level: 11 }, [], null).errors.level); assert.ok(I.cleanCase({ incidenttype: 'x', details: 'short' }).errors.details); assert.ok(I.cleanPerson({ off: '32/01/2027' }, who('a')).errors.off);
});
