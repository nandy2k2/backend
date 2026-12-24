const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const P = require('../controllers/coordinatorPromotions'), semesters = ['1', '2', '3', '4'], s = { semester: '2', section: 'A', academicyear: '2026-27' };
test('semester order understands numbers, names and Roman numbers', () => { assert.deepEqual(['3', 'Semester 3', 'III', 'Sem IV', 'Final'].map(P.rank).map(String), ['3', '3', '3', '4', 'NaN']); assert(P.isLower('3', '2')); assert(!P.isLower('Final', '2')); });
test('promotion keeps section and year unless they are given', () => {
  assert.deepEqual(P.plan(s, { semester: '3' }, { semesters }), { from: s, to: { ...s, semester: '3' }, errors: {} });
  assert.deepEqual(P.plan(s, { semester: '3', section: 'B', academicyear: '2027-28' }, { semesters }).to, { semester: '3', section: 'B', academicyear: '2027-28' });
});
test('wrong targets are refused', () => {
  const e = (t, o, x = {}) => P.plan({ ...s, ...x }, t, { semesters, ...o }).errors;
  assert(e({}).semester); assert(e({ semester: '9' }).semester); assert(e({ semester: '2' }).semester); assert(e({ semester: '1' }).semester); assert(!e({ semester: '1' }, { allowlower: true }).semester); assert(e({ semester: '3', academicyear: '2027-29' }).academicyear); assert(e({ semester: '3', section: 'x'.repeat(51) }).section);
  assert(P.validYear('2099-00')); assert(!P.validYear('2026'));
});
test('cancelled students need to be included on purpose', () => { const c = { ...s, cancelled: true }; assert(P.plan(c, { semester: '3' }, { semesters }).errors.student); assert.deepEqual(P.plan(c, { semester: '3' }, { semesters, includecancelled: true }).errors, {}); assert(P.isCancelled({ status1: ' admission cancelled ' })); assert(!P.isCancelled({ status1: 'Active' })); });
test('Excel template and AI help', () => {
  const t = JSON.parse(fs.readFileSync(path.join(__dirname, '../../ep3-main/src/pages/onboardingTemplates.json'), 'utf8'))['ac-promotion']; assert.deepEqual(Object.values(t.headers), ['regno', 'semester', 'section', 'academicyear', 'includecancelled']); assert(t.samples.every(r => /^sample/i.test(r['Reg No'])));
  assert.match(fs.readFileSync(path.join(__dirname, '../services/aiHelpKnowledge.js'), 'utf8'), /student_promotion_dashboard/);
});
