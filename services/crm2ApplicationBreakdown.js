const { range, pipeline, linkApplicationLeads } = require('./crm2MonthlyComparison');
const { metrics, isAttempted } = require('./crm2ApplicationMetrics');
const text = value => String(value ?? '').trim();
const emptyCounts = () => Object.fromEntries(Object.keys(metrics).map(key => [key, 0]));
const people = { counsellor: { name: 'counsellorname', email: 'counselloremail' }, agent: { name: 'agentname', email: 'agentemail' }, publisher: { name: 'publisher', email: 'publisheremail' } };
const groupKey = (row, dimension) => ['source', 'utmsource'].includes(dimension) ? `${dimension}:${text(row[dimension]).toLowerCase()}` : people[dimension] ? `${dimension}:${text(row[people[dimension].email]).toLowerCase()}` : dimension === 'form' ? `form:${text(row.formid)}` : text(row.programcode) ? `code:${text(row.programcode)}` : `name:${text(row.programapplied || row.program)}`;
const personLabel = (row, dimension) => {
  const { name, email } = people[dimension];
  return text(row[email]) ? `${text(row[name]) || text(row[email])}${text(row[name]) ? ` (${text(row[email])})` : ''}` : 'Unassigned';
};
function validate({ from, to, dimension }) {
  range(from, to);
  if (!['form', 'program', 'counsellor', 'agent', 'publisher', 'source', 'utmsource'].includes(dimension)) throw new Error('Select form or program report, counsellor, agent, publisher, source or UTM source report');
}
async function records({ Application, Lead, colid, year, from, to, dimension }) {
  const stages = pipeline({ colid, academicyear: year }, 'createdAt', 'dateofapplication', from, to).slice(0, 4);
  stages.push({ $project: Object.fromEntries(['name', 'email', 'phone', 'regno', 'crmleadid', 'academicyear', 'applicationid', 'applicationnumber', 'formid', 'programapplied', 'programcode', 'applicationstatus', 'enrollmentstatus', 'paymentstatus', 'paidamount', 'applicationfeeamount', 'paymentrefno', 'paymentdetails', 'createdAt', 'dateofapplication', 'reportDate'].map(field => [field, 1])) });
  const rows = await Application.aggregate(stages);
  if (['source', 'utmsource'].includes(dimension)) {
    await linkApplicationLeads(Lead, colid, rows, [dimension]);
    rows.forEach(row => { row[dimension] = text(row.linkedlead?.[dimension]); });
  } else if (people[dimension]) {
    const { name, email } = people[dimension];
    await linkApplicationLeads(Lead, colid, rows, [name, email]);
    rows.forEach(row => {
      row[email] = text(row.linkedlead?.[email]).toLowerCase();
      row[name] = text(row.linkedlead?.[name]);
    });
  }
  return rows;
}
function summarize(applications, masters, dimension) {
  const groups = new Map();
  for (const master of masters) {
    const normalized = { ...master, ...(['source', 'utmsource'].includes(dimension) ? { [dimension]: master.name } : {}), programapplied: master.program || master.name, ...(people[dimension] ? { [people[dimension].email]: text(master.email).toLowerCase(), [people[dimension].name]: master.name } : {}) };
    const id = groupKey(normalized, dimension);
    if (!groups.has(id)) groups.set(id, { id, label: ['source', 'utmsource'].includes(dimension) ? text(normalized[dimension]) || 'Unassigned' : people[dimension] ? personLabel(normalized, dimension) : dimension === 'form' ? master.title || master.formid || 'Unspecified form' : `${master.program || master.name || 'Unspecified program'}${master.programcode ? ` (${master.programcode})` : ''}`, formid: text(master.formid), programcode: text(master.programcode), counselloremail: normalized.counselloremail || '', agentemail: normalized.agentemail || '', publisheremail: normalized.publisheremail || '', source: normalized.source || '', utmsource: normalized.utmsource || '', ...emptyCounts() });
  }
  const summary = emptyCounts();
  applications.forEach(row => {
    const id = groupKey(row, dimension);
    if (!groups.has(id)) groups.set(id, { id, label: ['source', 'utmsource'].includes(dimension) ? text(row[dimension]) || 'Unassigned' : people[dimension] ? personLabel(row, dimension) : dimension === 'form' ? text(row.formid) || 'Unspecified form' : `${row.programapplied || 'Unspecified program'}${row.programcode ? ` (${row.programcode})` : ''}`, formid: text(row.formid), programcode: text(row.programcode), counselloremail: row.counselloremail || '', agentemail: row.agentemail || '', publisheremail: row.publisheremail || '', source: row.source || '', utmsource: row.utmsource || '', ...emptyCounts() });
    const group = groups.get(id);
    for (const [key, matches] of Object.entries(metrics)) if (matches(row)) { group[key]++; summary[key]++; }
  });
  return { rows: [...groups.values()].sort((a,b) => b.total - a.total || a.label.localeCompare(b.label)), summary };
}
async function applicationBreakdown(params) {
  validate(params);
  const { Form, Program, User, Agent, Publisher, Source, UtmSource, colid, year, dimension } = params;
  const masterQuery = dimension === 'utmsource' ? UtmSource.find({ colid }).select('name').lean() : dimension === 'source' ? Source.find({ colid }).select('name').lean() : dimension === 'publisher' ? Publisher.find({ colid }).select('name email').lean() : dimension === 'agent' ? Agent.find({ colid }).select('name email').lean() : dimension === 'counsellor' ? User.find({ colid, role: /^counsel+or$/i }).select('name email').lean() : dimension === 'form' ? Form.find({ colid }).select('formid title').lean() : Program.find({ colid, year }).select('program name programcode').lean();
  const [applications, masters] = await Promise.all([records(params), masterQuery]);
  return { ...summarize(applications, masters, dimension), dimension, from: params.from, to: params.to, academicyear: year, timezone: 'Asia/Kolkata' };
}
async function applicationBreakdownDetails(params) {
  validate(params);
  const metric = params.metric || 'total';
  if (!Object.prototype.hasOwnProperty.call(metrics, metric)) throw new Error('Invalid application metric');
  if (params.group !== undefined && typeof params.group !== 'string') throw new Error('Invalid report group');
  const applications = await records(params);
  const rows = applications.filter(row => (!params.group || groupKey(row, params.dimension) === params.group) && metrics[metric](row)).map(row => {
    const { paymentdetails, ...safe } = row;
    return { ...safe, paymentattempt: isAttempted(row) ? 'Initiated' : 'Not initiated' };
  });
  if (!people[params.dimension] && !['source', 'utmsource'].includes(params.dimension)) await linkApplicationLeads(params.Lead, params.colid, rows);
  return { rows, count: rows.length, from: params.from, to: params.to, academicyear: params.year };
}
module.exports = { applicationBreakdown, applicationBreakdownDetails, summarize };
