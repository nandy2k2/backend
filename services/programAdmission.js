// Program admission year, Program admission types and Calendar event types (University setup), for the screens that follow
// them. When nothing is configured, every function here leaves the old behaviour as it was.
const Record = require('../Models/universityrecordds'), { key, exact, natural } = require('./staffGuard');
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), show = d => d.split('-').reverse().join('/');
function stateOf(r, now = today()) { if (r.active === 'No') return 'Not in use'; if (r.status !== 'Open') return 'Closed'; if (r.opendate && now < r.opendate) return 'Not started'; if (r.closedate && now > r.closedate) return 'Ended'; return 'Open now'; }
// '' when the program may take applications in that year, otherwise the reason. A program without a setting is always open.
async function admissionProblem(colid, year, programcode) {
  if (!key(year) || !key(programcode)) return '';
  const row = await Record.findOne({ colid: Number(colid), kind: 'admissionyear', uniquekey: `${key(year)}|${key(programcode)}` }).lean(); if (!row) return '';
  const r = row.data, state = stateOf(r), name = `${r.program} (${r.academicyear})`;
  return { Closed: `Admission to ${name} is closed`, 'Not started': `Admission to ${name} opens on ${show(r.opendate || '')}`, Ended: `Admission to ${name} closed on ${show(r.closedate || '')}` }[state] || '';
}
async function admissionTypes(colid, programcode) {
  if (!key(programcode)) return [];
  const rows = await Record.find({ colid: Number(colid), kind: 'admissiontype', 'data.programcode': exact(programcode), 'data.active': 'Yes' }).lean();
  return rows.map(r => ({ type: r.data.admissiontype, semester: String(r.data.entrysemester) })).sort((a, b) => Number(a.semester) - Number(b.semester) || natural(a.type, b.type));
}
const BUILT_IN = [{ name: 'Holiday', countas: 'Holiday', color: 'Red' }, { name: 'Working day', countas: 'Working day', color: 'Green' }];
// Inactive types stay out of the choices, but entries already saved with them keep their meaning.
async function eventTypes(colid, all) { const rows = await Record.find({ colid: Number(colid), kind: 'eventtype', ...(all ? {} : { 'data.active': 'Yes' }) }).lean(); return [...BUILT_IN, ...rows.map(r => r.data).sort((a, b) => natural(a.name, b.name)).map(({ name, countas, color, description }) => ({ name, countas, color, description }))]; }
const holidayTypes = async colid => (await eventTypes(colid, true)).filter(t => t.countas === 'Holiday').map(t => exact(t.name));
module.exports = { stateOf, admissionProblem, admissionTypes, eventTypes, holidayTypes, BUILT_IN };
