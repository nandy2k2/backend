const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { fields, parseWorkbook, dateValue } = require('../services/studentUploadFormat1');

async function workbook(data, photo = true) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Enrollment');
  sheet.addRow(Object.values(fields));
  for (const row of data) sheet.addRow(row);
  if (photo) {
    const id = book.addImage({ buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'), extension: 'png' });
    sheet.addImage(id, { tl: { col: 9, row: 1 }, ext: { width: 40, height: 40 } });
  }
  return book.xlsx.writeBuffer();
}
const row = ['Student One', '00123', 'GQ', 'FEMALE', 'OPEN', new Date('2008-03-10T00:00:00Z'), 'Permanent', 'Present', '09008168822', '', '001234567890', '001234567891'];
test('maps enrollment headers, IDs, date, address and anchored photo to the same student', async () => {
  const result = await parseWorkbook(await workbook([row, ['Student Two', '00124']]));
  assert.equal(result.rows.length, 2);
  assert.deepEqual([result.rows[0].regno, result.rows[0].abcid, result.rows[0].aadhar, result.rows[0].contact], ['00123', '001234567890', '001234567891', '09008168822']);
  assert.equal(result.rows[0].dob, '2008-03-10'); assert.equal(result.rows[0].gender, 'Female');
  assert.equal(result.rows[0].permanentaddress, 'Permanent'); assert.equal(result.rows[0].presentaddress, 'Present');
  assert.ok(result.rows[0].embeddedPhoto.base64); assert.equal(result.rows[1].embeddedPhoto, undefined);
});
test('skips formatted empty rows and reports bad rows without aborting good students', async () => {
  const result = await parseWorkbook(await workbook([row, [], ['Student Two', '00124', '', '', '', '31/02/2008'], ['Duplicate', '00123']], false));
  assert.equal(result.rows.length, 3); assert.equal(result.rows[0].error, '');
  assert.match(result.rows[1].error, /Birth date/); assert.match(result.rows[2].error, /Duplicate/);
});
test('birth dates follow day/month/year, including leap years', () => {
  assert.equal(dateValue('10/03/2008'), '2008-03-10'); assert.equal(dateValue('29/02/2008'), '2008-02-29');
  assert.throws(() => dateValue('29/02/2007')); assert.throws(() => dateValue('2008-15-10'));
});
test('rejects unmatched workbook rather than silently importing wrong columns', async () => {
  const book = new ExcelJS.Workbook(); book.addWorksheet('Other').addRow(['Wrong header']);
  await assert.rejects(parseWorkbook(await book.xlsx.writeBuffer()), /No student rows/);
});
