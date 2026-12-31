// CRM 2 form setup: admission forms built in the drag-and-drop builder. Uses the same records as Dynamic admission
// form (admissiondynamicform + admissionformfield), its validation criteria (admissionvalidationcriteria, used by AI
// application validation) and CRM 2 Program form mapping (crm2programformmappingds).
const address = require('../utils/admissionAddressBlock');
const text = v => String(v ?? '').trim();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Same rule as Dynamic admission form (admissiondynamiccontroller cleanFieldName), so existing field names keep matching.
const cleanName = v => text(v).replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').toLowerCase();
const cleanFormId = v => cleanName(v) || 'default';

// Types the applicant pages render. Panels are whole blocks (address, education) and may appear once per form.
const TYPES = ['text', 'number', 'date', 'dropdown', 'textarea', 'addresspanel', 'addresspanel2', 'addresspanel3', 'educationpanel10th', 'educationpanel12th', 'diplomapanel', 'educationpanelug', 'educationpanelpg'];
const PANELS = new Set(TYPES.filter(t => t.includes('panel')));
const PANEL_NAMES = { addresspanel: 'address_panel', addresspanel2: 'address_panel_2', addresspanel3: 'address_panel_3', educationpanel10th: 'education_10th', educationpanel12th: 'education_12th', diplomapanel: 'diploma_details', educationpanelug: 'education_ug', educationpanelpg: 'education_pg' };
const yesNo = v => (v === true || /^(yes|true|1)$/i.test(text(v)) ? 'Yes' : 'No');

// Validate the builder's fields and give each its page, section and global order (applicant pages sort by order).
function normaliseFields(input) {
  if (!Array.isArray(input)) throw fail('Add at least one field');
  if (input.length > 400) throw fail('A form can have up to 400 fields');
  const seen = new Set(), panels = new Set(), out = [];
  input.forEach((f, i) => {
    if (!f || typeof f !== 'object') throw fail(`Field ${i + 1} is invalid`);
    const type = text(f.type) || 'text';
    if (!TYPES.includes(type)) throw fail(`Field ${i + 1}: unknown type ${type}`);
    const label = text(f.label);
    if (!label) throw fail(`Field ${i + 1}: enter a label`);
    if (label.length > 200) throw fail(`${label.slice(0, 40)}: label is too long`);
    const fieldname = PANELS.has(type) ? (cleanName(f.fieldname) || PANEL_NAMES[type]) : cleanName(f.fieldname || label);
    if (!fieldname) throw fail(`${label}: enter a field name using letters or numbers`);
    if (seen.has(fieldname)) throw fail(`Two fields use the name "${fieldname}". Each field name must be unique.`);
    seen.add(fieldname);
    if (PANELS.has(type)) { if (panels.has(type)) throw fail(`${label}: the ${type} block can be added only once`); panels.add(type); }
    const options = type === 'dropdown' ? [...new Set((Array.isArray(f.options) ? f.options : String(f.options || '').split(',')).map(text).filter(Boolean))] : [];
    if (type === 'dropdown' && !options.length) throw fail(`${label}: add at least one option for the dropdown`);
    if (options.length > 200) throw fail(`${label}: up to 200 options`);
    out.push({
      fieldname, label, type, options,
      page: text(f.page) || 'Page 1', section: text(f.section) || 'Additional Details',
      isrequired: PANELS.has(type) && type !== 'diplomapanel' && !address.TYPES.includes(type) ? 'No' : yesNo(f.isrequired), isactive: f.isactive === undefined ? 'Yes' : yesNo(f.isactive),
      order: (i + 1) * 10
    });
  });
  if (out.filter(f => address.TYPES.includes(f.type) && f.isactive === 'Yes').length > 1) throw fail('Use Address block 2 or Address block 3, not both');
  if (!out.some(f => f.isactive === 'Yes')) throw fail('Add at least one active field');
  return out;
}

function normaliseCriteria(input = {}) {
  const mandatorycriteria = text(input.mandatorycriteria), validationcriteria = text(input.validationcriteria);
  if (mandatorycriteria.length > 20000 || validationcriteria.length > 20000) throw fail('Validation criteria are too long');
  return { mandatorycriteria, validationcriteria };
}

const lines = v => text(v).split(/\n+/).map(text).filter(Boolean);

// One card per form: fields, pages, required, criteria and program assignments.
function summarise(forms, fieldStats, criteria, mappings) {
  const fs = new Map(fieldStats.map(r => [r._id, r])), cr = new Map(criteria.map(c => [c.formid, c]));
  const maps = new Map();
  for (const m of mappings) { const list = maps.get(m.formid) || []; list.push(m); maps.set(m.formid, list); }
  const rows = forms.map(f => {
    const s = fs.get(f.formid) || {}, c = cr.get(f.formid), m = maps.get(f.formid) || [];
    return {
      _id: String(f._id), formid: f.formid, title: f.title || f.formid, level: f.level || '', description: f.description || '', isactive: f.isactive || 'Yes', programchoice: f.programchoice === 'Linked' ? 'Linked' : 'All',
      fields: s.fields || 0, required: s.required || 0, pages: (s.pages || []).filter(Boolean).length || (s.fields ? 1 : 0),
      mandatory: lines(c?.mandatorycriteria).length, additional: lines(c?.validationcriteria).length, ai: c?.ai?.provider ? { provider: c.ai.provider, model: c.ai.model, lasterror: c.ai.lasterror || '' } : null,
      programs: new Set(m.map(x => x.programcode)).size, years: [...new Set(m.map(x => x.academicyear))].sort().reverse(), assignments: m.length,
      updatedAt: f.updatedAt
    };
  });
  const active = rows.filter(r => r.isactive === 'Yes');
  return {
    rows,
    summary: {
      forms: active.length, inactive: rows.length - active.length, fields: active.reduce((t, r) => t + r.fields, 0),
      withcriteria: active.filter(r => r.mandatory || r.additional).length,
      programs: new Set(mappings.map(m => `${m.academicyear}|${m.programcode}`)).size, unassigned: active.filter(r => !r.assignments).length
    }
  };
}

// Program-year combinations to create: every chosen year × program code that is offered that year.
function assignmentPlan(years, codes, programs, existing, formid) {
  const ys = [...new Set((years || []).map(text).filter(Boolean))], cs = [...new Set((codes || []).map(text).filter(Boolean))];
  if (!ys.length || !cs.length) throw fail('Choose at least one academic year and one program');
  if (ys.length * cs.length > 2000) throw fail('Choose fewer combinations (up to 2,000 at a time)');
  const offered = new Map(programs.map(p => [`${p.year}|${p.programcode}`, p]));
  const mine = new Set(existing.filter(e => e.formid === formid).map(e => `${e.academicyear}|${e.programcode}`));
  const others = new Map();
  for (const e of existing) if (e.formid !== formid) { const k = `${e.academicyear}|${e.programcode}`; others.set(k, [...(others.get(k) || []), e.formtitle || e.formid]); }
  const create = [], already = [], notoffered = [], shared = [];
  for (const y of ys) for (const c of cs) {
    const k = `${y}|${c}`, p = offered.get(k);
    if (!p) { notoffered.push({ academicyear: y, programcode: c }); continue; }
    if (mine.has(k)) { already.push({ academicyear: y, programcode: c }); continue; }
    create.push({ academicyear: y, programcode: p.programcode, program: p.program });
    if (others.has(k)) shared.push({ academicyear: y, programcode: c, forms: others.get(k) });
  }
  return { create, already, notoffered, shared };
}

module.exports = { TYPES, PANELS, cleanName, cleanFormId, normaliseFields, normaliseCriteria, summarise, assignmentPlan, fail, text };
