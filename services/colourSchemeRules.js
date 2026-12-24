// Checks a colour scheme before it is saved. colourSections.json is the same file as ep3-main/src/utils/colourSections.json.
const SECTIONS = require('./colourSections.json');
const BASE = ['appBarStart', 'appBarEnd', 'appBarText', 'drawerBg', 'drawerText', 'drawerActive', 'pageBgStart', 'pageBgEnd', 'cardBg', 'primary', 'secondary', 'accent', 'border', 'text', 'mutedText', 'buttonText'];
const SWITCHES = SECTIONS.map(s => s.on), EXTRA = SECTIONS.flatMap(s => s.fields.map(f => f[0]));
const text = v => (typeof v === 'string' ? v.trim() : ''), HEX = /^#[0-9a-f]{6}$/i;
const light = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// saved: the scheme in the database. Only the fields that are sent change. Returns { data, errors }.
function checkScheme(body = {}, saved = {}) {
  const data = {}, errors = {};
  if (body.name !== undefined) { data.name = text(body.name); if (!data.name) errors.name = 'Enter a name for the colour scheme'; else if (data.name.length > 60) errors.name = 'Use at most 60 letters'; }
  for (const k of SWITCHES) if (body[k] !== undefined) { if (typeof body[k] === 'boolean') data[k] = body[k]; else errors[k] = 'Choose on or off'; }
  for (const k of [...BASE, ...EXTRA]) if (body[k] !== undefined) { const v = text(body[k]).toLowerCase(); if (HEX.test(v)) data[k] = v; else errors[k] = 'Write the colour like #1d4ed8'; }
  const all = { ...Object.fromEntries(SECTIONS.flatMap(s => s.fields.map(f => [f[0], f[2]]))), ...saved, ...data };
  for (const s of SECTIONS) if (all[s.on]) for (const [front, back] of s.pairs) {
    const a = all[front], b = back[0] === '#' ? back : all[back];
    if (!errors[front] && HEX.test(a) && HEX.test(b) && contrast(a, b) < 3) errors[front] = `${s.title}: hard to read on ${back[0] === '#' ? 'white paper' : s.fields.find(f => f[0] === back)[1].toLowerCase()}. Choose a darker or lighter colour`;
  }
  return { data, errors };
}
module.exports = { SECTIONS, BASE, SWITCHES, EXTRA, contrast, checkScheme };
