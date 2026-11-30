const timezone = 'Asia/Kolkata';
function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Select valid From and To dates');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Select valid From and To dates');
  return value;
}
function range(from, to) {
  validDay(from); validDay(to);
  if (from > to) throw new Error('From date must not be after To date');
  const months = [];
  let year = Number(from.slice(0, 4)), month = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  while (`${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}` <= end) {
    months.push(`${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}`);
    month++; if (month === 13) { year++; month = 1; }
  }
  return months;
}
const asDate = field => ({ $convert: { input: `$${field}`, to: 'date', onError: null, onNull: null } });
function pipeline(query, primary, fallback, from, to) {
  return [
    { $match: query },
    { $set: { reportDate: { $ifNull: [asDate(primary), asDate(fallback)] } } },
    { $set: { reportDay: { $dateToString: { date: '$reportDate', format: '%Y-%m-%d', timezone, onNull: null } } } },
    { $match: { reportDay: { $gte: from, $lte: to } } },
    { $group: { _id: { $dateToString: { date: '$reportDate', format: '%Y-%m', timezone } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ];
}
async function monthlyComparison({ Lead, Application, leadQuery, colid, year, from, to }) {
  const months = range(from, to);
  const [leads, applications] = await Promise.all([
    Lead.aggregate(pipeline(leadQuery, 'dateadded', 'createdAt', from, to)),
    Application.aggregate(pipeline({ colid, academicyear: year }, 'createdAt', 'dateofapplication', from, to))
  ]);
  const leadCounts = new Map(leads.map(row => [row._id, row.count])), applicationCounts = new Map(applications.map(row => [row._id, row.count]));
  const rows = months.map(month => ({ id: month, month, label: new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }), leads: leadCounts.get(month) || 0, applications: applicationCounts.get(month) || 0 }));
  const totalLeads = rows.reduce((sum, row) => sum + row.leads, 0), totalApplications = rows.reduce((sum, row) => sum + row.applications, 0);
  return { rows, from, to, timezone, academicyear: year, summary: { leads: totalLeads, applications: totalApplications, months: rows.length, averageLeads: rows.length ? Math.round(totalLeads / rows.length * 10) / 10 : 0, averageApplications: rows.length ? Math.round(totalApplications / rows.length * 10) / 10 : 0 } };
}
async function monthlyDetails({ Lead, Application, leadQuery, colid, year, from, to, month, kind }) {
  if (!['leads', 'applications'].includes(kind)) throw new Error('Select Leads or Applications');
  const months = range(from, to);
  if (month && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !months.includes(month))) throw new Error('Select a month within the loaded date range');
  const isLead = kind === 'leads';
  const stages = pipeline(isLead ? leadQuery : { colid, academicyear: year }, isLead ? 'dateadded' : 'createdAt', isLead ? 'createdAt' : 'dateofapplication', from, to).slice(0, 4);
  if (month) stages.push({ $match: { $expr: { $eq: [{ $dateToString: { date: '$reportDate', format: '%Y-%m', timezone } }, month] } } });
  const common = ['name', 'email', 'phone', 'academicyear', 'createdAt', 'reportDate'];
  const fields = isLead ? ['program', 'programcode', 'pipeline', 'source', 'admitted', 'counsellorname', 'counselloremail', 'dateadded'] : ['crmleadid', 'applicationid', 'applicationnumber', 'formid', 'programapplied', 'programcode', 'applicationstatus', 'enrollmentstatus', 'paymentstatus', 'paidamount', 'dateofapplication'];
  stages.push({ $project: Object.fromEntries([...common, ...fields].map(field => [field, 1])) }, { $sort: { reportDate: -1, _id: 1 } });
  const rows = await (isLead ? Lead : Application).aggregate(stages);
  if (!isLead) await linkApplicationLeads(Lead, colid, rows);
  return { rows, count: rows.length, kind, month: month || null, from, to, academicyear: year, timezone };
}
async function linkApplicationLeads(Lead, colid, rows, extraFields = []) {
  if (rows.length) {
    const ids = rows.map(row => row.crmleadid).filter(Boolean);
    const emails = [...new Set(rows.filter(row => !row.crmleadid).map(row => String(row.email || '').trim().toLowerCase()).filter(Boolean))];
    const clauses = [...(ids.length ? [{ _id: { $in: ids } }] : []), ...(emails.length ? [{ email: { $in: emails } }] : [])];
    const linked = clauses.length ? await Lead.find({ colid, $or: clauses }).select(['_id', 'name', 'email', ...extraFields].join(' ')).lean() : [];
    const byId = new Map(linked.map(lead => [String(lead._id), lead])), byEmail = new Map();
    linked.forEach(lead => {
      const email = String(lead.email || '').trim().toLowerCase();
      if (email) byEmail.set(email, byEmail.has(email) ? null : lead);
    });
    rows.forEach(row => {
      const match = row.crmleadid ? byId.get(String(row.crmleadid)) : byEmail.get(String(row.email || '').trim().toLowerCase());
      if (match) row.linkedlead = match;
    });
  }
  return rows;
}
module.exports = { monthlyComparison, monthlyDetails, range, pipeline, linkApplicationLeads };
