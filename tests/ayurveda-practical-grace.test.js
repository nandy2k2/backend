const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../services/ayurvedaPracticalGraceRules'), { letterHtml } = require('../services/ayurvedaExamRules'), { combineMarksheets } = require('../services/preExamAyurvedaConductRules');
const staff = ['a', 'b'].map(n => ({ name: n, email: `${n}@x.in` })), students = ['1', '2'].map(n => ({ studentid: n, regno: `R${n}` })), ctx = { staff, students };
const input = (examiners, x) => ({ startdate: '2026-05-01', enddate: '2026-05-10', passpercent: 50, max1: 50, method: 'average', examiners, ...x }), ex = (slot, n, ids, id) => ({ slot, email: `${n}@x.in`, students: ids, id });
test('practical allocation: dates, limits, people, students and overlaps', () => {
  const bad = (d, re, c = ctx) => assert.throws(() => G.cleanPractical(d, c), re), ok = [ex(1, 'a', ['1', '2'])];
  bad(input(ok, { enddate: '2026-04-01' }), /before/); bad(input(ok, { max1: 0 }), /Maximum marks/); bad(input(ok, { passpercent: '' }), /Pass percentage/); bad(input(ok, { method: 'x' }), /combined/);
  bad(input([]), /external examiner/); bad(input([ex(2, 'a', ['1'])]), /external examiner/); bad(input([ex(3, 'a', ['1'])]), /External or Internal/); bad(input([ex(1, 'z', ['1'])]), /staff users/); bad(input([ex(1, 'a', [])]), /at least one student/); bad(input([ex(1, 'a', ['9'])]), /not approved/);
  bad(input([ex(1, 'a', ['1']), ex(1, 'b', ['1'])]), /already allocated/); bad(input([ex(1, 'a', ['1']), ex(2, 'a', ['1'])]), /both examiners/); bad(input([ex(1, 'a', ['1']), ex(1, 'a', ['2'])]), /listed twice/);
  bad(input([...ok, ex(2, 'b', ['1'])], { method: 'add', max2: '' }), /internal examiner/);
  assert.equal(G.cleanPractical(input([...ok, ex(2, 'b', ['1'])]), ctx).max2, 50);
});
test('practical allocation: entered marks are protected', () => {
  const old = { max1: 50, max2: null, method: 'average', examiners: [{ _id: 'x', slot: 1, email: 'a@x.in', name: 'a', students: ['1'] }] }, sheets = [{ allotid: 'x', submitted: true, entries: { 1: { status: 'Present', marks: 20 } } }], c = { ...ctx, old, sheets };
  assert.throws(() => G.cleanPractical(input([ex(1, 'b', ['1'], 'x')]), c), /cannot be replaced/); assert.throws(() => G.cleanPractical(input([ex(1, 'a', ['2'], 'x')]), c), /you removed/); assert.throws(() => G.cleanPractical(input([ex(1, 'a', ['1', '2'], 'x')]), c), /submitted/);
  assert.throws(() => G.cleanPractical(input([ex(1, 'b', ['1'])]), c), /cannot be removed/); assert.throws(() => G.cleanPractical(input([ex(1, 'a', ['1'], 'x')], { max1: 40 }), c), /no longer be changed/);
  assert.equal(G.cleanPractical(input([ex(1, 'a', ['1'], 'x')]), c).examiners[0]._id, 'x');
});
test('practical result: average or sum, waits for everyone, reports attendance conflicts', () => {
  const order = { method: 'average', max1: 50, max2: 50, examiners: [{ _id: 'x', slot: 1, students: ['1', '2'] }, { _id: 'y', slot: 2, students: ['1', '2'] }] }, P = marks => ({ status: 'Present', marks }), A = { status: 'Absent', marks: null };
  const run = (o, e, i, submitted = true) => G.practicalResult(o, [{ allotid: 'x', submitted: true, entries: e }, { allotid: 'y', submitted, entries: i }], students);
  assert.deepEqual(run(order, { 1: P(20), 2: A }, { 1: P(25), 2: A }).entries, { 1: P(22.5), 2: A }); assert.equal(run(order, { 1: P(20), 2: A }, { 1: P(25), 2: A }).complete, true);
  const add = run({ ...order, method: 'add', max2: 30 }, { 1: P(20), 2: P(1) }, { 1: P(25), 2: P(2) }); assert.equal(add.entries[1].marks, 45); assert.equal(add.maxmarks, 80);
  assert.equal(run(order, { 1: P(1), 2: P(1) }, { 1: P(1), 2: P(1) }, false).complete, false);
  const c = run(order, { 1: P(1), 2: P(1) }, { 1: A, 2: P(1) }); assert.deepEqual(c.conflicts, ['R1']); assert.equal(c.complete, false);
  const one = G.practicalResult({ method: 'add', max1: 50, max2: null, examiners: [{ _id: 'x', slot: 1, students: ['1'] }] }, [], students); assert.equal(one.unallocated, 1); assert.equal(one.maxmarks, 50);
});
const sub = (coursecode, obtained, x) => ({ coursecode, course: coursecode, max: 100, pass: 50, obtained, result: obtained === null ? 'Pending' : obtained >= 50 ? 'Pass' : 'Fail', ...x }), row = (...subjects) => ({ studentid: '1', regno: 'R1', max: subjects.length * 100, subjects }), rules = { courses: [{ coursecode: 'A', max: 5 }, { coursecode: 'B', max: 5 }], overall: 6 };
test('grace rules: limits, duplicates and marks already given', () => {
  const courses = [{ coursecode: 'A', course: 'Anatomy' }], clean = (d, g = []) => G.cleanGraceRules(d, courses, g), given = [{ coursecode: 'A', course: 'Anatomy', entries: { 1: { grace: 4 } } }];
  assert.deepEqual(clean({ courses: [{ coursecode: 'a', max: '5' }], overall: '' }), { courses: [{ coursecode: 'A', course: 'Anatomy', max: 5 }], overall: null });
  assert.throws(() => clean({ courses: [{ coursecode: 'A', max: 0 }] }), /more than 0/); assert.throws(() => clean({ courses: [{ coursecode: 'A', max: 1.3 }] }), /half/); assert.throws(() => clean({ courses: [{ coursecode: 'Z', max: 1 }] }), /course of this exam/); assert.throws(() => clean({ courses: [{ coursecode: 'A', max: 1 }, { coursecode: 'a', max: 2 }] }), /already has/);
  assert.throws(() => clean({ courses: [{ coursecode: 'A', max: 3 }] }, given), /already applied/); assert.throws(() => clean({ courses: [{ coursecode: 'A', max: 5 }], overall: 3 }, given), /in total/);
});
test('grace suggestion: only what is needed to pass, within the course and overall limits', () => {
  const s = (r, code, x) => G.suggest(r, code, { rules, graces: [], ...x });
  assert.equal(s(row(sub('A', 46)), 'A'), 4); assert.equal(s(row(sub('A', 47.75)), 'A'), 2.5); assert.equal(s(row(sub('A', 40)), 'A'), 0); assert.equal(s(row(sub('A', 60)), 'A'), 0); assert.equal(s(row(sub('A', 46, { result: 'Absent' })), 'A'), 0); assert.equal(s(row(sub('A', null)), 'A'), 0);
  const both = row(sub('A', 46), sub('B', 47)); assert.equal(s(both, 'B'), 3); assert.equal(s(both, 'A'), 0);
  assert.equal(s(both, 'A', { graces: [{ coursecode: 'B', entries: { 1: { grace: 2 } } }] }), 4);
});
test('grace saving: checks limits, changed marks and absent students', () => {
  const clean = (v, r = row(sub('A', 46)), graces = []) => G.cleanGrace({ 1: v }, [r], 'A', { rules, graces });
  assert.deepEqual(clean({ grace: 4, original: 46 }), { 1: { grace: 4, original: 46, pass: 50 } });
  assert.throws(() => clean({ grace: 4, original: 45 }), /changed/); assert.throws(() => clean({ grace: 5.5, original: 46 }), /at most 5/); assert.throws(() => clean({ grace: 1.2, original: 46 }), /half/); assert.throws(() => clean({ grace: -1, original: 46 }), /0 or more/);
  assert.throws(() => clean({ grace: 4, original: 46 }, undefined, [{ coursecode: 'B', entries: { 1: { grace: 3 } } }]), /overall limit/); assert.throws(() => clean({ grace: 2, original: 99 }, row(sub('A', 99))), /more than 100/); assert.throws(() => clean({ grace: 1, original: 0 }, row(sub('A', 0, { result: 'Absent' }))), /absent/);
  assert.throws(() => G.cleanGrace({}, [], 'C', { rules, graces: [] }), /grace rule/);
});
test('grace on the marksheet: totals and result move, changed marks wait for a new check', () => {
  const g = [{ coursecode: 'A', entries: { 1: { grace: 4, original: 46, pass: 50 } } }], m = G.applyGrace([{ ...row(sub('A', 46), sub('B', 70)), total: 116, result: 'Fail' }], g)[0];
  assert.equal(m.result, 'Pass'); assert.equal(m.total, 120); assert.equal(m.percentage, 60); assert.deepEqual([m.subjects[0].original, m.subjects[0].grace, m.subjects[0].obtained], [46, 4, 50]); assert.deepEqual(m.failed, []);
  const old = G.applyGrace([row(sub('A', 48))], g)[0]; assert.equal(old.result, 'Incomplete'); assert.equal(old.subjects[0].graceStale, true);
  const same = [row(sub('A', 46))]; assert.equal(G.applyGrace(same, []), same);
});
test('letter and pass percentage of allocated practicals', () => {
  const html = letterHtml({ exam: { title: 'W', group: 'Regular', month: 'May', year: 2026 }, paper: { program: 'BAMS', programcode: 'B', semester: '1', academicyear: '2025-26', course: 'Prac', coursecode: 'P1', totalmarks: 50, startdate: '2026-05-01', enddate: '2026-05-10' }, examiner: { slot: 1, name: 'A', email: 'a@x.in' }, issued: '2026-04-01', menu: 'Ayurveda Practical > Practical marks entry', practical: { role: 'External practical examiner', students: 7 } });
  assert.match(html, /External practical examiner/); assert.match(html, /Students allotted/); assert.doesNotMatch(html, /undefined|answer books/);
  const sheet = p => combineMarksheets([{ studentid: '1', subjects: [] }], [], [{ _id: 'm', kind: 'Practical', coursecode: 'P1', maxmarks: 50, passpercent: p, submitted: true, entries: { 1: { status: 'Present', marks: 22 } } }])[0].subjects[0].result;
  assert.equal(sheet(40), 'Pass'); assert.equal(sheet(undefined), 'Fail');
});
