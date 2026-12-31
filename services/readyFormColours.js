// Colours of a predesigned lead form page. null = the original look. Same rules as readyFormColours.js in the frontend.
const ORIGINAL = { heading: '#1e1b4b', headingend: '#7c3aed', headingtext: '#ffffff', page: '#f4f6fb', card: '#ffffff', text: '#0f172a', button: '#4f46e5', buttontext: '#ffffff' };
const NAMES = { heading: 'Banner, left side', headingend: 'Banner, right side', headingtext: 'Banner text', page: 'Page background', card: 'Box background', text: 'Text', button: 'Buttons and icons', buttontext: 'Button text' };
// [text, background, the least contrast]
const PAIRS = [['headingtext', 'heading', 3], ['headingtext', 'headingend', 3], ['text', 'card', 4.5], ['buttontext', 'button', 3], ['button', 'card', 3]];
const KEYS = Object.keys(ORIGINAL), contrast = (a, b) => require('./applicationPdfColours').contrast(a, b);
function clean(v) {
  if (v === null || v === undefined || v === '') return { colours: null, errors: null }; const out = {}, errors = {};
  for (const k of KEYS) { const c = typeof v[k] === 'string' ? v[k].trim().toLowerCase() : '', m = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(c); if (!m) errors[k] = c ? 'Enter a colour code such as #4338ca' : 'Choose a colour'; else out[k] = `#${m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]}`; }
  for (const [k, back, least] of PAIRS) if (!errors[k] && out[k] && out[back] && contrast(out[k], out[back]) < least) errors[k] = `Hard to see on: ${NAMES[back].toLowerCase()}`;
  if (Object.keys(errors).length) return { colours: null, errors }; return { colours: KEYS.every(k => out[k] === ORIGINAL[k]) ? null : out, errors: null };
}
const problem = errors => { const k = Object.keys(errors)[0]; return `${NAMES[k]}: ${errors[k]}`; };
module.exports = { ORIGINAL, NAMES, KEYS, PAIRS, clean, problem };
