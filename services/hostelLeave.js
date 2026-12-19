const hr = require('./hrManagement');
const reasons = ['Home visit','Medical','Family emergency','Personal','Academic / official duty','Other'];
const fields = { academicyear:'Academic year', institution:'Institution', program:'Program', programcode:'Program code', semester:'Semester', section:'Section', student:'Student', regno:'Enrollment no', email:'Email', buildingname:'Hostel building', block:'Block', floor:'Floor', roomno:'Room', roomtype:'Room type', reason:'Reason', status:'Status', workflowname:'Workflow', currentreviewer:'Current approver', destination:'Destination', contactphone:'Contact phone' };
function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value+'T00:00:00Z').toISOString().slice(0,10) !== value) throw Error('Select valid calendar dates');
  return value;
}
function form(body) {
  const from = hr.text(body.from), to = hr.text(body.to), reason = hr.text(body.reason), details = hr.text(body.details), destination = hr.text(body.destination), contactphone = hr.text(body.contactphone);
  if (from) day(from); if (to) day(to);
  if (from && to && from > to) throw Error('Leave end date must not be before start date');
  const days = from && to ? Math.round((Date.parse(to)-Date.parse(from))/86400000)+1 : 0;
  if (days > 366) throw Error('A leave application may cover at most 366 days');
  if (reason && !reasons.includes(reason) || details.length > 10000 || destination.length > 1000 || contactphone.length > 50) throw Error('Enter valid reason, details, destination and contact phone');
  if (body.submit === true && (!from || !to || !reason || !details)) throw Error('Select leave dates, a reason and enter leave details');
  return { from, to, days, reason, details, destination, contactphone };
}
function filters(body = {}) {
  if (!Array.isArray(body.filters || []) || (body.filters || []).length > 30) throw Error('Use at most 30 filters');
  const clauses = (body.filters || []).map(f => {
    if (!Object.hasOwn(fields, f.field) || !['in','contains','blank'].includes(f.operator)) throw Error('Invalid report filter');
    if (f.operator === 'blank') return { $or: [{ [f.field]: '' },{ [f.field]: null }] };
    if (!Array.isArray(f.values) || !f.values.length || f.values.length > 200 || f.values.some(v => typeof v !== 'string' || v.length > 1000)) throw Error('Enter valid filter values');
    return f.operator === 'in' ? { [f.field]: { $in: f.values } } : { [f.field]: { $regex: hr.escaped(f.values[0]), $options: 'i' } };
  });
  if (body.from || body.to) {
    if (body.from) day(body.from); if (body.to) day(body.to);
    if (body.from && body.to && body.from > body.to) throw Error('Filter start date must not be after end date');
    if (body.dateMode === 'leave') {
      if (body.from) clauses.push({ to: { $gte: body.from } });
      if (body.to) clauses.push({ from: { $lte: body.to } });
    } else if (!body.dateMode || body.dateMode === 'applied') clauses.push(hr.range(body));
    else throw Error('Invalid date filter');
  }
  return clauses.length ? { $and: clauses } : {};
}
function approval(row, actorid, decision) { return hr.approve({ ...row, employeeid: row.studentid }, actorid, decision); }
function summary(rows) {
  const count = field => { const map = new Map(); for (const row of rows) { const key = row[field] || '(Blank)'; map.set(key,(map.get(key)||0)+1); } return [...map].map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value); };
  return { total: rows.length, days: rows.reduce((sum,r)=>sum+Number(r.days||0),0), statuses: count('status'), programs: count('programcode'), reasons: count('reason'), buildings: count('buildingname') };
}
module.exports = { reasons, fields, day, form, filters, approval, summary, text: hr.text, route: hr.route };
