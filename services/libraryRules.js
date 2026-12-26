// Rules of Library admin dashboard and Librarian dashboard: dates, journal issue dates, limits, fines and field checks. No database here.
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase(), round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), clock = () => new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16), at = day => new Date(`${day}T00:00:00+05:30`);
const real = d => { const x = new Date(`${d}T00:00:00Z`); return Number.isFinite(x.getTime()) && x.toISOString().slice(0, 10) === d ? d : ''; };
// Accepts 2027-01-05, 05/01/2027 (day first), 05-01-2027 and Excel day numbers. Returns '' when it is not a date.
function dayOf(v) {
  const t = text(v); let m; if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return real(t);
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) return real(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Math.round((Math.floor(Number(t)) - 25569) * 864e5)).toISOString().slice(0, 10);
  return '';
}
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10), between = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
// 31 January plus one month is the last day of February.
function addMonths(d, n) { const [y, m, day] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(day, last)); return t.toISOString().slice(0, 10); }
const showDay = d => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

/* ---------- journals ---------- */
const FREQUENCY = { Daily: { days: 1, year: 365 }, Weekly: { days: 7, year: 52 }, Fortnightly: { days: 14, year: 26 }, Monthly: { months: 1, year: 12 }, 'Bi-monthly': { months: 2, year: 6 }, Quarterly: { months: 3, year: 4 }, 'Three times a year': { months: 4, year: 3 }, 'Half-yearly': { months: 6, year: 2 }, Yearly: { months: 12, year: 1 } };
const MAXISSUES = 1100;
function schedule(j) {
  const f = FREQUENCY[j.frequency], out = []; if (!f || !real(j.startdate) || !real(j.enddate)) return out;
  const per = Number(j.issuespervolume) || f.year, first = Number(j.startissue) || 1, vol = Number(j.startvolume) || 1;
  for (let i = 0; i < MAXISSUES; i++) {
    const d = f.days ? addDays(j.startdate, f.days * i) : addMonths(j.startdate, f.months * i); if (d > j.enddate) break;
    const n = first - 1 + i; out.push({ expected: d, volume: String(vol + Math.floor(n / per)), issueno: String((n % per) + 1), label: f.days ? showDay(d) : new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) });
  }
  return out;
}
// Late means 7 days after the expected date (1 day for a daily) without a receipt.
function journalIssues(j, receipts, now = today()) {
  const own = new Map(receipts.filter(r => !r.special).map(r => [r.expected, r])), late = j.frequency === 'Daily' ? 1 : 7, seen = new Set();
  const rows = schedule(j).map(s => { const r = own.get(s.expected); if (r) { seen.add(s.expected); return { ...s, ...r, id: String(r._id), state: r.status !== 'Received' ? r.status : r.copies < j.copies ? 'Part received' : 'Received' }; } return { ...s, state: j.status !== 'Active' ? 'Not expected' : s.expected > now ? 'Not due' : between(s.expected, now) > late ? 'Late' : 'Due' }; });
  for (const r of receipts) if (r.special || !seen.has(r.expected)) rows.push({ ...r, id: String(r._id), state: r.status !== 'Received' ? r.status : 'Received' });
  return rows.sort((a, b) => a.expected.localeCompare(b.expected));
}

/* ---------- limits and fines ---------- */
const ALL = 'All', isAll = v => /^all( categories)?$/i.test(text(v)), same = (a, b) => key(a) === key(b);
// The rule of the library wins over the one for every library; a rule for the category wins over the one for all categories.
function limitFor({ own, books, days }, role, category) {
  const mine = own.filter(r => r.kind === 'limit' && r.status !== 'Inactive' && same(r.role, role)), hit = mine.find(r => same(r.category, category)) || mine.find(r => isAll(r.category));
  if (hit) return { books: hit.books, days: hit.days || 14, category: isAll(hit.category) ? ALL : hit.category, scope: 'library', found: true };
  const b = books.filter(r => same(r.role, role)), rule = b.find(r => same(r.bookcategory, category)) || b.find(r => isAll(r.bookcategory)) || b.find(r => /^yes$/i.test(r.default || ''));
  const d = days.filter(r => same(r.role, role)), time = d.find(r => same(r.bookcategory, category)) || d.find(r => isAll(r.bookcategory)) || (rule && d.find(r => same(r.bookcategory, rule.bookcategory)));
  return { books: Number(rule?.noofbooks) || 0, days: Number(time?.noofdays) || 14, category: rule && isAll(rule.bookcategory) ? ALL : category, scope: 'all', found: !!rule };
}
function fineRuleFor({ own, fines }, category) {
  const mine = own.filter(r => r.kind === 'fine' && r.status !== 'Inactive'), every = fines.filter(r => /^active$/i.test(r.status || 'Active'));
  return mine.find(r => same(r.category, category)) || mine.find(r => isAll(r.category)) || every.find(r => same(r.category, category)) || every.find(r => isAll(r.category)) || null;
}

/* ---------- field checks ---------- */
// spec: field -> [label, kind, options]. kind: text, int, money, percent, day, list. The same messages serve the form and the Excel upload.
function check(body, spec) {
  const value = {}, errors = {};
  for (const [f, [label, kind = 'text', o = {}]] of Object.entries(spec)) {
    const t = text(body?.[f]);
    if (!t) { if (o.need) errors[f] = `${label} is required`; value[f] = ['int', 'money', 'percent'].includes(kind) ? o.empty ?? 0 : o.empty ?? ''; continue; }
    if (kind === 'text') { value[f] = t; if (t.length > (o.max || 200)) errors[f] = `${label} is too long (at most ${o.max || 200} letters)`; }
    else if (kind === 'day') { value[f] = dayOf(t); if (!value[f]) errors[f] = `${label} is not a valid date`; }
    else if (kind === 'list') { const hit = o.list.find(x => same(x, t)); value[f] = hit || t; if (!hit) errors[f] = `${label} must be one of: ${o.list.join(', ')}`; }
    else { const raw = t.replace(/,/g, ''), n = Number(raw), top = o.max ?? (kind === 'percent' ? 100 : kind === 'int' ? 100000 : 99999999), low = o.min ?? 0; value[f] = n; if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(n)) errors[f] = `${label} must be a number`; else if (kind === 'int' && !Number.isInteger(n)) errors[f] = `${label} must be a whole number`; else if (kind !== 'int' && round(n) !== n) errors[f] = `${label} can have at most 2 decimals`; else if (n < low || n > top) errors[f] = `${label} must be from ${low} to ${top}`; }
  }
  return { value, errors };
}
// ACC-0098, 3 copies -> ACC-0098, ACC-0099, ACC-0100
function accessions(first, count) { const t = text(first); if (count <= 1) return [t]; const m = /^(.*?)(\d+)$/.exec(t); if (!m || m[2].length > 15) return null; return Array.from({ length: count }, (_, i) => m[1] + String(Number(m[2]) + i).padStart(m[2].length, '0')); }
const itemAmount = i => { const gross = round(i.quantity * i.price), off = round(gross * i.discount / 100), tax = round((gross - off) * i.tax / 100); return { gross, off, tax, amount: round(gross - off + tax) }; };
function invoiceTotals(items, other = 0) { const t = items.map(itemAmount), sum = f => round(t.reduce((s, x) => s + x[f], 0)); return { quantity: items.reduce((s, i) => s + i.quantity, 0), subtotal: sum('gross'), discount: sum('off'), tax: sum('tax'), othercharges: round(other), total: round(sum('amount') + Number(other || 0)) }; }
module.exports = { text, key, round, today, clock, at, dayOf, addDays, addMonths, between, showDay, FREQUENCY, MAXISSUES, schedule, journalIssues, ALL, isAll, same, limitFor, fineRuleFor, check, accessions, itemAmount, invoiceTotals };
