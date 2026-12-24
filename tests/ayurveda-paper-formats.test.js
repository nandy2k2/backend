const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../services/ayurvedaExamRules'), F = require('../services/ayurvedaPaperFormats'), C = require('../services/preExamAyurvedaConductRules'), X = require('../services/postExamAyurvedaRules');
const { nursing, bca } = F.formats;
const fill = (pattern, change = {}) => C.blankQuestions(pattern).map(q => ({ ...q, text: `Question ${q.no}`, options: q.options.map((_, i) => `Option ${i}`), answer: q.options.length ? 'b' : '', ...change[q.no] }));

test('the two formats add up like the printed papers', () => {
  const parts = f => ['I', 'II'].map(p => E.totalOf(f.pattern.filter(s => s.part === p)));
  assert.deepEqual([parts(nursing), parts(bca)], [[37, 38], [25, 25]]); assert.deepEqual([E.totalOf(nursing.pattern), E.totalOf(bca.pattern), E.totalOf(F.formats.bams.pattern)], [75, 50, 100]);
  assert.equal(F.keyOf({}), 'bams'); assert.equal(F.keyOf({ format: 'constructor' }), 'bams'); assert.equal(F.byPage('submit', 'submit-paper-bca'), 'bca');
});
test('papers: OR questions are written separately, the right answer is kept for MCQs only and checked', () => {
  const qs = C.cleanQuestions(fill(nursing.pattern), true, nursing.pattern), q = no => qs.find(x => x.no === no);
  assert(q('2') && q('2 OR')); assert.equal(q('1.1').answer, 'B'); assert.equal(q('2').answer, '');
  assert.equal(C.cleanQuestions(fill(nursing.pattern, { 3.1: { answer: 'A' } }), true, nursing.pattern).find(x => x.no === '3.1').answer, '');
  assert.throws(() => C.cleanQuestions(fill(bca.pattern, { 1.2: { answer: 'E' } }), false, bca.pattern), /1\.2.*A, B, C or D/);
  assert.throws(() => C.cleanQuestions(fill(bca.pattern, { '3 OR': { text: '' } }), true, bca.pattern), /Missing: 3 OR/);
  assert.equal(C.cleanQuestions(fill(F.formats.bams.pattern, { 1.1: { answer: '' } }), true)[0].answer, ''); // marking the answer is optional
});
test('marks: only the best three of an "any three" question count, in entry, OMR and full marks', () => {
  const e = E.cleanEntry({ answers: { 3.1: 2, 3.2: 5, 3.3: 4, 3.4: 3, 2.1: 8 } }, nursing.pattern, 'question'); assert.equal(e.total, 20);
  const full = Object.fromEntries(E.questions(nursing.pattern).map(q => [q.key, q.max])); assert.equal(E.cleanEntry({ answers: full }, nursing.pattern, 'question').total, 75);
  assert.equal(X.withOmr({ answers: { 4.1: 2, 4.2: 2, 4.3: 2, 4.4: 1 } }, { 1.1: 1 }, nursing.pattern).total, 7);
  assert.throws(() => E.cleanEntry({ answers: { 3.1: 6 } }, nursing.pattern, 'question'), /maximum is 5/); assert.throws(() => E.cleanEntry({ total: 51 }, bca.pattern, 'total'), /maximum is 50/);
  assert.equal(E.cleanEntry({ answers: { 1.1: 1, 2.1: 5 } }, E.defaultPattern, 'question').total, 6);
});
test('assessment order: a fixed format ignores an edited pattern and is locked once marks exist', () => {
  const ctx = { staff: [{ name: 'a', email: 'a@x.in' }], present: [{ studentid: '1', regno: 'R1' }] }, input = x => ({ startdate: '2026-05-01', enddate: '2026-05-10', examiners: [{ id: 'e1', slot: 1, email: 'a@x.in', students: ['1'] }], ...x });
  const old = { format: 'nursing', pattern: nursing.pattern, examiners: [{ _id: 'e1', slot: 1, email: 'a@x.in', name: 'a', students: ['1'] }] }, sheets = [{ allotid: 'e1', entries: { 1: { total: 4 } } }];
  const o = X.cleanOrder(input({ format: 'nursing', pattern: [{ count: 1, marks: 1 }] }), { ...ctx, old, sheets }); assert.deepEqual([o.format, o.totalmarks], ['nursing', 75]);
  assert.throws(() => X.cleanOrder(input({ format: 'bca' }), { ...ctx, old, sheets }), /no longer be changed/); assert.throws(() => X.cleanOrder(input({ format: 'x' }), { ...ctx, old }), /paper format/);
  assert.equal(X.cleanOrder(input({ examiners: [{ slot: 1, email: 'a@x.in', students: ['1'] }] }), ctx).format, 'bams');
});
