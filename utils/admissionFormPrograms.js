// Which programs an application form offers on its first step, set in the form builder (CRM 2 Form setup):
// All (every program of the year, as before) or Linked (only the programs assigned to the form).
const { FormMapping } = require('../Models/crm2configurationds'), Form = require('../Models/admissiondynamicform'), Program = require('../Models/mprograms');
const { cleanFormId } = require('../services/crm2FormSetup');
const CHOICES = ['All', 'Linked'];
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''), key = v => text(v).toLowerCase(), pair = r => `${key(r.academicyear ?? r.year)}|${key(r.programcode)}`;
const choiceOf = form => (form?.programchoice === 'Linked' ? 'Linked' : 'All');
function cleanChoice(v) { if (!CHOICES.includes(v)) throw Object.assign(new Error('Choose all programs or only the linked programs'), { status: 400 }); return v; }
// null: every program is offered. Otherwise a test for rows of Program master.
async function linkedTest(colid, formid) {
  if (!text(formid)) return null; const id = cleanFormId(formid), form = await Form.findOne({ colid, formid: id }).select('programchoice').lean();
  if (choiceOf(form) === 'All') return null;
  const linked = new Set((await FormMapping.find({ colid, formid: id }).select('academicyear programcode').lean()).map(pair)); return row => linked.has(pair(row));
}
// '' when the form takes this program. A started application keeps its program, also when the link is removed later.
async function programProblem(p, current) {
  if (!text(p.programcode) || (current && pair(current) === pair(p))) return '';
  const linked = await linkedTest(Number(p.colid), text(p.formid) || 'default');
  return !linked || linked(p) ? '' : `${text(p.programapplied) || text(p.programcode)} (${text(p.academicyear)}) is not offered on this form. Choose a program from the list in the first step.`;
}
// The linked programs as the applicant will see them, with the reason when one cannot be shown.
async function linkedPrograms(colid, formid) {
  const links = await FormMapping.find({ colid, formid }).select('academicyear program programcode').lean(), rows = links.length ? await Program.find({ colid, year: { $in: [...new Set(links.map(l => l.academicyear))] } }).select('year program programcode level type').lean() : [], master = new Map();
  for (const r of rows) if (!master.get(pair(r))?.type) master.set(pair(r), r);
  return links.map(l => { const m = master.get(pair(l)); return { academicyear: text(l.academicyear), programcode: text(l.programcode), program: text(m?.program) || text(l.program) || text(l.programcode), level: text(m?.level), type: text(m?.type), problem: !m ? 'Not in Program master for this year' : !text(m.type) ? 'No program type in Program master' : '' }; }).sort((a, b) => b.academicyear.localeCompare(a.academicyear) || a.program.localeCompare(b.program));
}
module.exports = { CHOICES, choiceOf, cleanChoice, linkedTest, programProblem, linkedPrograms };
