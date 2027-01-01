// PDFs attached to applicant emails: the application form and the fee receipt (same columns, headings and terms as Fees receipt settings).
const PDFDocument = require('pdfkit');
const COLUMNS = require('./feeReceiptColumns.json');
const text = v => String(v ?? '').trim();
// The built-in PDF fonts have Latin letters only: the rupee sign becomes Rs. and other scripts cannot be printed.
const safe = v => text(v).replace(/₹\s?/g, 'Rs. ').replace(/Rs\. \)/g, 'Rs.)').replace(/[\u2028\u2029\t]/g, ' ').replace(/[^\n\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026]+/g, '?');
const money = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dated = v => { const d = new Date(v); return v && Number.isFinite(+d) ? new Date(+d + 330 * 60000).toISOString().slice(0, 10).split('-').reverse().join('/') : ''; };
const nice = v => (/^\d{4}-\d{2}-\d{2}T/.test(text(v)) ? dated(v) : v), INK = '#0f172a', SOFT = '#64748b', L = 42, W = 511;
// Colours of the application form and of the fee receipt. An institution can choose its own (applicationPdfColours.js).
const COLOURS = { institution: INK, accent: '#4338ca', section: '#4338ca', sectiontext: '#ffffff', table: SOFT, tabletext: '#ffffff', label: SOFT, value: INK };
const RECEIPT = { institution: INK, accent: '#0f766e', table: '#0f766e', tabletext: '#ffffff', total: INK, label: SOFT, value: INK };
// Logo, header and footer of the receipt (Form and receipt design). Sizes are the largest width and height of the logo.
const LAYOUT = { logo: 'institution', logolink: '', position: 'left', size: 'medium', showname: true, header: '', footer: '' }, SIZES = { small: [60, 36], medium: [90, 52], large: [150, 86] };
const deps = {
  // PNG or JPG logo of the institution. Without one, or when it cannot be read quickly, the PDF has the name only.
  async logo(url) {
    if (/^data:image\/(png|jpe?g);base64,/i.test(url)) return Buffer.from(url.split(',')[1], 'base64');
    if (!/^https:\/\//i.test(url)) return null;
    const r = await require('axios').get(url, { responseType: 'arraybuffer', timeout: 5000, maxContentLength: 2e6, maxRedirects: 2 }); return Buffer.from(r.data);
  }
};
const picture = b => (b && (b.subarray(0, 4).toString('hex') === '89504e47' || b.subarray(0, 3).toString('hex') === 'ffd8ff') ? b : null);
function make(draw, title, soft = SOFT, footer = '') {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 42, bottom: 48, left: L, right: L }, bufferPages: true, info: { Title: safe(title) } }), parts = [];
    doc.on('data', b => parts.push(b)).on('end', () => resolve(Buffer.concat(parts))).on('error', reject);
    try {
      // The footer is on every page, so the space for it is kept free.
      const foot = safe(footer), fh = foot ? doc.font('Helvetica').fontSize(8.5).heightOfString(foot, { width: W, align: 'center' }) + 12 : 0; doc.limit = 780 - fh; if (fh) { doc.options.margins = { ...doc.page.margins, bottom: 62 + fh }; doc.page.margins.bottom = 62 + fh; }
      draw(doc); const n = doc.bufferedPageRange().count;
      for (let i = 0; i < n; i++) { doc.switchToPage(i); const m = doc.page.margins.bottom; doc.page.margins.bottom = 0; if (foot) { const y = 802 - fh; doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.5).stroke('#cbd5e1'); doc.font('Helvetica').fontSize(8.5).fillColor(soft).text(foot, L, y + 6, { width: W, align: 'center' }); } doc.font('Helvetica').fontSize(8).fillColor(soft).text(`Page ${i + 1} of ${n}`, L, 808, { width: W, align: 'right', lineBreak: false }); doc.page.margins.bottom = m; }
      doc.end();
    } catch (e) { reject(e); }
  });
}
const room = (doc, h) => { if (doc.y + h > (doc.limit || 780)) { doc.addPage(); return true; } return false; };
function head(doc, inst, logo, color, ink = INK, soft = SOFT) {
  let x = L; if (logo) try { doc.image(logo, L, 40, { fit: [90, 52] }); x = L + 104; } catch { /* unreadable image */ }
  doc.font('Helvetica-Bold').fontSize(16).fillColor(ink).text(safe(inst?.institutionname) || 'Admissions', x, 44, { width: L + W - x });
  if (text(inst?.address)) doc.font('Helvetica').fontSize(9).fillColor(soft).text(safe(inst.address), x, doc.y + 2, { width: L + W - x });
  const y = Math.max(doc.y, logo ? 94 : 0) + 8; doc.moveTo(L, y).lineTo(L + W, y).lineWidth(2.5).stroke(color); doc.x = L; doc.y = y + 12;
}
// The head of the receipt: the logo on the left or right with the name beside it, or in the middle with the name under it.
function receiptHead(doc, inst, logo, k, lay) {
  const [w, h] = SIZES[lay.size] || SIZES.medium, mid = lay.position === 'center', right = lay.position === 'right'; let bottom = 0;
  if (logo) try { const im = doc.openImage(logo); doc.image(logo, mid ? L + (W - w) / 2 : right ? L + W - w : L, 40, { fit: [w, h], align: mid ? 'center' : right ? 'right' : 'left', valign: 'top' }); bottom = 40 + im.height * Math.min(w / im.width, h / im.height); } catch { bottom = 0; }
  const beside = bottom && !mid ? w + 14 : 0, x = L + (right ? 0 : beside), o = { width: W - beside, align: mid ? 'center' : 'left' }; doc.y = mid && bottom ? bottom + 8 : 44; doc.x = x;
  // Without a logo the name is always printed, so a receipt never goes out without a sender.
  if (lay.showname || !bottom) { doc.font('Helvetica-Bold').fontSize(16).fillColor(k.institution).text(safe(inst?.institutionname) || 'Admissions', x, doc.y, o); if (text(inst?.address)) doc.font('Helvetica').fontSize(9).fillColor(k.label).text(safe(inst.address), x, doc.y + 2, o); }
  if (text(lay.header)) doc.font('Helvetica').fontSize(9).fillColor(k.value).text(safe(lay.header), x, doc.y + 3, o);
  const y = Math.max(doc.y, bottom) + 8; doc.moveTo(L, y).lineTo(L + W, y).lineWidth(2.5).stroke(k.accent); doc.x = L; doc.y = y + 12;
}
const logoOf = async inst => picture(await Promise.resolve(deps.logo(text(inst?.logolink))).catch(() => null));
// Label and value, two on a line; a long value takes the whole line.
function facts(doc, list, soft = SOFT, ink = INK) {
  const col = (W - 18) / 2; let i = 0;
  while (i < list.length) {
    const wide = f => text(f[1]).length > 46, row = wide(list[i]) || !list[i + 1] || wide(list[i + 1]) ? [list[i]] : [list[i], list[i + 1]], w = row.length === 1 && wide(row[0]) ? W : col;
    const h = Math.max(...row.map(f => doc.font('Helvetica-Bold').fontSize(9.5).heightOfString(safe(nice(f[1])) || '-', { width: w }))) + 17; room(doc, Math.min(h, 700)); const y = doc.y;
    row.forEach((f, k) => { const x = L + k * (col + 18); doc.font('Helvetica').fontSize(8).fillColor(soft).text(safe(f[0]), x, y, { width: w }); doc.font('Helvetica-Bold').fontSize(9.5).fillColor(ink).text(safe(nice(f[1])) || '-', x, y + 10, { width: w }); });
    if (h < 700) doc.y = y + h; i += row.length;
  }
}
const bar = (doc, title, color, ink = '#ffffff') => { room(doc, 60); doc.moveDown(0.5); const y = doc.y; doc.roundedRect(L, y, W, 19, 4).fill(color); doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(safe(title), L + 9, y + 5, { width: W - 18, lineBreak: false }); doc.x = L; doc.y = y + 27; };
function grid(doc, cols, rows, color, { foot, headink = '#ffffff', textink = INK } = {}) {
  const total = cols.reduce((a, c) => a + c.w, 0), ws = cols.map(c => c.w / total * W), pad = 5;
  const line = (cells, { bold, fill, ink = textink } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); const h = Math.max(...cells.map((c, i) => doc.heightOfString(safe(c) || ' ', { width: ws[i] - pad * 2 }))) + pad * 2; const fresh = room(doc, h); if (fresh && !fill) { line(cols.map(c => c.label), { bold: true, fill: color, ink: headink }); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); }
    const y = doc.y; let x = L; if (fill) doc.rect(L, y, W, h).fill(fill); cells.forEach((c, i) => { doc.fillColor(ink).text(safe(c), x + pad, y + pad, { width: ws[i] - pad * 2, align: cols[i].num ? 'right' : 'left' }); x += ws[i]; }); doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(0.5).stroke('#cbd5e1'); doc.x = L; doc.y = y + h;
  };
  line(cols.map(c => c.label), { bold: true, fill: color, ink: headink }); rows.forEach(r => line(r)); if (foot) line(foot, { bold: true, fill: '#f1f5f9' });
}
async function form(view, inst, colours) {
  const logo = await logoOf(inst), c = { ...COLOURS, ...colours }, look = { headink: c.tabletext, textink: c.value }, title = s => [s, c.section, c.sectiontext];
  return make(doc => {
    head(doc, inst, logo, c.accent, c.institution, c.label); doc.font('Helvetica-Bold').fontSize(14).fillColor(c.accent).text(safe(view.form || 'Application form'), { width: W }); doc.font('Helvetica').fontSize(10).fillColor(c.value).text(safe(`Application number: ${view.number}`), { width: W }); doc.moveDown(0.4);
    for (const g of view.groups) if (g.facts.length) { bar(doc, ...title(g.title)); facts(doc, g.facts, c.label, c.value); }
    for (const [name, list] of [['Class 10 subject marks', view.tenth], ['Class 12 subject marks', view.twelfth]]) if (list?.length) { bar(doc, ...title(name)); grid(doc, [{ label: 'Subject', w: 3 }, { label: 'Marks', w: 1, num: true }], list.map(s => [s.subject, s.marks]), c.table, look); }
    if (view.documents?.length) { bar(doc, ...title('Documents uploaded')); grid(doc, [{ label: 'Document', w: 2 }, { label: 'File', w: 3 }], view.documents.map(d => [d.name, d.filename]), c.table, look); }
  }, `Application form ${view.number}`, c.label);
}
const TYPES = new Map(COLUMNS.counter.map(c => [c[0], c[2]])), ORIGINAL = [['sl', '#'], ['feeitem', 'Fee item'], ['amount', 'Amount (₹)'], ['previousbalance', 'Balance before (₹)'], ['paidamount', 'Paid (₹)'], ['newbalance', 'Balance now (₹)']];
async function receipt({ receipt: r, institution, note, settings }, colours, layout) {
  const lay = { ...LAYOUT, ...layout }, logo = lay.logo === 'none' ? null : await logoOf(lay.logo === 'link' ? { logolink: lay.logolink } : institution), k = { ...RECEIPT, ...colours }, saved = settings?.counter, list = (saved?.length ? saved.filter(c => c.show && TYPES.has(c.key)) : ORIGINAL.map(([key, label]) => ({ key, label }))).map(c => ({ ...c, type: TYPES.get(c.key) }));
  const cell = (c, x, i) => (c.type === 'index' ? String(i + 1) : c.type === 'money' ? money(x[c.key]) : c.type === 'date' ? dated(x[c.key]) : text(x[c.key]));
  return make(doc => {
    receiptHead(doc, institution, logo, k, lay); doc.font('Helvetica-Bold').fontSize(14).fillColor(k.accent).text(safe(r.heading || 'Fee receipt').toUpperCase(), { width: W }); doc.moveDown(0.4);
    facts(doc, [['Receipt number', r.receiptno], ['Date', dated(r.paiddate)], ['Applicant', r.student], ['Application number', r.applicationno], ['Program', [r.program, r.programcode && r.programcode !== r.program && `(${r.programcode})`].filter(Boolean).join(' ')], ['Academic year', r.academicyear], ...(settings?.admissionyear ? [[settings.admissionyear, r.admissionyear]] : [])], k.label, k.value); doc.moveDown(0.5);
    if (list.length) grid(doc, list.map(c => ({ label: c.label, num: c.type === 'money' || c.type === 'number', w: c.type === 'index' ? 0.5 : c.key === 'feeitem' ? 2 : 1.3 })), (r.items || []).map((x, i) => list.map(c => cell(c, x, i))), k.table, { headink: k.tabletext, textink: k.value });
    room(doc, 90); doc.moveDown(0.8); doc.font('Helvetica-Bold').fontSize(12).fillColor(k.total).text(safe(`Total paid: ₹${money(r.totalpaid)}`), L, doc.y, { width: W, align: 'right' }); doc.moveDown(0.6);
    facts(doc, [['Payment mode', r.paymode], ['Reference number', r.referenceNumber]].filter(f => text(f[1])), k.label, k.value);
    if (text(note)) { doc.moveDown(0.5); doc.font('Helvetica').fontSize(9).fillColor(k.label).text(safe(note), L, doc.y, { width: W }); }
    if (text(settings?.terms?.text)) { doc.moveDown(0.8); if (settings.terms.title) doc.font('Helvetica-Bold').fontSize(9).fillColor(k.value).text(safe(settings.terms.title), L, doc.y, { width: W }); doc.font('Helvetica').fontSize(8.5).fillColor(k.label).text(safe(settings.terms.text), L, doc.y + 2, { width: W }); }
    doc.moveDown(1.5); room(doc, 20); doc.font('Helvetica').fontSize(8.5).fillColor(k.label).text('Computer generated receipt', L, doc.y, { width: W });
  }, `Receipt ${r.receiptno}`, k.label, lay.footer);
}
module.exports = { make, receiptHead, facts, bar, grid, room, money, dated, COLOURS, RECEIPT, LAYOUT, SIZES, logoOf, form, receipt, safe, deps };
