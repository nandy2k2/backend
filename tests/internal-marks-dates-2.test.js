const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const api = require('../controllers/internalMarksDates2');
const c = (programcode, semester, academicyear = '2026-27') => ({ academicyear, regulation: 'R26', program: programcode, programcode, semester });
const m = { exams: [{ academicyear: '2026-27', exam: 'Winter', examcode: 'W26', regulations: ['R26'] }, { academicyear: '2026-27', exam: 'A', examcode: 'X', regulations: [] }, { academicyear: '2025-26', exam: 'B', examcode: 'X', regulations: [] }], regulations: ['R26', 'R20'], semesters: ['1', '2', '9'], programs: [{ academicyear: '2026-27', program: 'BA', programcode: 'BA' }], classes: [c('BSC', '1'), c('BSC', '2')] };
test('dates are read from text and Excel numbers, and impossible ones are refused', () => {
  for (const v of ['2026-10-01', '01-10-2026', '1/10/2026', '2026-10-01T00:00:00Z', 46296, '46296']) assert.equal(api.toDate(v), '2026-10-01', String(v));
  for (const v of ['31-02-2026', '2026-13-01', 'soon', '', null, '10-10-26', '99']) assert.equal(api.toDate(v), '', String(v));
  assert.deepEqual(api.dateErrors({ startdate: '2026-10-05', enddate: '2026-10-05' }).errors, {}); assert(api.dateErrors({ startdate: '2026-10-05', enddate: '2026-10-04' }).errors.enddate); assert(api.dateErrors({ startdate: '2026-10-05', enddate: '2028-10-04' }).errors.enddate); assert.equal(Object.keys(api.dateErrors({}).errors).length, 2);
});
test('exam, regulation and class are taken from their masters', () => {
  assert.deepEqual(api.cleanExam({ examcode: 'w26' }, m), { v: { academicyear: '2026-27', exam: 'Winter', examcode: 'W26', regulation: 'R26' }, errors: {} });
  assert(api.cleanExam({ examcode: 'X', regulation: 'R26' }, m).errors.academicyear); assert.equal(api.cleanExam({ examcode: 'X', academicyear: '2025-26', regulation: 'r26' }, m).v.exam, 'B'); assert.match(api.cleanExam({ examcode: 'W26', academicyear: '2025-26' }, m).errors.examcode, /another academic year/); assert(api.cleanExam({ examcode: 'Z' }, m).errors.examcode); assert(api.cleanExam({ examcode: 'W26', regulation: 'R99' }, m).errors.regulation);
  const v = { academicyear: '2026-27', regulation: 'R26' }; assert.deepEqual(api.cleanClass({ programcode: 'bsc', semester: 2 }, v, m), { out: { program: 'BSC', programcode: 'BSC', semester: '2' }, errors: {} });
  assert.match(api.cleanClass({ programcode: 'BSC', semester: '9' }, v, m).errors.semester, /Regulation course map/); assert.deepEqual(api.cleanClass({ programcode: 'BA', semester: '9' }, v, m).errors, {}); assert(api.cleanClass({ programcode: 'ZZ', semester: '1' }, v, m).errors.programcode);
});
test('two exams of one class on the same days are found, neighbours are not', () => {
  const r = (examcode, startdate, enddate, semester = '1') => ({ ...c('BSC', semester), examcode, startdate, enddate }), a = r('E1', '2026-10-01', '2026-10-10');
  assert.equal(api.clashes([a], [r('E2', '2026-10-10', '2026-10-12')]).length, 1); assert.equal(api.clashes([a], [r('E2', '2026-10-11', '2026-10-12'), r('E1', '2026-10-01', '2026-10-10'), r('E2', '2026-10-01', '2026-10-10', '2'), r('E3', '46296', '46299')]).length, 0);
});
test('the API needs a login, and the menu, route, help and AI help list the page', async t => {
  const express = require('express'), app = express(); app.use('/p', api); const srv = app.listen(0); t.after(() => srv.close()); assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p`)).status, 401);
  for (const f of ['App.js', 'pages/menuall.js', 'pages/HelpDocumentationPages.jsx']) assert(fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8').includes('/internal-marks-entry-dates-2'), f);
  assert(JSON.stringify(require('../services/aiHelpPages.json')).includes('/internal-marks-entry-dates-2')); assert(fs.readFileSync(path.resolve(__dirname, '../services/aiHelpKnowledge.js'), 'utf8').includes('internal_marks_dates_2'));
});
