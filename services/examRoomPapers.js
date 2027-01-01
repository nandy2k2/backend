// Roll list and supervisor sheets of one exam room, in the formats of Generate roll list, Supervisor sheet 2, 2a, 2b and Supervisor report 3.
const ExcelJS = require('exceljs');
const { text, key, natural } = require('./staffGuard'), { supervisorPaymentState } = require('../utils/supervisorPaymentFilter'), { rollListBook, selectedSubject, batchOf } = require('./rollListWorkbook');
const FORMATS = { rolllist: 'Roll list', s2: 'Supervisor sheet 2', s2a: 'Supervisor exam sheet 2a', s2b: 'Supervisor sheet 2b', s3: 'Supervisor report 3' };
const IDS = { seatno: 'Seat No.', regno: 'Enrollment no', shortbarcode: 'Shortcode', _id: 'MongoDB code' };
const groupBy = (rows, f) => { const m = new Map(); for (const r of rows) { const k = f(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.values()]; };
const isPractical = r => /practical|\blab/i.test([r.coursetype, r.papertype, r.type].map(text).join(' '));
const idValue = (r, identifier) => (identifier === 'seatno' ? text(r.examseatno) || text(r.seatno) : text(r[identifier]));
// Some rolls keep their own record id in examseatno until a number is given: that is not a seat number.
const seatNumber = (e, old) => { const s = text(e.seatno), x = text(e.examseatno); return s && !old.test(s) ? s : x && x !== String(e._id) && !old.test(x) ? x : ''; };
const paid = (rows, payment) => (payment === 'All' ? rows : rows.filter(r => r.payment === payment));

// One supervisor sheet is for one course in one room at one time.
const courseGroups = rows => groupBy(rows, r => [r.sitting, r.roomid, r.examcode, r.programcode, r.coursecode].map(key).join('|'));
// One roll list is for one program and semester in one room at one time, with a column for each course.
function rollLists(rows, institution) {
  return groupBy(rows, r => [r.sitting, r.roomid, r.examcode, r.programcode, r.semkey].map(key).join('|')).map(l => {
    const f = l[0], subjects = [...new Map(l.map(r => [key(r.coursecode), { coursecode: r.coursecode, course: r.course, type: r.practical ? 'Pr' : 'Th' }])).values()].sort((a, b) => natural(a.coursecode, b.coursecode));
    const people = groupBy(l, r => key(r.regno)).map(x => ({ regno: x[0].regno, student: x[0].student, fathername: x[0].fathername, batch: x[0].batch, course: f.program || f.programcode, branch: f.programcode, semesteryear: f.semester, status: f.status, subjectcode: x.length === subjects.length ? 'ALL' : x.map(r => r.coursecode).join(',') })).map(p => ({ ...p, batch: batchOf(p), marks: subjects.map(s => selectedSubject(p, s.coursecode, s.type)) })).sort((a, b) => natural(a.regno, b.regno));
    return { rows: people, subjects, exam: { examname: f.exam, examcode: f.examcode }, institution, institute: institution.institutionname, centre: [f.campus, f.building, `Room ${f.room}`].filter(Boolean).join(', '), room: f.room, building: f.building, date: f.date, slot: f.slot, sheet: `${f.sitting}|${f.roomid}` };
  });
}

/* ---------- Excel ---------- */
const sheetName = (used, wanted) => { const base = wanted.replace(/[[\]:*?/\\']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 27) || 'Sheet'; let n = base, i = 2; while (used.has(n.toLowerCase())) n = `${base} ${i++}`; used.add(n.toLowerCase()); return n; };
const thin = Object.fromEntries(['top', 'bottom', 'left', 'right'].map(s => [s, { style: 'thin' }])), shown = d => d.split('-').reverse().join('/');
function tools(sheet, last) {
  const put = (r, a, b, value, { bold = false, size = 9, align = 'center', box = false, height, fill } = {}) => { if (b > a) sheet.mergeCells(r, a, r, b); const c = sheet.getCell(r, a); c.value = value; for (let i = a; i <= b; i++) { const x = sheet.getCell(r, i); x.font = { name: 'Arial', size, bold, ...(fill ? { color: { argb: 'FFFFFFFF' } } : {}) }; x.alignment = { horizontal: align, vertical: 'middle', wrapText: true }; if (box) x.border = thin; if (fill) x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF000000' } }; } if (height) sheet.getRow(r).height = height; };
  return { put, line: (r, value, o) => put(r, 1, last, value, o) };
}
// Supervisor sheet 2, 2a and 2b: all students in one list that runs on to the next page when a page is full, then the signatures,
// then the absent and emergency sticker form on its own page.
const LINES = { only: 35, first: 38, middle: 44, last: 40, min: 30 };
// How many students are on each page.
function pageSizes(n) { if (n <= LINES.only) return [n]; const out = [Math.min(n - 1, LINES.first)]; let left = n - out[0]; while (left > LINES.last) { const k = Math.min(left - 1, LINES.middle); out.push(k); left -= k; } return [...out, left]; }
function formSheet(sheet, d, rows, identifier) {
  const { put, line } = tools(sheet, 9), f = rows[0]; [5, 15, 15, 11, 11, 11, 11, 11, 15].forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
  line(1, d.institution.institutionname, { bold: true, size: 14, height: 22 }); line(2, '(An Autonomous Institution)', { height: 13 }); line(3, d.institution.address, { height: 24 }); line(4, 'FORM - 01', { bold: true, align: 'right', height: 14 });
  [[`Exam: ${f.exam}`, `Block No.: ${f.blockno}`, `Date: ${shown(f.date)}`], [f.examcode, `Room: ${f.room}`, `Time: ${f.slot}`], [`Course Code: ${f.coursecode}`, `Section: ${[...new Set(rows.map(r => text(r.section)).filter(Boolean))].join(', ')}`, `Program: ${f.programcode}`], [f.course, f.building, '']].forEach((l, i) => { put(5 + i, 1, 4, l[0], { bold: true, align: 'left', height: 15 }); put(5 + i, 5, 7, l[1], { bold: true, align: 'left' }); put(5 + i, 8, 9, l[2], { bold: true, align: 'left' }); });
  const heading = at => {
    for (const [c, l] of [[1, 'SN.'], [2, IDS[identifier]], [3, 'Answer book Sr. Number'], [9, "Examinee's Signature"]]) { sheet.mergeCells(at, c, at + 1, c); for (const r of [at, at + 1]) put(r, c, c, l, { bold: true, box: true }); }
    put(at, 4, 8, 'Supplementary Details', { bold: true, box: true, height: 15 }); ['(I)', '(II)', '(III)', '(IV)', '(V)'].forEach((x, i) => put(at + 1, 4 + i, 4 + i, x, { bold: true, box: true, height: 15 }));
  };
  const sizes = pageSizes(rows.length); let at = 9, done = 0;
  sizes.forEach((n, p) => {
    if (p) { sheet.getRow(at - 1).addPageBreak(); line(at, `${f.coursecode} | Room: ${f.room} | Block No.: ${f.blockno} | ${shown(f.date)} ${f.slot} (continued)`, { bold: true, align: 'left', height: 17 }); at++; }
    heading(at); at += 2;
    const count = sizes.length === 1 ? Math.max(LINES.min, n) : n;
    for (let i = 0; i < count; i++) { const row = i < n ? rows[done + i] : null; [row ? done + i + 1 : '', row ? idValue(row, identifier) : '', '', '', '', '', '', '', ''].forEach((v, c) => put(at + i, c + 1, c + 1, v, { box: true, height: 17.5 })); }
    at += count; done += n;
  });
  const down = at - 41; // the closing part and the back page keep their usual layout, moved down below the last student
  line(down + 41, 'I hereby declare that I have verified above mentioned details and also declare that students have returned these answer books and supplementary as mentioned above.', { align: 'left', height: 26 });
  [[1, 2, 'Total answer books used'], [3, 5, 'Total supplementaries used'], [6, 7, 'Sign. of the Jr. Invigilator'], [8, 9, 'Sign of Sr. Invigilator']].forEach(([a, b, l]) => { put(down + 42, a, b, l, { bold: true, box: true, height: 24 }); put(down + 43, a, b, '', { box: true, height: 24 }); });
  sheet.getRow(down + 43).addPageBreak();
  line(down + 44, 'Instructions: Verify the seat no. of student with barcode. Take signature of the student. Verify subject code. Kindly submit this form to the senior supervisor. Use Red pen for ABSENT student. In case of misprinted barcode, note that information and paste at appropriate place.', { align: 'left', box: true, height: 42 });
  const four = [[1, 2], [3, 4], [5, 7], [8, 9]]; line(down + 45, 'Absent Students Seat Numbers', { bold: true, fill: true, height: 17 }); for (let i = 0; i < 8; i++) put(down + 46 + Math.floor(i / 4), ...four[i % 4], `${i + 1}`, { box: true, align: 'left', bold: true, height: 26 });
  line(down + 48, 'Absent Students Barcode Stickers', { bold: true, fill: true, height: 17 }); for (let i = 0; i < 8; i++) put(down + 49 + Math.floor(i / 2), ...(i % 2 ? [5, 9] : [1, 4]), `${i + 1}. Paste Absent Students Barcode Sticker Here`, { box: true, bold: true, height: 56 });
  put(down + 53, 1, 4, 'Students caught in unfair means practice', { bold: true, fill: true, height: 26 }); [5, 6, 7].forEach((c, i) => put(down + 53, c, c, `${i + 1}`, { box: true, align: 'left' })); put(down + 53, 8, 9, '4', { box: true, align: 'left' });
  line(down + 54, 'Students present: ______  +  Students absent: ______  =  Total: ______     Caught in unfair means: ______', { bold: true, box: true, height: 28 });
  line(down + 55, 'Details of Emergency Barcode', { bold: true, fill: true, height: 17 }); const em = [[1, 1], [2, 4], [5, 7], [8, 9]]; ['No.', 'Students Seat Number', 'Emergency Sticker Number', 'Signature of Student'].forEach((x, i) => put(down + 56, ...em[i], x, { bold: true, box: true })); for (let r = 57; r < 60; r++) em.forEach(([a, b]) => put(down + r, a, b, '', { box: true, height: 20 }));
  line(down + 60, 'Kindly return unused emergency barcodes to zonal centres', { bold: true, height: 16 });
  [['Used Emergency Barcode Stickers: ______', 'Jr. Supervisor Name and Address: ____________________'], ['+ Not used Emergency Barcode Stickers: ______', '________________________________________'], ['= Total of Emergency Barcode Stickers: ______', 'Phone: ____________________'], ['Signature of Principal / COE: ____________', '']].forEach(([a, b], i) => { put(down + 61 + i, 1, 4, a, { bold: true, align: 'left', height: 22 }); put(down + 61 + i, 5, 9, b, { bold: true, align: 'left' }); });
  sheet.pageSetup = { paperSize: 9, orientation: 'portrait', scale: 90, horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.3, bottom: 0.3, header: 0.1, footer: 0.1 } };
}
// Supervisor report 3: one list; Excel repeats the column headings on every printed page.
function reportSheet(sheet, d, rows, identifier, page) {
  const { put, line } = tools(sheet, 10), f = rows[0], v = r => idValue(r, identifier); [15, 19, 14, 9, 9, 9, 10, 14, 11, 13].forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
  line(1, d.institution.institutionname, { bold: true, size: 13, height: 21 }); line(2, d.institution.address, { height: 22 }); line(3, 'Jr. Supervisor Report', { bold: true, size: 11, height: 16 });
  put(4, 1, 3, `DATE OF EXAM : ${shown(f.date)}`, { align: 'left', height: 16 }); put(4, 4, 7, `SESSION : ${f.exam}`, { align: 'left' }); put(4, 8, 10, `TIME : ${f.slot}`, { align: 'left' });
  put(5, 1, 3, `SEAT NOS : ${v(f)}${rows.length > 1 && v(rows[rows.length - 1]) ? ` - ${v(rows[rows.length - 1])}` : ''}`, { align: 'left', height: 24 }); put(5, 4, 5, `Sr. No : ${page + 1}`, { align: 'left' }); put(5, 6, 8, `Room No : ${f.room}`, { align: 'left' }); put(5, 9, 10, `Block No : ${f.blockno}`, { align: 'left' });
  for (const [c, l] of [[1, identifier === 'seatno' ? 'Candidate Seat No' : IDS[identifier]], [2, 'ANS No : As per the Barcode Sticker'], [3, 'Subject Code'], [8, 'Total Number of Answer Sheets'], [9, 'Total Number of Pages'], [10, 'Candidate Signature']]) { sheet.mergeCells(6, c, 7, c); for (const r of [6, 7]) put(r, c, c, l, { bold: true, box: true }); }
  put(6, 4, 7, 'Supplementary Detail', { bold: true, box: true, height: 22 }); ['First', 'Second', 'Third', 'Total'].forEach((x, i) => put(7, 4 + i, 4 + i, x, { bold: true, box: true, height: 16 })); ['1', '2', '3', '4', '5', '6', '(4+5+6)', '(2+7) =8', '9', '10'].forEach((x, i) => put(8, i + 1, i + 1, x, { bold: true, box: true }));
  rows.forEach((r, i) => [v(r), r.shortbarcode, r.coursecode, '', '', '', '', '', '', ''].forEach((x, c) => put(9 + i, c + 1, c + 1, x, { box: true, height: 16 })));
  const e = 10 + rows.length; put(e, 1, 5, 'Total Used Main Answer sheet (Column - 2): ______', { bold: true, align: 'left', height: 24 }); put(e, 6, 10, 'Total Used Supplementary (Column - 7): __________', { bold: true, align: 'left' }); line(e + 1, 'Name of Invigilator: _________________________   Mob no: ____________   Sign: ___________   Date: __ / __ / ____', { bold: true, align: 'left', height: 26 });
  sheet.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:8', margins: { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25, header: 0.1, footer: 0.1 } };
}
const bySeat = (a, b) => natural(a.examseatno || a.regno, b.examseatno || b.regno);
async function workbook({ format, rows, institution, identifier = 'seatno', payment = 'All', lists = 'one' }) {
  const used = new Set(), use = format === 's2b' ? paid(rows, payment) : rows;
  if (format === 'rolllist') return rollListBook(rollLists(use, institution).map(l => ({ ...l, name: sheetName(used, `${l.room} ${l.rows[0].branch} ${l.rows[0].semesteryear}`), logo: /people'?s univ/i.test(institution.institutionname) })));
  const book = new ExcelJS.Workbook();
  // 'split': a new sheet for each section of the room (block and campus belong to the room here).
  for (const course of courseGroups(use)) { let page = 0; for (const l of lists === 'split' ? groupBy(course, r => key(r.section)) : [course]) { l.sort(bySeat); const sheet = book.addWorksheet(sheetName(used, `${l[0].room} ${l[0].coursecode}`)); if (format === 's3') reportSheet(sheet, { institution }, l, identifier, page++); else formSheet(sheet, { institution }, l, identifier); } }
  return book;
}
module.exports = { FORMATS, IDS, isPractical, seatNumber, idValue, paid, courseGroups, rollLists, workbook, supervisorPaymentState };
