const ExcelJS = require('exceljs');
const path = require('path');
const templatePath = path.join(__dirname, '../templates/roll-list-reference.xlsx');
const clean = value => String(value || '').trim();
function batchOf(row) {
  const match = clean(row.regno).match(/^[^-]+-\d{3}16(\d{2})/);
  return row.batch || (match ? `20${match[1]}` : 'Not specified');
}
function selectedSubject(row, code, type) {
  if (/^all$/i.test(clean(row.subjectcode))) return 1;
  const tokens = clean(row.subjectcode).split(/[,;\n]+/);
  return tokens.some(token => {
    const match = token.trim().match(/^(.+?)(?:\s*\((P|PR|TH|T|IAP|IAT)\))?$/i);
    if (!match || clean(match[1]).toUpperCase() !== clean(code).toUpperCase()) return false;
    return !match[2] || ({ P: 'Pr', PR: 'Pr', TH: 'Th', T: 'Th', IAP: 'IAP', IAT: 'IAT' })[match[2].toUpperCase()] === type;
  }) ? 1 : '';
}
async function referenceSubjects() {
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(templatePath);
  const sheet = book.worksheets[0];
  return Array.from({ length: 12 }, (_, i) => ({ coursecode: String(sheet.getCell(7, i + 5).value || ''), course: String(sheet.getCell(8, i + 5).value || ''), type: String(sheet.getCell(9, i + 5).value || '') }));
}
const buildWorkbook = list => rollListBook([list]);
// One sheet for each list. logo: false leaves out the logo of the template.
async function rollListBook(lists) {
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(templatePath);
  const old = book.worksheets[0]; const images = old.getImages(); book.removeWorksheet(old.id);
  for (const list of lists) fillSheet(book, list, list.logo === false ? [] : images);
  return book;
}
function fillSheet(book, { rows, subjects, exam, institution, institute, centre, name = 'Roll List' }, images) {
  const sheet = book.addWorksheet(name);
  const last = 4 + subjects.length;
  sheet.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:9', margins: { left: .2, right: .2, top: .25, bottom: .25, header: .1, footer: .1 } };
  sheet.views = [{ state: 'frozen', xSplit: 4, ySplit: 9, showGridLines: false }];
  [5, 19, 28, 25, ...subjects.map(() => 12)].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  const merged = (r, start, end, text) => { if (end > start) sheet.mergeCells(r, start, r, end); sheet.getCell(r, start).value = text; };
  merged(1, 3, last, institution?.institutionname || 'Institution');
  merged(2, 3, last, 'Roll List');
  merged(3, 3, last, `Exam Name : ${exam.examname || exam.exam || exam.examcode}`);
  const middle = Math.max(3, Math.floor(last / 2));
  merged(4, last > 8 ? 3 : 1, middle, `Institute : ${institute || institution?.institutionname || ''}`);
  merged(4, middle + 1, last, `Exam Centre : ${centre || institute || institution?.institutionname || ''}`);
  merged(5, 1, last, `Course : ${rows[0].course}     Semester/Year : ${rows[0].semesteryear}     Branch : ${rows[0].branch}     Status : ${rows[0].status}`);
  ['S. No', 'Enrollment No', 'Name of Examinee', 'S/D/W/O'].forEach((label, i) => { sheet.mergeCells(7, i + 1, 9, i + 1); sheet.getCell(7, i + 1).value = label; });
  subjects.forEach((subject, i) => { sheet.getCell(7, i + 5).value = subject.coursecode; sheet.getCell(8, i + 5).value = subject.course; sheet.getCell(9, i + 5).value = subject.type; });
  // Adjacent components of the same course share the code and title, as in the supplied template.
  for (let i = 0; i < subjects.length;) {
    let j = i + 1; while (j < subjects.length && subjects[j].coursecode === subjects[i].coursecode) j++;
    if (j - i > 1) { sheet.mergeCells(7, i + 5, 7, j + 4); sheet.mergeCells(8, i + 5, 8, j + 4); }
    i = j;
  }
  const groups = new Map();
  rows.forEach(row => { const key = batchOf(row); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row); });
  const dataRows = [];
  for (const [batch, students] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const r = sheet.rowCount + 1; merged(r, 1, last, `Batch-${batch}`); sheet.getRow(r).font = { name: 'Arial', size: 10, bold: true }; sheet.getRow(r).height = 18;
    students.sort((a, b) => clean(a.regno).localeCompare(clean(b.regno))).forEach((row, index) => {
      const added = sheet.addRow([index + 1, row.regno, row.student, row.fathername, ...subjects.map(subject => selectedSubject(row, subject.coursecode, subject.type))]); added.height = 26; dataRows.push(added.number);
    });
  }
  const totalTypes = ['Th', 'Pr', 'IAP', ...(subjects.some(subject => subject.type === 'IAT') ? ['IAT'] : [])];
  for (const type of totalTypes) {
    const r = sheet.rowCount + 1; merged(r, 1, 4, `Total - ${type === 'Th' ? 'Theory (Th)' : type === 'Pr' ? 'Practical (Pr)' : type}`);
    subjects.forEach((subject, i) => { const cell = sheet.getCell(r, i + 5); cell.value = subject.type === type ? dataRows.reduce((n, row) => n + Number(sheet.getCell(row, i + 5).value || 0), 0) : '-'; }); sheet.getRow(r).height = 22;
  }
  sheet.eachRow((row, r) => { row.eachCell({ includeEmpty: true }, cell => { cell.font = { name: 'Arial', size: r === 1 ? 16 : 10, bold: r < 10 || r > sheet.rowCount - totalTypes.length }; cell.alignment = { vertical: 'middle', horizontal: r > 9 && [2, 3, 4].includes(cell.col) ? 'left' : 'center', wrapText: true }; if (r >= 7) cell.border = Object.fromEntries(['top', 'bottom', 'left', 'right'].map(side => [side, { style: 'thin', color: { argb: 'FF555555' } }])); }); });
  [28, 20, 22, 22, 22, 8, 30, 68, 18].forEach((height, i) => { sheet.getRow(i + 1).height = height; });
  if (images.length) sheet.addImage(images[0].imageId, { tl: { col: 0, row: 0 }, ext: { width: 80, height: 80 } });
  sheet.pageSetup.printArea = `A1:${sheet.getColumn(last).letter}${sheet.rowCount}`;
}
module.exports = { buildWorkbook, rollListBook, referenceSubjects, selectedSubject, batchOf };
