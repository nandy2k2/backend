const ExcelJS = require('exceljs');

const fields = {
  name: 'Name of the Student as per Qualifying Marksheet',
  regno: 'Regno', feecategory: 'Fees Category', gender: 'Gender',
  category: 'Category [Open / SEBC/ SC/ ST/ PH/EX.Ser.', dob: 'Birth Date [DD/MM/YYYY]',
  permanentaddress: 'Permanent Address', presentaddress: 'Present Address',
  contact: 'Contact Number', photo: 'Photo 3x3 cm Size Colour', abcid: 'ABC ID', aadhar: 'Aadhar Crad', quota: 'Quota'
};
const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases = Object.fromEntries(Object.entries(fields).flatMap(([field, label]) => [[key(label), field], [key(field), field]]));
Object.assign(aliases, { aadhaar: 'aadhar', aadharcard: 'aadhar', aadhaarcard: 'aadhar', dateofbirth: 'dob', phone: 'contact' });
function cellText(cell) {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (value instanceof Date) return value;
    if (value.richText) return value.richText.map(item => item.text).join('').trim();
    if (value.result !== undefined) return text(value.result);
    if (value.text !== undefined) return text(value.text);
    return '';
  }
  return text(value);
}
function dateValue(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('Invalid birth date');
    return value.toISOString().slice(0, 10);
  }
  const raw = text(value);
  const match = raw.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  const iso = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : raw;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error('Birth date must be DD/MM/YYYY');
  return iso;
}
async function parseWorkbook(buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const rows = [];
  const warnings = [];
  for (const sheet of book.worksheets) {
    if (sheet.name === 'Quotas') continue; // list behind the Quota dropdown of the template
    let headerRow, columns;
    for (let index = 1; index <= Math.min(sheet.rowCount, 30); index += 1) {
      const found = {};
      sheet.getRow(index).eachCell((cell, col) => { const field = aliases[key(cellText(cell))]; if (field) found[field] = col; });
      if (found.name && found.regno) { headerRow = index; columns = found; break; }
    }
    if (!columns) { warnings.push(`${sheet.name}: no matching Name/Regno header found`); continue; }
    const photos = new Map();
    for (const image of sheet.getImages()) {
      const anchor = image.range?.tl;
      const row = Math.floor(anchor?.nativeRow ?? anchor?.row ?? -1) + 1;
      const col = Math.floor(anchor?.nativeCol ?? anchor?.col ?? -1) + 1;
      if (row <= headerRow || col !== columns.photo) continue;
      const media = book.getImage(image.imageId);
      if (!media?.buffer || !['jpeg', 'jpg', 'png'].includes(String(media.extension).toLowerCase())) {
        warnings.push(`${sheet.name} row ${row}: unsupported embedded photo`); continue;
      }
      if (photos.has(row)) throw new Error(`${sheet.name} row ${row}: multiple photos in the photo cell; correct the workbook first`);
      photos.set(row, { extension: media.extension, base64: Buffer.from(media.buffer).toString('base64') });
    }
    for (let index = headerRow + 1; index <= sheet.rowCount; index += 1) {
      const source = sheet.getRow(index), row = {};
      Object.entries(columns).forEach(([field, col]) => { row[field] = cellText(source.getCell(col)); });
      if (!row.name && !row.regno) continue;
      let error = '';
      try { row.dob = dateValue(row.dob); } catch (err) { error = err.message; row.dob = ''; }
      row.gender = /^female$/i.test(row.gender) ? 'Female' : /^male$/i.test(row.gender) ? 'Male' : text(row.gender);
      if (!row.name || !row.regno) error = 'Name and Regno are required';
      rows.push({ ...row, photo: text(row.photo), embeddedPhoto: photos.get(index), id: `${sheet.id}-${index}`, sheet: sheet.name, rowNumber: index, error });
    }
  }
  if (!rows.length) throw new Error('No student rows found. Use the supplied enrollment format with Name and Regno columns.');
  if (rows.length > 10000) throw new Error('Upload at most 10,000 student rows per workbook');
  const seen = new Set();
  rows.forEach(row => { if (seen.has(row.regno)) row.error = 'Duplicate Regno within this workbook'; seen.add(row.regno); });
  return { rows, warnings };
}
module.exports = { fields, parseWorkbook, dateValue, text };
