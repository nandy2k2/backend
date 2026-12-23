const test = require('node:test'), assert = require('node:assert/strict');
const I = require('../services/attendanceInsights'), R = require('../services/facultyExamRules');
const row = (regno, n, attendance, x) => ({ regno, student: regno, classid: `k${x?.coursecode || 'P1'}${n}`, classdate: `2026-12-${String(n).padStart(2, '0')}`, classtime: '10:00', coursecode: 'P1', course: 'Optics', programcode: 'BSC', semester: '1', attendance, ...x });
const run = (rows, opts, range) => { const c = I.collector(range); rows.forEach(c.add); return c.result(opts); };

test('percentages, shortage and classes missed in a row', () => {
  const d = run([...[1, 1, 1, 1].map((v, i) => row('A', i + 1, v)), ...[1, 0, 0, 0].map((v, i) => row('B', i + 1, v)), ...[0, 0, 1, 1].map((v, i) => row('C', i + 1, v))]);
  assert.deepEqual([d.students, d.classes, d.held, d.present, d.percentage, d.short, d.absent, d.risk], [3, 4, 12, 7, 58.3, 2, 1, 2]); const by = Object.fromEntries(d.rows.map(r => [r.regno, r]));
  assert.deepEqual(by.A.reasons, []); assert.deepEqual(by.B.reasons, ['absent', 'short']); assert.equal(by.B.streak, 3); assert.equal(by.B.lastpresent, '2026-12-01'); assert.deepEqual(by.C.reasons, ['short']);
  assert.equal(run([row('A', 1, 0), row('A', 2, 0)], { streak: 2, minimum: 1 }).absent, 1);
});
test('a class counts once, even with supplementary attendance; dates limit the classes', () => {
  assert.equal(run([row('A', 1, 0), row('A', 1, 1)]).rows[0].percentage, 100); assert.equal(run([row('A', 1, 0), row('A', 9, 1)], {}, { from: '2026-12-05' }).held, 1);
  const two = run([row('A', 1, 1), row('A', 2, 0, { coursecode: 'P2', course: 'Heat' })]); assert.equal(two.rows[0].percentage, 50); assert.equal(two.rows[0].short.length, 1); assert.equal(run([]).percentage, 0);
});
test('rules and messages are checked', () => {
  assert.throws(() => I.settings({ minimum: 0 })); assert.throws(() => I.settings({ streak: 1.5 })); assert.throws(() => I.settings({ from: '2026-12-10', to: '2026-12-01' })); assert.equal(I.settings({}).minimum, 75);
  assert.throws(() => I.cleanEmail({ subject: '', body: 'x' })); assert.throws(() => I.cleanEmail({ subject: 'Hi {{salary}}', body: 'Please attend your classes' }), /not a valid detail/); assert.throws(() => I.cleanWhatsapp({ values: [''] }));
  const c = I.contacts({ email: 'bad', phone: '98765 43210', fathermobile: '9876500000' }, 'whatsapp', 'both'); assert.deepEqual(c.map(x => x.address), ['919876543210', '919876500000']); assert.equal(I.contacts({ email: 'bad' }, 'email', 'student')[0].address, '');
  assert(!I.mail({ subject: 'S', body: 'Hello {{name}}' }, { name: '<script>' }).html.includes('<script>'));
});
const mcq = x => ({ section: 'A', questiontype: 'MCQ', questiontext: 'Q', marks: 1, options: [{ optiontext: 'a', iscorrect: true }, { optiontext: 'b' }], ...x }), exam = { examname: 'Mid', starttime: '2027-01-05T04:30:00Z', endtime: '2027-01-05T06:30:00Z', durationminutes: 60, status: 'Published', questions: [mcq()] };
test('online exam: fields, questions and locked questions', () => {
  assert.deepEqual(R.cleanExam(exam).errors, {}); const bad = R.cleanExam({ ...exam, examname: '', endtime: '2027-01-05T04:00:00Z', durationminutes: 0 }).errors; assert(bad.examname && bad.endtime && bad.durationminutes);
  assert(Object.keys(R.cleanExam({ ...exam, questions: [mcq({ options: [{ optiontext: 'a' }, { optiontext: 'b' }] })] }).errors).length); assert(Object.keys(R.cleanExam({ ...exam, questions: [] }).errors).length);
});
test('copying a question keeps its table or drawing', () => {
  const old = { ...exam, sections: [{ sectionname: 'A', questions: [{ _id: 'q1', ...mcq(), tabledata: [['x', 'y']], contentblocks: [{ blocktype: 'table', tabledata: [['x']] }] }] }] };
  const q = R.cleanExam({ ...exam, questions: [mcq({ _id: 'q1' }), mcq({ copyof: 'q1' })] }, { old }).value.sections.flatMap(s => s.questions); assert.equal(q.length, 2); assert(q[1].contentblocks?.length); assert(!q[1]._id);
});
test('mind maps and class groups', () => {
  const n = (id, label) => ({ id, data: { label, kind: 'Topic' }, position: { x: 1, y: 2 } }); assert.deepEqual(R.cleanMap({ title: 'M', nodes: [n('a', 'A')], edges: [{ source: 'a', target: 'zz' }] }).errors, {}); assert.equal(R.cleanMap({ title: 'M', nodes: [n('a', 'A')], edges: [{ source: 'a', target: 'zz' }] }).value.edges.length, 0);
  assert(R.cleanMap({ title: '', nodes: [n('a', '')] }).errors.title); assert(R.cleanGroup({ groupname: '' }).errors.groupname); assert(R.cleanGroup({ groupname: 'Batch 1' }, ['batch 1']).errors.groupname);
});
