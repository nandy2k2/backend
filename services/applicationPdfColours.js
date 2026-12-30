// Colours of the filled application form PDF attached to applicant emails, set on
// CRM 2 Admin Dashboard 2 > Form setup > Application forms > Form PDF colours. One set for the institution.
const Colours = require('../Models/applicationpdfcoloursds');
const { COLOURS: ORIGINAL } = require('./applicationMailPdf');
const NAMES = { institution: 'Institution name', accent: 'Form title and top line', section: 'Section heading', sectiontext: 'Text on section heading', table: 'Table heading', tabletext: 'Text on table heading', label: 'Labels', value: 'Answers' };
// Text colour and what is behind it. Below 3:1 the text cannot be read well on screen or on paper.
const PAIRS = [['institution', null], ['accent', null], ['sectiontext', 'section'], ['tabletext', 'table'], ['label', null], ['value', null]], LEAST = 3;
const text = v => (typeof v === 'string' ? v.trim() : ''), fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function clean(v) {
  const out = {}, errors = {};
  for (const k of Object.keys(ORIGINAL)) {
    const c = text(v?.[k]).toLowerCase(), m = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(c);
    if (!m) errors[k] = c ? 'Enter a colour code such as #4338ca' : 'Choose a colour'; else out[k] = `#${m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]}`;
  }
  for (const [k, back] of PAIRS) if (out[k] && (!back || out[back]) && contrast(out[k], back ? out[back] : '#ffffff') < LEAST) errors[k] = back ? `Hard to read on the ${NAMES[back].toLowerCase()} colour` : 'Too light to read on white paper';
  const first = Object.keys(errors)[0]; if (first) throw fail(`${NAMES[first]}: ${errors[first]}`, errors);
  return out;
}
const saved = row => ({ ...ORIGINAL, ...Object.fromEntries(Object.entries(row?.colours || {}).filter(([k]) => Object.hasOwn(ORIGINAL, k))) });
// For the email: a problem here never stops the PDF, it then has the original colours.
const of = async colid => { try { return saved(await Colours.findOne({ colid }).lean()); } catch (e) { console.error('Form PDF colours', colid, e.message); return { ...ORIGINAL }; } };
async function read(colid) {
  const [row, inst] = await Promise.all([Colours.findOne({ colid }).lean(), require('../Models/institutions').findOne({ colid }).select('institutionname address').lean()]);
  return { colours: saved(row), original: ORIGINAL, saved: !!row, institution: { name: text(inst?.institutionname), address: text(inst?.address) }, updatedAt: row?.updatedAt || null, updatedby: row?.updatedbyname || row?.updatedby || '' };
}
async function save(actor, body) {
  const colours = clean(body?.colours);
  await Colours.updateOne({ colid: actor.colid }, { $set: { colours, updatedby: actor.email, updatedbyname: actor.name || '' } }, { upsert: true, runValidators: true });
  return read(actor.colid);
}
// A made-up filled form in the colours on the screen, made exactly like the attachment.
const EXAMPLE = {
  form: 'UG admission form', number: 'APP-1024',
  groups: [{ title: 'Application', facts: [['Application number', 'APP-1024'], ['Academic year', '2027-28'], ['Program applied', 'Bachelor of Commerce'], ['Program code', 'BCOM']] }, { title: 'Personal details', facts: [['Name', 'Asha Rao'], ['Email', 'asha@example.com'], ['Phone', '9876543210'], ['Gender', 'Female'], ['Address', '14 Lake View Road, near City Library, Pune, Maharashtra 411001']] }],
  twelfth: [{ subject: 'Accountancy', marks: 91 }, { subject: 'Economics', marks: 88 }, { subject: 'English', marks: 84 }], documents: [{ name: 'Photo', filename: 'photo.jpg' }, { name: 'Class 12 marksheet', filename: 'marksheet.pdf' }]
};
async function preview(colid, body) {
  const colours = clean(body?.colours), inst = await require('../Models/institutions').findOne({ colid }).select('institutionname address logolink').lean();
  const file = await require('./applicationMailPdf').form(EXAMPLE, inst, colours); return { filename: 'Sample-application-form.pdf', data: file.toString('base64') };
}
module.exports = { NAMES, PAIRS, LEAST, contrast, clean, of, read, save, preview };
