// Fees dashboard admin: pure helpers (validation, fee row generation, summaries). See controllers/feestructuredashctlrds.js.
const crypto = require('node:crypto');

const CATEGORIES = ['General', 'SC', 'ST', 'OBC'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const keyOf = v => text(v).toLocaleLowerCase('en').replace(/\s+/g, ' ');
const sortSemesters = values => [...new Set(values.map(String).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const money = v => Math.round(Number(v) * 100) / 100;

// items: [{ feecategory, feeitem, amount }] -> cleaned list; throws a clear message for the first problem.
function cleanStructure(body) {
  const name = text(body.name), description = text(body.description), active = body.active === 'No' ? 'No' : 'Yes';
  if (!name || name.length > 150) throw fail('Enter a structure name (up to 150 characters)');
  if (description.length > 2000) throw fail('Description is too long');
  if (!Array.isArray(body.items) || !body.items.length) throw fail('Add at least one fee item');
  if (body.items.length > 200) throw fail('A structure can have up to 200 fee items');
  const seen = new Set();
  const items = body.items.map((row, i) => {
    const feecategory = text(row?.feecategory), feeitem = text(row?.feeitem), raw = row?.amount;
    const where = `Row ${i + 1}`;
    if (!feecategory) throw fail(`${where}: choose a fee category`);
    if (!feeitem) throw fail(`${where}: choose a fee item`);
    if (raw === '' || raw === null || raw === undefined || !Number.isFinite(Number(raw))) throw fail(`${where}: enter the amount`);
    const amount = Number(raw);
    if (amount < 0 || amount > 1e10) throw fail(`${where}: amount must be between 0 and 10,000,000,000`);
    if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw fail(`${where}: amount can have at most 2 decimals`);
    const k = `${keyOf(feecategory)}|${keyOf(feeitem)}`;
    if (seen.has(k)) throw fail(`${where}: ${feeitem} under ${feecategory} is already in this structure`);
    seen.add(k);
    return { feecategory, feeitem, amount: money(amount) };
  });
  return { name, key: keyOf(name), description, active, items };
}

const total = items => money((items || []).reduce((t, r) => t + Number(r.amount || 0), 0));

// Stable key per generated fee row so re-assigning or editing a structure updates the same row.
const feeKey = (a, item) => 'fs:' + crypto.createHash('sha256').update(JSON.stringify([
  a.colid, a.academicyear, keyOf(a.programcode), keyOf(a.semester), keyOf(a.category), keyOf(a.quota), keyOf(item.feecategory), keyOf(item.feeitem)
])).digest('hex');

// Fees rows for one assignment (Models/fees field names; note feeeitem with three e's).
function feeRows(a, structure, actor, when = new Date()) {
  return structure.items.map(item => ({
    feeconfignewkey: feeKey(a, item),
    colid: a.colid, academicyear: a.academicyear, institution: a.institution || '', program: a.program || '', programcode: a.programcode,
    semester: String(a.semester), feecategory: a.category, category: a.category, quota: a.quota,
    feegroup: item.feecategory, feeeitem: item.feeitem, amount: Number(item.amount), gender: 'All',
    feestructure: structure.name, feestructureid: String(structure._id),
    name: actor.name || actor.email, user: actor.email, classdate: when, status: 'Added'
  }));
}

// One row per structure for the cards.
function structureStats(structures, assignments) {
  const by = new Map(structures.map(s => [String(s._id), { programs: new Set(), semesters: new Set(), years: new Set(), assignments: 0 }]));
  for (const a of assignments) {
    const s = by.get(String(a.structureid)); if (!s) continue;
    s.assignments += 1; s.programs.add(keyOf(a.programcode)); s.semesters.add(`${keyOf(a.programcode)}|${a.semester}`); s.years.add(a.academicyear);
  }
  return structures.map(s => {
    const x = by.get(String(s._id));
    return { ...s, itemcount: s.items.length, total: total(s.items), categories: [...new Set(s.items.map(i => i.feecategory))],
      programs: x.programs.size, programsemesters: x.semesters.size, years: [...x.years].sort().reverse(), assignments: x.assignments };
  });
}

// Programwise view for one academic year: program -> semesters with the structure for each category/quota.
function programwise(programs, assignments, structures) {
  const sMap = new Map(structures.map(s => [String(s._id), s]));
  const out = new Map(programs.map(p => [keyOf(p.programcode), { program: p.program, programcode: p.programcode, institution: p.institution || '', rows: [] }]));
  for (const a of assignments) {
    const k = keyOf(a.programcode);
    if (!out.has(k)) out.set(k, { program: a.program, programcode: a.programcode, institution: a.institution || '', rows: [] });
    const s = sMap.get(String(a.structureid));
    out.get(k).rows.push({ _id: a._id, semester: a.semester, category: a.category, quota: a.quota, structureid: a.structureid, structurename: s?.name || a.structurename || 'Deleted structure', total: s ? total(s.items) : 0, itemcount: s?.items.length || 0 });
  }
  return [...out.values()].map(p => {
    p.rows.sort((x, y) => x.semester.localeCompare(y.semester, 'en', { numeric: true }) || x.category.localeCompare(y.category) || x.quota.localeCompare(y.quota));
    const semesters = sortSemesters(p.rows.map(r => r.semester));
    return { ...p, semesters, structures: [...new Set(p.rows.map(r => r.structurename))], assignments: p.rows.length, categories: [...new Set(p.rows.map(r => r.category))] };
  }).sort((a, b) => b.assignments - a.assignments || String(a.program).localeCompare(String(b.program)));
}

module.exports = { CATEGORIES, fail, text, keyOf, sortSemesters, cleanStructure, total, feeKey, feeRows, structureStats, programwise };
