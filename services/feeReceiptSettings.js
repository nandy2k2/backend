// Fees receipt settings: columns and their headings, terms and conditions, and the receipt number format.
// Every counter receipt gets its number here, once, when it is first saved (Models/counterfee2transactionds.js).
const { Setting, Counter } = require('../Models/feereceiptsettingds');
const COLUMNS = require('./feeReceiptColumns.json');
const RESETS = ['never', 'fy', 'year', 'month'], TOKENS = ['FY', 'FYS', 'YYYY', 'YY', 'MM', 'AY', 'PROGRAM', 'NO'], TEXT = /^[A-Za-z0-9/_.\-# ]*$/, TERMS_MAX = 4000;
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''), line = v => text(v).replace(/\s+/g, ' ');
const fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const first = errors => { const list = Object.values(errors); if (list.length) throw fail(list[0], errors); };

function cleanColumns(kind, value) {
  const all = COLUMNS[kind]; if (!all) throw fail('Choose which receipt to change');
  if (!Array.isArray(value) || value.length !== all.length) throw fail('The column list is not complete. Refresh the page.');
  const errors = {}, seen = new Set(), names = new Set(), out = [];
  for (const c of value) {
    const key = text(c?.key); if (!all.some(a => a[0] === key) || seen.has(key)) throw fail('The column list is not valid. Refresh the page.'); seen.add(key);
    const label = line(c.label), show = c.show === true, id = label.toLowerCase();
    if (show && !label) errors[key] = 'Enter a heading'; else if (label.length > 40) errors[key] = 'Use at most 40 letters'; else if (show && names.has(id)) errors[key] = 'Another column has this heading';
    if (show) names.add(id); out.push({ key, label, show });
  }
  if (!out.some(c => c.show)) errors.columns = 'Show at least one column';
  first(errors); return out;
}
function cleanTerms(v) {
  const out = { on: v?.on === true, title: line(v?.title), text: (typeof v?.text === 'string' ? v.text : '').replace(/\r\n?/g, '\n').trim() }, errors = {};
  if (out.on && !out.text) errors.text = 'Enter the terms and conditions'; else if (out.text.length > TERMS_MAX) errors.text = `Use at most ${TERMS_MAX} letters`;
  if (out.title.length > 80) errors.title = 'Use at most 80 letters';
  first(errors); return out;
}
const tokensOf = format => [...format.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]);
function cleanNumber(v) {
  const out = { on: v?.on === true, format: line(v?.format), digits: Number(v?.digits), reset: text(v?.reset) }, errors = {}, t = tokensOf(out.format), has = (...x) => x.some(k => t.includes(k));
  if (!Number.isInteger(out.digits) || out.digits < 1 || out.digits > 8) errors.digits = 'Choose 1 to 8 digits';
  if (!RESETS.includes(out.reset)) errors.reset = 'Choose when the number starts again';
  if (!out.format) errors.format = 'Enter the format'; else if (out.format.length > 60) errors.format = 'Use at most 60 letters';
  else if (t.some(k => !TOKENS.includes(k))) errors.format = `{${t.find(k => !TOKENS.includes(k))}} is not known`;
  else if (!TEXT.test(out.format.replace(/\{[^{}]*\}/g, ''))) errors.format = 'Use only letters, numbers, spaces and / - _ . #';
  else if (t.filter(k => k === 'NO').length !== 1) errors.format = 'Add the running number {NO} once';
  // Without its period in the format, the same receipt number would come again after a restart.
  else if (out.reset === 'fy' && !has('FY', 'FYS')) errors.format = 'Add the financial year, because the number starts again every financial year';
  else if (out.reset === 'year' && !has('YYYY', 'YY')) errors.format = 'Add the year, because the number starts again every year';
  else if (out.reset === 'month' && !(has('MM') && has('YYYY', 'YY', 'FY', 'FYS'))) errors.format = 'Add the month and the year, because the number starts again every month';
  let next; if (v?.next !== undefined && v.next !== null && v.next !== '') { next = Number(v.next); if (!Number.isInteger(next) || next < 1 || next >= 10 ** 8) errors.next = 'Enter a whole number from 1'; }
  first(errors); return { ...out, next };
}

function parts(date) {
  const d = new Date(+new Date(date || Date.now()) + 330 * 60000), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, s = m > 3 ? y : y - 1, two = n => String(n % 100).padStart(2, '0');
  return { FY: `${s}-${two(s + 1)}`, FYS: `${two(s)}-${two(s + 1)}`, YYYY: String(y), YY: two(y), MM: two(m) };
}
const safe = v => text(v).replace(/[^A-Za-z0-9/_.\-# ]/g, '').slice(0, 20);
const values = (date, row = {}) => { const p = parts(date); return { ...p, AY: safe(row.academicyear) || p.FY, PROGRAM: safe(row.programcode) || 'GEN' }; };
const render = (n, no, v) => n.format.replace(/\{([^{}]*)\}/g, (_, k) => (k === 'NO' ? String(no).padStart(n.digits, '0') : v[k] ?? ''));
const period = (reset, date) => { const p = parts(date); return reset === 'fy' ? `FY${p.FY}` : reset === 'year' ? p.YYYY : reset === 'month' ? `${p.YYYY}-${p.MM}` : 'all'; };
const Receipt = () => require('../Models/counterfee2transactionds');
// Admission receipts are printed from the application or the lead payment, so their numbers are kept there.
const FEES = { application: 'Application fee', provisional: 'Provisional admission fee', entrance: 'Entrance test fee' };
const Application = () => require('../Models/admissionapplicationdynamic'), LeadPayment = () => require('../Models/crm2leadpaymentds');
const PATHS = ['paymentdetails.receiptno', 'provisionalpaymentdetails.receiptno', 'entrancepaymentdetails.receiptno'];
const at = (row, path) => path.split('.').reduce((o, k) => o?.[k], row), anyOf = v => ({ $or: PATHS.map(p => ({ [p]: v })) });
async function taken(colid, no) { return (await Promise.all([Receipt().exists({ colid, receiptno: no }), LeadPayment().exists({ colid, receiptno: no }), Application().exists({ colid, ...anyOf(no) })])).some(Boolean); }
// The highest running number already printed with this format in the period of `date`.
async function highest(colid, n, date) {
  const p = parts(date), esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), fixed = n.reset !== 'never';
  const rx = new RegExp(`^${n.format.split(/(\{[^{}]*\})/).map(s => { const k = /^\{(.*)\}$/.exec(s)?.[1]; return k === undefined ? esc(s) : k === 'NO' ? '(\\d+)' : p[k] && fixed ? esc(p[k]) : '.{0,20}?'; }).join('')}$`);
  let top = 0; const see = no => { top = Math.max(top, Number(rx.exec(text(no))?.[1]) || 0); };
  for (const M of [Receipt(), LeadPayment()]) for await (const r of M.find({ colid, receiptno: rx }).select('receiptno').lean().cursor()) see(r.receiptno);
  for await (const r of Application().find({ colid, ...anyOf(rx) }).select(PATHS.join(' ')).lean().cursor()) PATHS.forEach(k => see(at(r, k)));
  return top;
}
const keyOf = (scope, reset, date) => `${scope ? `${scope}:` : ''}${period(reset, date)}`;
async function bump(colid, key, atLeast = 0) {
  for (let i = 0; ; i++) {
    try {
      if (atLeast) await Counter.updateOne({ colid, key }, { $max: { n: atLeast } }, { upsert: true });
      return (await Counter.findOneAndUpdate({ colid, key }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean()).n;
    } catch (e) { if (e.code !== 11000 || i > 4) throw e; } // two first receipts of a period at the same moment
  }
}
// '' keeps the transaction ID as the receipt number. A problem here must never stop a payment.
// scope: application, provisional or entrance. A fee without its own settings shares the running number of the fees receipts.
async function nextNumber(row, scope) {
  try {
    const colid = Number(row.colid), saved = await Setting.findOne({ colid }).select('number fees').lean(), own = scope && saved?.fees?.[scope]?.own, n = own ? saved.fees[scope].number : saved?.number; if (!n?.on) return '';
    const date = row.paiddate || new Date(), key = keyOf(own && scope, n.reset, date), v = values(date, row);
    let top = 0;
    for (let i = 0; i < 5; i++) { const no = render(n, await bump(colid, key, top), v); if (!await taken(colid, no)) return no; top = await highest(colid, n, date); }
  } catch (e) { console.error('Receipt number', row.colid, e.message); }
  return '';
}

// Admission year of the student, printed beside the student details.
function cleanStudent(v) {
  const out = { admissionyear: v?.admissionyear === true, label: line(v?.label) || 'Admission year' };
  if (out.label.length > 40) throw fail('Use at most 40 letters', { label: 'Use at most 40 letters' }); return out;
}
// The student's own admission year comes first; an old receipt may have none, or only the year of the fee.
async function withYear(colid, settings, receipt) {
  if (!settings?.admissionyear || !receipt?.regno) return receipt;
  const u = await require('../Models/user').findOne({ colid, regno: text(receipt.regno), role: /^\s*student\s*$/i }).select('admissionyear').lean(), y = text(u?.admissionyear);
  return y ? { ...receipt, admissionyear: y } : receipt;
}
const part = s => ({ student: { admissionyear: false, label: 'Admission year', ...s?.student }, counter: s?.counter?.length ? s.counter : [], terms: { on: false, title: 'Terms and conditions', text: '', ...s?.terms }, number: { on: false, format: '', digits: 5, reset: 'fy', ...s?.number } });
const view = s => ({ ...part(s), ledger: s?.ledger?.length ? s.ledger : [], fees: Object.fromEntries(Object.keys(FEES).map(k => [k, { own: !!s?.fees?.[k]?.own, heading: text(s?.fees?.[k]?.heading), ...part(s?.fees?.[k]) }])) });
const scopeOf = v => { const k = text(v); if (k && !Object.hasOwn(FEES, k)) throw fail('Choose which receipt to change'); return k; };
// What a printed receipt needs. It holds nothing private, so students and the public payment page may read it.
async function forReceipt(colid, scope) {
  const all = view(await Setting.findOne({ colid }).lean()), k = scopeOf(scope), own = k && all.fees[k].own, s = own ? all.fees[k] : all;
  return { counter: s.counter, ledger: all.ledger, terms: s.terms.on ? { title: s.terms.title, text: s.terms.text } : null, admissionyear: s.student.admissionyear ? s.student.label : '', ...(k ? { heading: own ? s.heading : '' } : {}) };
}
async function forAdmin(colid) {
  const row = await Setting.findOne({ colid }).lean(), s = view(row), now = new Date(), scopes = ['', ...Object.keys(FEES)], counters = new Map((await Counter.find({ colid, key: { $in: scopes.flatMap(k => RESETS.map(r => keyOf(k, r, now))) } }).lean()).map(c => [c.key, c.n]));
  await Promise.all(scopes.map(async k => {
    const o = k ? s.fees[k] : s, next = Object.fromEntries(RESETS.map(r => [r, (counters.get(keyOf(k, r, now)) || 0) + 1]));
    if (o.number.format) next[o.number.reset] = Math.max(next[o.number.reset], await highest(colid, o.number, now) + 1);
    o.next = next;
  }));
  return { ...s, updatedAt: row?.updatedAt || null, updatedby: row?.updatedbyname || row?.updatedby || '' };
}
// Two receipts with the same format would run through the same numbers.
function clash(s, scope, number) {
  if (!number.on) return ''; const same = f => text(f).toLowerCase() === number.format.toLowerCase();
  if (scope && s.number.on && same(s.number.format)) return 'the fees receipt';
  return Object.entries(FEES).filter(([k]) => k !== scope && s.fees[k].own && s.fees[k].number.on && same(s.fees[k].number.format)).map(([, name]) => `the ${name.toLowerCase()} receipt`)[0] || '';
}
async function save(actor, name, value, scopeValue) {
  const colid = actor.colid, scope = scopeOf(scopeValue), now = new Date(), all = view(await Setting.findOne({ colid }).lean()); let set;
  if (scope && name !== 'own' && !all.fees[scope].own) throw fail(`Switch on own settings for the ${FEES[scope].toLowerCase()} receipt first`, null, 409);
  if (scope && name === 'own') {
    if (typeof value !== 'boolean') throw fail('Choose which settings to use');
    // The first time, the fee starts with a copy of the Fees receipt settings, but with its own numbering switched off.
    const mine = all.fees[scope], fresh = !mine.counter.length && !mine.terms.text && !mine.heading && !mine.number.format, twin = value && clash(all, scope, mine.number);
    set = { own: value, ...(value && fresh ? { counter: all.counter, terms: all.terms, student: all.student } : {}), ...(twin ? { 'number.on': false } : {}) };
  }
  else if (scope && name === 'heading') { const heading = line(value); if (heading.length > 60) throw fail('Use at most 60 letters', { heading: 'Use at most 60 letters' }); set = { heading }; }
  else if (name === 'counter' || (name === 'ledger' && !scope)) set = { [name]: value === null ? [] : cleanColumns(name, value) };
  else if (name === 'terms') set = { terms: cleanTerms(value) };
  else if (name === 'student') set = { student: cleanStudent(value) };
  else if (name === 'number') {
    if (value?.on === false && !text(value.format)) set = { 'number.on': false };
    else {
      const { next, ...number } = cleanNumber(value), other = clash(all, scope, number);
      if (other) throw fail(`This format is already used for ${other}`, { format: `Already used for ${other}. Change a letter, for example ${scope ? { application: 'APP', provisional: 'PRO', entrance: 'ENT' }[scope] : 'FEE'}/${number.format}`.slice(0, 160) }, 409);
      if (next) {
        const top = await highest(colid, number, now); if (next <= top) throw fail(`Number ${top} is already used with this format`, { next: `Number ${top} is already used. Enter ${top + 1} or more.` }, 409);
        await Counter.updateOne({ colid, key: keyOf(scope, number.reset, now) }, { $set: { n: next - 1 } }, { upsert: true });
      }
      set = { number };
    }
  } else throw fail('Choose what to save');
  const put = Object.fromEntries(Object.entries(set).map(([k, v]) => [scope ? `fees.${scope}.${k}` : k, v]));
  await Setting.updateOne({ colid }, { $set: { ...put, updatedby: actor.email, updatedbyname: actor.name || '' } }, { upsert: true, runValidators: true });
  return forAdmin(colid);
}
module.exports = { FEES, COLUMNS, RESETS, TOKENS, cleanColumns, cleanTerms, cleanNumber, parts, render, values, period, highest, nextNumber, forReceipt, withYear, cleanStudent, forAdmin, save };
