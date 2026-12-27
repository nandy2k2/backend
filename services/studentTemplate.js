// Student upload template. Every master column is a dropdown, the program code fills in from the program,
// and the Section dropdown follows the program and semester of its own row.
const ExcelJS = require('exceljs');
const word = v => (['string', 'number'].includes(typeof v) ? String(v).slice(0, 200) : ''), ROWS = 501;
async function build({ headers, samples = [], guide = [], masters: m, quotas = [] }) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Upload'), at = h => headers.indexOf(h) + 1, letter = h => sheet.getColumn(at(h)).letter;
  sheet.columns = headers.map(h => ({ header: h, key: h, width: h === 'Program' ? 40 : Math.max(14, Math.min(36, h.length + 6)) })); sheet.getRow(1).font = { bold: true }; sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const listed = (name, head, rows) => { const s = book.addWorksheet(name); s.addRow(head); s.getRow(1).font = { bold: true }; rows.forEach(r => s.addRow(r)); s.columns.forEach(c => { c.width = 34; }); return rows.length; };
  const count = { Programs: listed('Programs', ['Program', 'Program Code'], m.programs.map(p => [p.label, p.programcode])), Institutions: listed('Institutions', ['Institution'], m.institutions.map(x => [x])), Years: listed('Years', ['Academic year'], m.academicyears.map(x => [x])), Regulations: listed('Regulations', ['Regulation'], m.regulations.map(x => [x])), Semesters: listed('Semesters', ['Semester'], m.semesters.map(x => [x])), Categories: listed('Categories', ['Category'], m.categories.map(x => [x])), Quotas: listed('Quotas', ['Quota'], quotas.map(q => [q])) };
  // Kept in program and semester order, because the Section dropdown reads one unbroken block of this sheet.
  const n = listed('Sections', ['Key', 'Program Code', 'Semester', 'Section'], m.sections.map(s => [`${s.programcode}|${s.semester}`, s.programcode, s.semester, s.section])); book.getWorksheet('Sections').getColumn(1).hidden = true;
  const help = book.addWorksheet('How to fill'); help.addRow(['Column', 'How to fill']); help.getRow(1).font = { bold: true }; guide.forEach(g => help.addRow([word(g?.Column), word(g?.['How to fill'])])); help.getColumn(1).width = 38; help.getColumn(2).width = 80;
  const rows = samples.map((s, i) => {
    const one = m.sections[i % (m.sections.length || 1)], p = (one && m.programs.find(x => x.programcode.toLowerCase() === one.programcode.toLowerCase())) || m.programs[0], year = m.academicyears[0] || '';
    return { ...Object.fromEntries(headers.map(h => [h, word(s?.[h])])), Institution: m.institutions[0] || '', Program: p?.label || '', 'Program Code': p?.programcode || '', 'Admission Year': year, 'Academic Year': year, Regulation: m.regulations[0] || '', Semester: one?.semester || m.semesters[0] || '', Section: one?.section || '', Category: m.categories[i % (m.categories.length || 1)] || '', Quota: quotas[i % (quotas.length || 1)] || '' };
  });
  rows.forEach(r => sheet.addRow(r));
  const drop = (h, formula) => { const c = at(h); if (c) for (let r = 2; r <= ROWS; r++) sheet.getCell(r, c).dataValidation = { type: 'list', allowBlank: true, formulae: [typeof formula === 'function' ? formula(r) : formula], showErrorMessage: true, errorStyle: 'stop', errorTitle: h, error: `Choose the ${h.toLowerCase()} from the list` }; };
  for (const [h, s] of [['Institution', 'Institutions'], ['Program', 'Programs'], ['Admission Year', 'Years'], ['Academic Year', 'Years'], ['Regulation', 'Regulations'], ['Semester', 'Semesters'], ['Category', 'Categories'], ['Quota', 'Quotas']]) if (count[s]) drop(h, `${s}!$A$2:$A$${count[s] + 1}`);
  drop('Gender', '"Male,Female,Other"');
  // Text cells, so that Excel does not turn a year, a semester or a phone number into something else.
  headers.forEach((h, i) => { if (h !== 'Program Code') for (let r = 2; r <= ROWS; r++) sheet.getCell(r, i + 1).numFmt = '@'; });
  if (count.Programs && at('Program') && at('Program Code')) for (let r = 2; r <= ROWS; r++) { const cell = sheet.getCell(r, at('Program Code')), P = `$${letter('Program')}${r}`; cell.value = { formula: `IF(${P}="","",IFERROR(VLOOKUP(${P},Programs!$A$2:$B$${count.Programs + 1},2,FALSE),""))`, result: rows[r - 2]?.['Program Code'] || '' }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }; }
  if (n && at('Section')) { const K = `Sections!$A$2:$A$${n + 1}`; drop('Section', r => { const id = `$${letter('Program Code')}${r}&"|"&$${letter('Semester')}${r}`; return `OFFSET(Sections!$D$1,MATCH(${id},${K},0),0,COUNTIF(${K},${id}),1)`; }); }
  return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
}
// Onboarding > Student upload: the format 1 columns, with Gender and Quota as dropdowns.
async function format1({ headers, samples = [], quotas = [] }) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Upload'), at = h => headers.indexOf(h) + 1;
  sheet.columns = headers.map(h => ({ header: h, key: h, width: Math.max(14, Math.min(36, h.length + 4)) })); sheet.getRow(1).font = { bold: true }; sheet.views = [{ state: 'frozen', ySplit: 1 }];
  samples.forEach((s, i) => sheet.addRow({ ...Object.fromEntries(headers.map(h => [h, word(s?.[h])])), Quota: quotas[i % (quotas.length || 1)] || '' }));
  const drop = (h, formula) => { if (at(h)) for (let r = 2; r <= ROWS; r++) sheet.getCell(r, at(h)).dataValidation = { type: 'list', allowBlank: true, formulae: [formula], showErrorMessage: true, errorStyle: 'stop', errorTitle: h, error: `Choose the ${h.toLowerCase()} from the list` }; };
  drop('Gender', '"Male,Female,Other"');
  if (quotas.length) { const list = book.addWorksheet('Quotas'); list.addRow(['Quota']); list.getRow(1).font = { bold: true }; list.getColumn(1).width = 34; quotas.forEach(q => list.addRow([q])); drop('Quota', `Quotas!$A$2:$A$${quotas.length + 1}`); }
  headers.forEach((h, i) => { for (let r = 2; r <= ROWS; r++) sheet.getCell(r, i + 1).numFmt = '@'; });
  return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
}
module.exports = { build, format1 };
