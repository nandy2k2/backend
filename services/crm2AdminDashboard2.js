// CRM2 admin dashboard 2: one compact row per lead with funnel stage flags and programwise application status.
// Funnel rules match the existing CRM2 admin dashboard (services/crm2DashboardOverview.js leadFunnel).
const { isPaid, isSubmitted } = require('./crm2ApplicationMetrics');
const text = value => String(value ?? '').trim();
const lower = value => text(value).toLowerCase();

const STAGES = [
  { key: 'leads', label: 'Total leads' },
  { key: 'started', label: 'Applications started' },
  { key: 'submitted', label: 'Applications submitted' },
  { key: 'paid', label: 'Applications paid' },
  { key: 'enrolled', label: 'Enrolled' },
  { key: 'admitted', label: 'Admitted' }
];

function buildDashboard2({ year, leads = [], assignments = [], applications = [], programs = [], capacities = [] }) {
  const byLead = new Map();
  for (const a of assignments) { const k = String(a.leadid); if (!byLead.has(k)) byLead.set(k, []); byLead.get(k).push(a); }
  const ids = new Set(leads.map(l => String(l._id)));
  const byEmail = new Map();
  leads.forEach(l => { const e = lower(l.email); if (e) byEmail.set(e, byEmail.has(e) ? null : String(l._id)); });

  // Applications per lead and program code (an email shared by two leads is ambiguous and not matched, as in the funnel).
  const appsByLead = new Map(), programNames = new Map();
  let unmatchedApplications = 0;
  for (const row of applications) {
    const id = row.crmleadid ? String(row.crmleadid) : byEmail.get(lower(row.email));
    if (!id || !ids.has(id)) { unmatchedApplications++; continue; }
    const code = text(row.programcode) || 'Not recorded';
    if (text(row.programapplied) && !programNames.has(code)) programNames.set(code, text(row.programapplied));
    const apps = appsByLead.get(id) || {};
    const cur = apps[code] || { started: true, submitted: false, paid: false, enrolled: false };
    if (isSubmitted(row)) cur.submitted = true;
    if (isPaid(row)) cur.paid = true;
    if (/^enrolled$/i.test(text(row.enrollmentstatus))) cur.enrolled = true;
    apps[code] = cur; appsByLead.set(id, apps);
  }

  const rows = leads.map(lead => {
    const id = String(lead._id), linked = byLead.get(id) || [], apps = appsByLead.get(id) || {};
    const interested = (lead.programsinterested || []).filter(p => p.academicyear === year);
    const own = lead.academicyear === year && lead.programcode ? [lead] : [];
    const codes = [...new Set([...linked, ...interested, ...own].map(p => text(p.programcode)).filter(Boolean).concat(Object.keys(apps)))];
    for (const p of [...linked, ...interested, ...own]) if (text(p.programcode) && text(p.program) && !programNames.has(text(p.programcode))) programNames.set(text(p.programcode), text(p.program));
    const admitted = lead.admitted === 'Yes';
    const admittedcodes = admitted ? [...new Set((linked.some(p => p.admitted === 'Yes') ? linked.filter(p => p.admitted === 'Yes') : own).map(p => text(p.programcode)).filter(Boolean))] : [];
    const values = Object.values(apps);
    return {
      _id: id, name: lead.name || '', email: lead.email || '', phone: lead.phone || '',
      counsellorname: text(lead.counsellorname), counselloremail: lower(lead.counselloremail),
      source: text(lead.source), publisher: text(lead.publisher), agentname: text(lead.agentname), pipeline: text(lead.pipeline),
      dateadded: lead.dateadded || lead.createdAt || null,
      codes, admittedcodes, apps,
      stages: { leads: true, started: values.length > 0, submitted: values.some(v => v.submitted), paid: values.some(v => v.paid), enrolled: values.some(v => v.enrolled), admitted }
    };
  });

  const capacityByCode = new Map(capacities.map(c => [text(c.programcode), Number(c.capacity)]));
  const programMap = new Map();
  for (const p of programs) programMap.set(text(p.programcode), { programcode: text(p.programcode), program: text(p.program) || text(p.programcode) });
  for (const c of capacities) if (!programMap.has(text(c.programcode))) programMap.set(text(c.programcode), { programcode: text(c.programcode), program: text(c.program) || text(c.programcode) });
  for (const r of rows) for (const code of r.codes) if (!programMap.has(code)) programMap.set(code, { programcode: code, program: programNames.get(code) || code });
  const programList = [...programMap.values()].filter(p => p.programcode)
    .map(p => ({ ...p, capacity: capacityByCode.has(p.programcode) ? capacityByCode.get(p.programcode) : null }))
    .sort((a, b) => a.program.localeCompare(b.program));

  const funnel = STAGES.map(s => ({ ...s, value: rows.filter(r => r.stages[s.key]).length }));
  return { year, stages: STAGES, funnel, leads: rows, programs: programList, unmatchedApplications };
}

module.exports = { STAGES, buildDashboard2 };
