// Colours of an email: chosen for each email of an application form and for each lead form email template.
// null = the original look. Only the frame made by crm2LeadFormMail.render is coloured; colours given to words, tables and
// buttons inside a designed message stay as designed.
const ORIGINAL = { heading: '#2563eb', headingend: '#7c3aed', headingtext: '#ffffff', page: '#f1f5f9', card: '#ffffff', text: '#0f172a', button: '#4f46e5', button2: '#0f766e', buttontext: '#ffffff' };
const NAMES = { heading: 'Heading, left side', headingend: 'Heading, right side', headingtext: 'Heading text', page: 'Around the email', card: 'Message background', text: 'Message text', button: 'Log in button', button2: 'Application form button', buttontext: 'Button text' };
const PAIRS = [['headingtext', 'heading'], ['headingtext', 'headingend'], ['text', 'card'], ['buttontext', 'button'], ['buttontext', 'button2']];
const KEYS = Object.keys(ORIGINAL), contrast = (a, b) => require('./applicationPdfColours').contrast(a, b);
// Returns { colours, errors }. colours is null when nothing was chosen or everything is the original.
function clean(v) {
  if (v === null || v === undefined || v === '') return { colours: null, errors: null };
  const out = {}, errors = {};
  for (const k of KEYS) {
    const c = typeof v[k] === 'string' ? v[k].trim().toLowerCase() : '', m = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(c);
    if (!m) errors[k] = c ? 'Enter a colour code such as #4338ca' : 'Choose a colour'; else out[k] = `#${m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]}`;
  }
  for (const [k, back] of PAIRS) if (!errors[k] && out[k] && out[back] && contrast(out[k], out[back]) < 3) errors[k] = `Hard to read on: ${NAMES[back].toLowerCase()}`;
  if (Object.keys(errors).length) return { colours: null, errors };
  return { colours: KEYS.every(k => out[k] === ORIGINAL[k]) ? null : out, errors: null };
}
const problem = errors => { const k = Object.keys(errors)[0]; return `${NAMES[k]}: ${errors[k]}`; };
// What the email needs. Saved colours that are damaged never stop an email: it then has the original look.
function look(v) {
  const c = clean(v).colours; if (!c) return { ...ORIGINAL, band: 'linear-gradient(120deg,#2563eb,#4f46e5 55%,#7c3aed)', solid: '#4f46e5', link: '#4f46e5' };
  return { ...c, band: `linear-gradient(120deg,${c.heading},${c.headingend})`, solid: c.heading, link: contrast(c.button, c.card) >= 3 ? c.button : c.text };
}
module.exports = { ORIGINAL, NAMES, PAIRS, KEYS, clean, problem, look };
