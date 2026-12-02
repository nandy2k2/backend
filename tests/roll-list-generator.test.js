const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { referenceSubjects, buildWorkbook, selectedSubject, batchOf } = require('../services/rollListWorkbook');

test('maps batches and exact subject/component codes without substring matches', () => {
  assert.equal(batchOf({ regno: 'PU-001162311A7' }), '2023');
  assert.equal(batchOf({ regno: 'PU-016162311A7' }), '2023');
  assert.equal(batchOf({ regno: 'other', batch: '2025' }), '2025');
  assert.equal(selectedSubject({ subjectcode: 'CBEE-801 (P)' }, 'CBEE-801', 'Pr'), 1);
  assert.equal(selectedSubject({ subjectcode: 'CBEE-801 (P)' }, 'CBEE-801', 'Th'), '');
  assert.equal(selectedSubject({ subjectcode: 'CBEE-8011' }, 'CBEE-801', 'Th'), '');
  assert.equal(selectedSubject({ subjectcode: 'ALL' }, 'CBME-7102', 'Th'), 1);
  assert.equal(selectedSubject({ subjectcode: 'C1 (IAT)' }, 'C1', 'IAT'), 1);
  assert.equal(selectedSubject({ subjectcode: 'C1 (IAT)' }, 'C1', 'IAP'), '');
});
test('IAT component receives its own totals row', async () => {
  const book = await buildWorkbook({ rows: [{ regno: 'R1', student: 'Student', subjectcode: 'ALL', branch: 'ME', semesteryear: '7', status: 'Main' }], subjects: [{ course: 'Mechanics', coursecode: 'M1', type: 'IAT' }], exam: { examname: 'Final' }, institution: {} });
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell(sheet.rowCount, 1).value, 'Total - IAT');
  assert.equal(sheet.getCell(sheet.rowCount, 5).value, 1);
  assert.equal(sheet.getCell('E9').value, 'IAT');
});
test('reference keeps all twelve components and generated file preserves layout, logo and totals', async () => {
  const subjects = await referenceSubjects();
  assert.equal(subjects.length, 12);
  assert.equal(subjects[3].coursecode, subjects[4].coursecode);
  assert.deepEqual(subjects.slice(3, 5).map(row => row.type), ['Th', 'Pr']);
  const rows = [{ regno: 'PU-001162311A7', student: 'First', fathername: 'Parent', subjectcode: 'ALL', branch: 'ME', course: 'B.Tech.', semesteryear: 'VII / IV', status: 'Main' }, { regno: 'PU-354162411A7', student: 'Second', fathername: 'Parent', subjectcode: 'CBME-704 (P)', branch: 'ME', course: 'B.Tech.', semesteryear: 'VII / IV', status: 'Main' }];
  const book = await buildWorkbook({ rows, subjects, exam: { examname: 'Final Exam' }, institution: { institutionname: 'Test University' } });
  const restored = new ExcelJS.Workbook(); await restored.xlsx.load(await book.xlsx.writeBuffer());
  const sheet = restored.worksheets[0];
  assert.equal(sheet.getCell('C1').value, 'Test University');
  assert.equal(sheet.getCell('C3').value, 'Exam Name : Final Exam');
  assert.equal(sheet.getCell('A10').value, 'Batch-2023');
  assert.equal(sheet.getCell('A12').value, 'Batch-2024');
  assert.equal(sheet.getCell('I13').value, 1);
  assert.equal(sheet.getCell('I15').value, 2);
  assert.equal(sheet.getImages().length, 1);
  assert.equal(sheet.pageSetup.fitToWidth, 1);
  assert.equal(sheet.pageSetup.printTitlesRow, '1:9');
});
