// Application number format, set on CRM 2 Admin Dashboard 2 > Form setup > Application forms > Application number.
// Every new application gets its number here, once, when it is first saved (hooks in Models/admissionapplicationdynamic.js),
// whether it comes from a form, a lead, an Excel upload or the inbound API. Saved applications keep their number.
const { Setting, Counter } = require('../Models/admissionnumberds');
const { parts, render } = require('./feeReceiptSettings');
const RESETS = ['ay', 'year', 'month', 'never'], TOKENS = ['NO', 'AY', 'AYS', 'YYYY', 'YY', 'MM', 'PROGRAM', 'FORM'], TEXT = /^[A-Za-z0-9/_.\-# ]*$/, MAX = 10 ** 8;
const text = v => (['string', 'number'].includes(typeof v) || v?._bsontype ? String(v).trim() : ''), safe = v => text(v).replace(/[^A-Za-z0-9/_.\-# ]/g, '').slice(0, 20);
const fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const Application = () => require('../Models/admissionapplicationdynamic');
// 2027-28, 2027-2028 and 2027/28 are the same academic year.
const year = v => { const m = /^(\d{4})(?:\s*[-/]\s*(?:\d{2}){1,2})?$/.exec(text(v)); return m ? `${m[1]}-${String((Number(m[1]) + 1) % 100).padStart(2, '0')}` : ''; };

function clean(v) {
  const out = { on: v?.on === true, format: text(v?.format).replace(/\s+/g, ' '), digits: Number(v?.digits), reset: text(v?.reset) }, errors = {}, f = out.format, t = [...f.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]), has = (...x) => x.some(k => t.includes(k)), odd = t.find(k => !TOKENS.includes(k));
  if (!Number.isInteger(out.digits) || out.digits < 1 || out.digits > 8) errors.digits = 'Choose 1 to 8 digits';
  if (!RESETS.includes(out.reset)) errors.reset = 'Choose when the number starts again';
  if (!f) errors.format = 'Enter the format'; else if (f.length > 60) errors.format = 'Use at most 60 letters'; else if (odd !== undefined) errors.format = `{${odd}} is not known`;
  else if (!TEXT.test(f.replace(/\{[^{}]*\}/g, ''))) errors.format = 'Use only letters, numbers, spaces and / - _ . #';
  else if (t.filter(k => k === 'NO').length !== 1) errors.format = 'Add the running number {NO} once';
  // 2027 followed by 00001 cannot be read back, and two different applications could show the same number.
  else if (/[}\d]\{NO\}|\{NO\}[{\d]/.test(f)) errors.format = 'Put a letter or a sign such as - or / beside the running number {NO}';
  // Without its period in the format, the same number would come again after a restart.
  else if (out.reset === 'ay' && !has('AY', 'AYS')) errors.format = 'Add the academic year, because the number starts again every academic year';
  else if (out.reset === 'year' && !has('YYYY', 'YY')) errors.format = 'Add the year, because the number starts again every year';
  else if (out.reset === 'month' && !(has('MM') && has('YYYY', 'YY'))) errors.format = 'Add the month and the year, because the number starts again every month';
  let next; if (v?.next !== undefined && v.next !== null && v.next !== '') { next = Number(v.next); if (!Number.isInteger(next) || next < 1 || next >= MAX) errors.next = 'Enter a whole number from 1'; }
  const list = Object.values(errors); if (list.length) throw fail(list[0], errors);
  return { ...out, next };
}
function values(row = {}, date = new Date()) { const p = parts(date), ay = year(row.academicyear) || p.FY; return { YYYY: p.YYYY, YY: p.YY, MM: p.MM, AY: ay, AYS: `${ay.slice(2, 4)}-${ay.slice(5)}`, PROGRAM: safe(row.programcode) || 'GEN', FORM: safe(row.formid) || 'default' }; }
const period = (reset, v) => (reset === 'ay' ? `AY${v.AY}` : reset === 'year' ? v.YYYY : reset === 'month' ? `${v.YYYY}-${v.MM}` : 'all');
const FIXED = { ay: ['AY', 'AYS'], year: ['YYYY', 'YY'], month: ['YYYY', 'YY', 'MM'], never: [] }, SHAPE = { AY: '\\d{4}-\\d{2}', AYS: '\\d{2}-\\d{2}', YYYY: '\\d{4}', YY: '\\d{2}', MM: '\\d{2}' };
// The highest running number already used with this format in the period of `v`.
async function highest(colid, s, v, typed = []) {
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), rx = new RegExp(`^${s.format.split(/(\{[^{}]*\})/).map(x => { const k = /^\{(.*)\}$/.exec(x)?.[1]; return k === undefined ? esc(x) : k === 'NO' ? '(\\d{1,8})' : FIXED[s.reset].includes(k) ? esc(v[k]) : SHAPE[k] || '.{1,20}?'; }).join('')}$`);
  let top = typed.reduce((t, no) => Math.max(t, Number(rx.exec(no)?.[1]) || 0), 0); for await (const r of Application().find({ colid, applicationnumber: rx }).select('applicationnumber').lean().cursor()) top = Math.max(top, Number(rx.exec(r.applicationnumber)?.[1]) || 0);
  return top;
}
// Takes `count` numbers at once and returns the last of them.
async function reserve(colid, key, count, atLeast = 0) {
  for (let i = 0; ; i++) {
    try {
      if (atLeast) await Counter.updateOne({ colid, key }, { $max: { n: atLeast } }, { upsert: true });
      return (await Counter.findOneAndUpdate({ colid, key }, { $inc: { n: count } }, { upsert: true, new: true }).lean()).n;
    } catch (e) { if (e.code !== 11000 || i > 4) throw e; } // two first applications of a period at the same moment
  }
}
// The long record ID stands in for a number, so it is replaced. A number typed in an Excel upload is kept.
const automatic = r => { const no = text(r.applicationnumber), id = text(r.applicationid); return !no || no === text(r._id) || (no === id && /^[0-9a-f]{16,}$/i.test(no)); };
// Gives numbers to new applications. A problem here never stops an application: it keeps the long ID.
async function assign(rows) {
  try {
    const groups = new Map(), settings = new Map();
    for (const r of rows.filter(automatic)) {
      const colid = Number(r.colid); if (!settings.has(colid)) settings.set(colid, await Setting.findOne({ colid }).lean());
      const s = settings.get(colid); if (!s?.on) continue;
      const v = values(r), key = period(s.reset, v), id = `${colid}|${key}`; if (!groups.has(id)) groups.set(id, { colid, s, v, key, list: [] }); groups.get(id).list.push([r, v]);
    }
    for (const { colid, s, v, key, list } of groups.values()) {
      // Numbers typed in the same upload are not in the database yet.
      const typed = rows.filter(r => Number(r.colid) === colid && !automatic(r)).map(r => text(r.applicationnumber)); let left = list, top = 0;
      for (let i = 0; left.length && i < 5; i++) {
        const last = await reserve(colid, key, left.length, top), tried = left.map(([r, x], n) => [r, x, render(s, last - left.length + 1 + n, x)]);
        const used = new Set((await Application().find({ colid, applicationnumber: { $in: tried.map(t => t[2]) } }).select('applicationnumber').lean()).map(a => a.applicationnumber).concat(typed));
        for (const [r, , no] of tried) if (!used.has(no)) r.applicationnumber = no;
        left = tried.filter(t => used.has(t[2])); if (left.length) top = await highest(colid, s, v, typed);
      }
    }
  } catch (e) { console.error('Application number', rows[0]?.colid, e.message); }
}

async function yearsOf(colid) {
  const [programs, forms] = await Promise.all([require('../Models/mprograms').distinct('year', { colid }), require('../Models/admissiondynamicform').find({ colid }).select('academicyears defaultacademicyear').lean()]);
  const years = [...new Set([...programs, ...forms.flatMap(f => f.academicyears || [])].map(year).filter(Boolean))].sort().reverse(); if (!years.length) years.push('2027-28');
  const usual = forms.map(f => year(f.defaultacademicyear)).filter(y => years.includes(y)).sort().pop(); return { years, year: usual || years[0] };
}
async function read(colid) {
  const [row, y] = await Promise.all([Setting.findOne({ colid }).lean(), yearsOf(colid)]), s = { on: false, format: '', digits: 5, reset: 'ay', ...row }, now = values(), ays = y.years.map(a => values({ academicyear: a }));
  const keys = [...ays.map(v => period('ay', v)), ...['year', 'month', 'never'].map(r => period(r, now))], counters = new Map((await Counter.find({ colid, key: { $in: keys } }).lean()).map(c => [c.key, c.n])), after = async (r, v) => Math.max(counters.get(period(r, v)) || 0, s.format && s.reset === r ? await highest(colid, s, v) : 0) + 1;
  const next = { year: await after('year', now), month: await after('month', now), never: await after('never', now), ay: Object.fromEntries(await Promise.all(ays.map(async v => [v.AY, await after('ay', v)]))) };
  return { on: s.on, format: s.format, digits: s.digits, reset: s.reset, next, ...y, updatedAt: row?.updatedAt || null, updatedby: row?.updatedbyname || row?.updatedby || '' };
}
async function save(actor, body) {
  const colid = actor.colid, by = { updatedby: actor.email, updatedbyname: actor.name || '' }; let set;
  if (body?.on !== true && !text(body?.format)) set = { on: false };
  else {
    const { next, ...s } = clean(body);
    if (next) {
      const ay = year(body.academicyear); if (s.reset === 'ay' && !ay) throw fail('Choose the academic year', { academicyear: 'Choose the academic year' });
      const v = values({ academicyear: ay }), top = await highest(colid, s, v); if (next <= top) throw fail(`Number ${top} is already used with this format`, { next: `Number ${top} is already used. Enter ${top + 1} or more.` }, 409);
      await Counter.updateOne({ colid, key: period(s.reset, v) }, { $set: { n: next - 1 } }, { upsert: true });
    }
    set = s;
  }
  await Setting.updateOne({ colid }, { $set: { ...set, ...by } }, { upsert: true, runValidators: true });
  return read(colid);
}
module.exports = { RESETS, TOKENS, clean, year, values, period, highest, automatic, assign, read, save };
