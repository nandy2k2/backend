const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const api = require('../controllers/practicalBatchAssignment');
const m = { programs: [{ year: '2026-27', program: 'BSc Physics', programcode: 'BSCPHY' }, { year: '2025-26', program: 'BSc Maths', programcode: 'BSCM' }, { year: '2026-27', program: 'BA', programcode: 'X' }, { year: '2026-27', program: 'BCom', programcode: 'X' }], semesters: ['1', '2'] };
test('year, program and semester are taken from their masters', () => {
  assert.deepEqual(api.clean({ academicyear: '2026-27', programcode: 'bscphy', semester: 1 }, m), { value: { academicyear: '2026-27', program: 'BSc Physics', programcode: 'BSCPHY', semester: '1' }, errors: {} });
  assert.deepEqual(Object.keys(api.clean({}, m).errors).sort(), ['academicyear', 'program', 'semester']);
  assert.match(api.clean({ academicyear: '2026-27', programcode: 'BSCM', semester: '1' }, m).errors.program, /not in Program master/); assert.match(api.clean({ academicyear: '2026-27', programcode: 'X', semester: '9' }, m).errors.program, /More than one/); assert(api.clean({ academicyear: '2026-27', program: 'BA', programcode: 'X', semester: '9' }, m).errors.semester);
  assert.equal(api.batchError('B1'), ''); assert(api.batchError('')); assert(api.batchError('a|b')); assert(api.batchError('x'.repeat(31)));
});
test('the API needs a login, and the menu, route, help and AI help list the page', async t => {
  const express = require('express'), app = express(); app.use('/p', api); const srv = app.listen(0); t.after(() => srv.close()); assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p`)).status, 401);
  for (const f of ['App.js', 'pages/menuall.js', 'pages/HelpDocumentationPages.jsx']) assert(fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8').includes('/practical-batch-assignment'), f);
  assert(JSON.stringify(require('../services/aiHelpPages.json')).includes('/practical-batch-assignment')); assert(fs.readFileSync(path.resolve(__dirname, '../services/aiHelpKnowledge.js'), 'utf8').includes('practical_batch_assignment'));
});
