const crypto = require('node:crypto');
const fail = message => Object.assign(new Error(message), { status: 400 });
const modes = ['All Semesters', 'Specific Semester', 'Enrollment time', 'Last semester'];
const sortSemesters = values => [...new Set(values.map(String))].sort((a,b) => a.localeCompare(b, 'en', { numeric: true }));
function targetSemesters(available, mode, selected = []) {
  const sorted = sortSemesters(available);
  if (!sorted.length) throw fail('Configure semesters for every selected program in Programwise semester master');
  if (!modes.includes(mode)) throw fail('Select a valid semester application');
  if (mode === 'All Semesters') return sorted;
  if (mode === 'Enrollment time') return [sorted[0]];
  if (mode === 'Last semester') return [sorted.at(-1)];
  if (!Array.isArray(selected) || !selected.length || selected.some(value => !sorted.includes(String(value)))) throw fail('Select valid specific semesters for this program');
  return sortSemesters(selected);
}
function identity(row, semester) {
  return { colid: row.colid, academicyear: row.academicyear, institution: row.institution,
    program: row.program, programcode: row.programcode, quota: row.quota,
    feecategory: row.feecategory, feeeitem: row.feeitem, semester: String(semester) };
}
const key = value => crypto.createHash('sha256').update(JSON.stringify(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)))).digest('hex');
const rowKey = row => [row.programid, row.quotaid, row.categoryid, row.itemid].join('|');
function expand(rows, actor) {
  const output = new Map();
  for (const row of rows) {
    if (!['number', 'string'].includes(typeof row.amount) || String(row.amount).trim() === '' || !Number.isFinite(Number(row.amount)) || Number(row.amount) < 0 || Number(row.amount) > 1e12 || Math.abs(Number(row.amount) * 100 - Math.round(Number(row.amount) * 100)) > 0.0001) throw fail('Enter a non-negative amount with up to two decimal places for every row');
    for (const semester of targetSemesters(row.availableSemesters, row.mode, row.semesters)) {
      const scope = identity(row, semester), hash = key(scope);
      if (output.has(hash)) throw fail('Duplicate fee combination in the request');
      output.set(hash, { ...scope, feeconfignewkey: hash, amount: Number(row.amount),
        feegroup: row.feecategory, gender: 'All', name: actor.name || actor.email, user: actor.email,
        classdate: new Date(), status: 'Added' });
    }
  }
  return [...output.values()];
}
module.exports = { fail, modes, sortSemesters, targetSemesters, identity, key, rowKey, expand };
