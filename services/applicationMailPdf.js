// PDFs attached to applicant emails: the application form and the fee receipt (same columns, headings and terms as Fees receipt settings).
const PDFDocument = require('pdfkit');
const COLUMNS = require('./feeReceiptColumns.json');
const text = v => String(v ?? '').trim();
// The built-in PDF fonts have Latin letters only: the rupee sign becomes Rs. and other scripts cannot be printed.
const safe = v => text(v).replace(/₹\s?/g, 'Rs. ').replace(/Rs\. \)/g, 'Rs.)').replace(/[\u2028\u2029\t]/g, ' ').replace(/[^\n\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026]+/g, '?');
const money = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dated = v => { const d = new Date(v); return v && Number.isFinite(+d) ? new Date(+d + 330 * 60000).toISOString().slice(0, 10).split('-').reverse().join('/') : ''; };
const nice = v => (/^\d{4}-\d{2}-\d{2}T/.test(text(v)) ? dated(v) : v), INK = '#0f172a', SOFT = '#64748b', L = 42, W = 511;
const deps = {
  // PNG or JPG logo of the institution. Without one, or when it cannot be read quickly, the PDF has the name only.
  async logo(url) {
    if (/^data:image\/(png|jpe?g);base64,/i.test(url)) return Buffer.from(url.split(',')[1], 'base64');
    if (!/^https:\/\//i.test(url)) return null;
    const r = await require('axios').get(url, { responseType: 'arraybuffer', timeout: 5000, maxContentLength: 2e6, maxRedirects: 2 }); return Buffer.from(r.data);
  }
};
const picture = b => (b && (b.subarray(0, 4).toString('hex') === '89504e47' || b.subarray(0, 3).toString('hex') === 'ffd8ff') ? b : null);
function make(draw, title) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 42, bottom: 48, left: L, right: L }, bufferPages: true, info: { Title: safe(title) } }), parts = [];
    doc.on('data', b => parts.push(b)).on('end', () => resolve(Buffer.concat(parts))).on('error', reject);
    try {
      draw(doc); const n = doc.bufferedPageRange().count;
      for (let i = 0; i < n; i++) { doc.switchToPage(i); const m = doc.page.margins.bottom; doc.page.margins.bottom = 0; doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(`Page ${i + 1} of ${n}`, L, 808, { width: W, align: 'right', lineBreak: false }); doc.page.margins.bottom = m; }
      doc.end();
    } catch (e) { reject(e); }
  });
}
const room = (doc, h) => { if (doc.y + h > 780) { doc.addPage(); return true; } return false; };
function head(doc, inst, logo, color) {
  let x = L; if (logo) try { doc.image(logo, L, 40, { fit: [90, 52] }); x = L + 104; } catch { /* unreadable image */ }
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text(safe(inst?.institutionname) || 'Admissions', x, 44, { width: L + W - x });
  if (text(inst?.address)) doc.font('Helvetica').fontSize(9).fillColor(SOFT).text(safe(inst.address), x, doc.y + 2, { width: L + W - x });
  const y = Math.max(doc.y, logo ? 94 : 0) + 8; doc.moveTo(L, y).lineTo(L + W, y).lineWidth(2.5).stroke(color); doc.x = L; doc.y = y + 12;
}
const logoOf = async inst => picture(await Promise.resolve(deps.logo(text(inst?.logolink))).catch(() => null));
// Label and value, two on a line; a long value takes the whole line.
function facts(doc, list) {
  const col = (W - 18) / 2; let i = 0;
  while (i < list.length) {
    const wide = f => text(f[1]).length > 46, row = wide(list[i]) || !list[i + 1] || wide(list[i + 1]) ? [list[i]] : [list[i], list[i + 1]], w = row.length === 1 && wide(row[0]) ? W : col;
    const h = Math.max(...row.map(f => doc.font('Helvetica-Bold').fontSize(9.5).heightOfString(safe(nice(f[1])) || '-', { width: w }))) + 17; room(doc, Math.min(h, 700)); const y = doc.y;
    row.forEach((f, k) => { const x = L + k * (col + 18); doc.font('Helvetica').fontSize(8).fillColor(SOFT).text(safe(f[0]), x, y, { width: w }); doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(safe(nice(f[1])) || '-', x, y + 10, { width: w }); });
    if (h < 700) doc.y = y + h; i += row.length;
  }
}
const bar = (doc, title, color) => { room(doc, 60); doc.moveDown(0.5); const y = doc.y; doc.roundedRect(L, y, W, 19, 4).fill(color); doc.font('Helvetica-Bold').fontSize(10).fillColor('#ffffff').text(safe(title), L + 9, y + 5, { width: W - 18, lineBreak: false }); doc.x = L; doc.y = y + 27; };
function grid(doc, cols, rows, color, foot) {
  const total = cols.reduce((a, c) => a + c.w, 0), ws = cols.map(c => c.w / total * W), pad = 5;
  const line = (cells, { bold, fill, ink = INK } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); const h = Math.max(...cells.map((c, i) => doc.heightOfString(safe(c) || ' ', { width: ws[i] - pad * 2 }))) + pad * 2; const fresh = room(doc, h); if (fresh && !fill) { line(cols.map(c => c.label), { bold: true, fill: color, ink: '#ffffff' }); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); }
    const y = doc.y; let x = L; if (fill) doc.rect(L, y, W, h).fill(fill); cells.forEach((c, i) => { doc.fillColor(ink).text(safe(c), x + pad, y + pad, { width: ws[i] - pad * 2, align: cols[i].num ? 'right' : 'left' }); x += ws[i]; }); doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(0.5).stroke('#cbd5e1'); doc.x = L; doc.y = y + h;
  };
  line(cols.map(c => c.label), { bold: true, fill: color, ink: '#ffffff' }); rows.forEach(r => line(r)); if (foot) line(foot, { bold: true, fill: '#f1f5f9' });
}
async function form(view, inst) {
  const logo = await logoOf(inst), C = '#4338ca';
  return make(doc => {
    head(doc, inst, logo, C); doc.font('Helvetica-Bold').fontSize(14).fillColor(C).text(safe(view.form || 'Application form'), { width: W }); doc.font('Helvetica').fontSize(10).fillColor(INK).text(safe(`Application number: ${view.number}`), { width: W }); doc.moveDown(0.4);
    for (const g of view.groups) if (g.facts.length) { bar(doc, g.title, C); facts(doc, g.facts); }
    for (const [title, list] of [['Class 10 subject marks', view.tenth], ['Class 12 subject marks', view.twelfth]]) if (list?.length) { bar(doc, title, C); grid(doc, [{ label: 'Subject', w: 3 }, { label: 'Marks', w: 1, num: true }], list.map(s => [s.subject, s.marks]), '#64748b'); }
    if (view.documents?.length) { bar(doc, 'Documents uploaded', C); grid(doc, [{ label: 'Document', w: 2 }, { label: 'File', w: 3 }], view.documents.map(d => [d.name, d.filename]), '#64748b'); }
  }, `Application form ${view.number}`);
}
const TYPES = new Map(COLUMNS.counter.map(c => [c[0], c[2]])), ORIGINAL = [['sl', '#'], ['feeitem', 'Fee item'], ['amount', 'Amount (₹)'], ['previousbalance', 'Balance before (₹)'], ['paidamount', 'Paid (₹)'], ['newbalance', 'Balance now (₹)']];
async function receipt({ receipt: r, institution, note, settings }) {
  const logo = await logoOf(institution), C = '#0f766e', saved = settings?.counter, list = (saved?.length ? saved.filter(c => c.show && TYPES.has(c.key)) : ORIGINAL.map(([key, label]) => ({ key, label }))).map(c => ({ ...c, type: TYPES.get(c.key) }));
  const cell = (c, x, i) => (c.type === 'index' ? String(i + 1) : c.type === 'money' ? money(x[c.key]) : c.type === 'date' ? dated(x[c.key]) : text(x[c.key]));
  return make(doc => {
    head(doc, institution, logo, C); doc.font('Helvetica-Bold').fontSize(14).fillColor(C).text(safe(r.heading || 'Fee receipt').toUpperCase(), { width: W }); doc.moveDown(0.4);
    facts(doc, [['Receipt number', r.receiptno], ['Date', dated(r.paiddate)], ['Applicant', r.student], ['Application number', r.applicationno], ['Program', [r.program, r.programcode && r.programcode !== r.program && `(${r.programcode})`].filter(Boolean).join(' ')], ['Academic year', r.academicyear], ...(settings?.admissionyear ? [[settings.admissionyear, r.admissionyear]] : [])]); doc.moveDown(0.5);
    if (list.length) grid(doc, list.map(c => ({ label: c.label, num: c.type === 'money' || c.type === 'number', w: c.type === 'index' ? 0.5 : c.key === 'feeitem' ? 2 : 1.3 })), (r.items || []).map((x, i) => list.map(c => cell(c, x, i))), C);
    room(doc, 90); doc.moveDown(0.8); doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(safe(`Total paid: ₹${money(r.totalpaid)}`), L, doc.y, { width: W, align: 'right' }); doc.moveDown(0.6);
    facts(doc, [['Payment mode', r.paymode], ['Reference number', r.referenceNumber]].filter(f => text(f[1])));
    if (text(note)) { doc.moveDown(0.5); doc.font('Helvetica').fontSize(9).fillColor(SOFT).text(safe(note), L, doc.y, { width: W }); }
    if (text(settings?.terms?.text)) { doc.moveDown(0.8); if (settings.terms.title) doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(safe(settings.terms.title), L, doc.y, { width: W }); doc.font('Helvetica').fontSize(8.5).fillColor(SOFT).text(safe(settings.terms.text), L, doc.y + 2, { width: W }); }
    doc.moveDown(1.5); room(doc, 20); doc.font('Helvetica').fontSize(8.5).fillColor(SOFT).text('Computer generated receipt', L, doc.y, { width: W });
  }, `Receipt ${r.receiptno}`);
}
module.exports = { form, receipt, safe, deps };
