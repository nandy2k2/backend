// Colours of the PDFs attached to applicant emails, the filled application form and the fee receipt, set on
// CRM 2 Admin Dashboard 2 > Form setup > Application forms > Form and receipt design. One set of each for the institution.
const Colours = require('../Models/applicationpdfcoloursds');
const { COLOURS: ORIGINAL, RECEIPT, LAYOUT, SIZES, logoOf } = require('./applicationMailPdf');
const NAMES = { institution: 'Institution name', accent: 'Form title and top line', section: 'Section heading', sectiontext: 'Text on section heading', table: 'Table heading', tabletext: 'Text on table heading', label: 'Labels', value: 'Answers' };
const RECEIPT_NAMES = { institution: 'Institution name', accent: 'Receipt heading and top line', table: 'Table heading', tabletext: 'Text on table heading', total: 'Total paid', label: 'Labels and notes', value: 'Details' };
// Text colour and what is behind it. Below 3:1 the text cannot be read well on screen or on paper.
const PAIRS = [['institution', null], ['accent', null], ['sectiontext', 'section'], ['tabletext', 'table'], ['total', null], ['label', null], ['value', null]], LEAST = 3;
const text = v => (typeof v === 'string' ? v.trim() : ''), fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// kind: 'form' or 'receipt'.
function clean(v, kind = 'form') {
  const receipt = kind === 'receipt', names = receipt ? RECEIPT_NAMES : NAMES, out = {}, errors = {};
  for (const k of Object.keys(receipt ? RECEIPT : ORIGINAL)) {
    const c = text(v?.[k]).toLowerCase(), m = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(c);
    if (!m) errors[k] = c ? 'Enter a colour code such as #4338ca' : 'Choose a colour'; else out[k] = `#${m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]}`;
  }
  for (const [k, back] of PAIRS) if (out[k] && (!back || out[back]) && contrast(out[k], back ? out[back] : '#ffffff') < LEAST) errors[k] = back ? `Hard to read on the ${names[back].toLowerCase()} colour` : 'Too light to read on white paper';
  const first = Object.keys(errors)[0]; if (first) throw fail(`${receipt ? 'Fees receipt: ' : ''}${names[first]}: ${errors[first]}`, receipt ? { receipt: errors } : errors);
  return out;
}
// Logo, header and footer of the receipt. The PDF fonts have Latin letters only, so other scripts are refused here.
const layoutOf = row => ({ ...LAYOUT, ...Object.fromEntries(Object.entries(row?.receiptlayout || {}).filter(([k]) => Object.hasOwn(LAYOUT, k))) });
const publicLink = v => { try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.port && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost|lan)$/i.test(u.hostname); } catch { return false; } };
const BLOCKS = [['header', 'Header', 300], ['footer', 'Footer', 400]];
async function cleanLayout(v, old) {
  const one = (k, list) => (list.includes(v?.[k]) ? v[k] : null), errors = {}, out = { logo: one('logo', ['institution', 'link', 'none']), logolink: text(v?.logolink), position: one('position', ['left', 'center', 'right']), size: one('size', Object.keys(SIZES)), showname: v?.showname !== false };
  if (!out.logo) errors.logo = 'Choose the logo'; if (!out.position) errors.position = 'Choose the position of the logo'; if (!out.size) errors.size = 'Choose the size of the logo';
  if (out.logo === 'link') { if (!out.logolink) errors.logolink = 'Enter the logo link'; else if (out.logolink.length > 1000 || !publicLink(out.logolink)) errors.logolink = 'Enter a full link that starts with https://'; } else if (!publicLink(out.logolink)) out.logolink = '';
  for (const [k, label, most] of BLOCKS) { const s = text(v?.[k]).replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' '); out[k] = s; if (s.length > most) errors[k] = `${label}: use at most ${most} letters`; else if (s.split('\n').length > 4) errors[k] = `${label}: use at most 4 lines`; else if (/[^\n\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026₹]/.test(s)) errors[k] = `${label}: only English letters can be printed on the PDF`; }
  // A new link is opened once, so a page or a private file is found now and not in the applicant's email.
  if (out.logo === 'link' && !errors.logolink && out.logolink !== old?.logolink && !await logoOf({ logolink: out.logolink })) errors.logolink = 'This link does not open a PNG or JPG picture (at most 2 MB). Check that anyone can open it.';
  const first = Object.values(errors)[0]; if (first) throw fail(`Fees receipt: ${first}`, { layout: errors });
  return out;
}
const saved = (row, kind = 'form') => { const [base, own] = kind === 'receipt' ? [RECEIPT, row?.receipt] : [ORIGINAL, row?.colours]; return { ...base, ...Object.fromEntries(Object.entries(own || {}).filter(([k]) => Object.hasOwn(base, k))) }; };
// For the email: a problem here never stops the PDF, it then has the original colours.
const of = async (colid, kind) => { try { return saved(await Colours.findOne({ colid }).lean(), kind); } catch (e) { console.error('PDF colours', colid, e.message); return saved(null, kind); } };
// Everything the receipt attachment needs. A problem here never stops the PDF.
const receiptLook = async colid => { try { const row = await Colours.findOne({ colid }).lean(); return [saved(row, 'receipt'), layoutOf(row)]; } catch (e) { console.error('PDF colours', colid, e.message); return [RECEIPT, LAYOUT]; } };
async function read(colid) {
  const [row, inst] = await Promise.all([Colours.findOne({ colid }).lean(), require('../Models/institutions').findOne({ colid }).select('institutionname address logolink').lean()]);
  return { colours: saved(row), original: ORIGINAL, receipt: { colours: saved(row, 'receipt'), original: RECEIPT, layout: layoutOf(row) }, saved: !!row, institution: { name: text(inst?.institutionname), address: text(inst?.address), logo: text(inst?.logolink) }, updatedAt: row?.updatedAt || null, updatedby: row?.updatedbyname || row?.updatedby || '' };
}
async function save(actor, body) {
  // Any of the three parts; all are checked before anything is saved.
  const set = {}; if ((body?.receipt === undefined && body?.layout === undefined) || body?.colours !== undefined) set.colours = clean(body?.colours); if (body?.receipt !== undefined) set.receipt = clean(body.receipt, 'receipt');
  if (body?.layout !== undefined) set.receiptlayout = await cleanLayout(body.layout, layoutOf(await Colours.findOne({ colid: actor.colid }).lean()));
  await Colours.updateOne({ colid: actor.colid }, { $set: { ...set, updatedby: actor.email, updatedbyname: actor.name || '' } }, { upsert: true, runValidators: true });
  return read(actor.colid);
}
// A made-up filled form in the colours on the screen, made exactly like the attachment.
const EXAMPLE = {
  form: 'UG admission form', number: 'APP-1024',
  groups: [{ title: 'Application', facts: [['Application number', 'APP-1024'], ['Academic year', '2027-28'], ['Program applied', 'Bachelor of Commerce'], ['Program code', 'BCOM']] }, { title: 'Personal details', facts: [['Name', 'Asha Rao'], ['Email', 'asha@example.com'], ['Phone', '9876543210'], ['Gender', 'Female'], ['Address', '14 Lake View Road, near City Library, Pune, Maharashtra 411001']] }],
  twelfth: [{ subject: 'Accountancy', marks: 91 }, { subject: 'Economics', marks: 88 }, { subject: 'English', marks: 84 }], documents: [{ name: 'Photo', filename: 'photo.jpg' }, { name: 'Class 12 marksheet', filename: 'marksheet.pdf' }]
};
// A made-up payment. The columns, heading, note and terms are the real ones from Fees receipt settings.
const PAYMENT = { _id: '65f0c0c0c0c0c0c0c0c0c0c0', applicationnumber: 'APP-1024', name: 'Asha Rao', academicyear: '2027-28', programapplied: 'Bachelor of Commerce', programcode: 'BCOM', paymentstatus: 'SUCCESS', applicationfeeamount: 500, paidamount: 500, paymentrefno: 'PAY-4471' };
async function preview(colid, body) {
  if (body?.kind === 'receipt') {
    const colours = clean(body.colours, 'receipt'), lay = body.layout === undefined ? undefined : await cleanLayout(body.layout), r = await require('./applicantFeePay').receipt({ kind: 'Application', load: async () => ({ ...PAYMENT, colid, paiddate: new Date() }) });
    return { filename: 'Sample-fees-receipt.pdf', data: (await require('./applicationMailPdf').receipt(r, colours, lay)).toString('base64') };
  }
  const colours = clean(body?.colours), inst = await require('../Models/institutions').findOne({ colid }).select('institutionname address logolink').lean();
  const file = await require('./applicationMailPdf').form(EXAMPLE, inst, colours); return { filename: 'Sample-application-form.pdf', data: file.toString('base64') };
}
module.exports = { NAMES, RECEIPT_NAMES, PAIRS, LEAST, contrast, clean, cleanLayout, of, receiptLook, read, save, preview };
