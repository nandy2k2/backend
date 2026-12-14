const hr = require('./hrManagement');
const text = hr.text;
const contextFields = ['academicyear', 'regulation', 'programcode', 'type', 'subject', 'semester'];
const keyFields = [...contextFields, 'coursecode', 'coursetype'];
const fields = ['academicyear', 'regulation', 'programcode', 'semester', 'facultyname', 'facultyemail', 'facultydepartment', 'status', 'workflowname'];
function key(row) { return keyFields.map(f => text(row[f])).join('\u001f'); }
function chooseWorkflow(flows, context) {
  const matching = flows.filter(f => f.active === 'Yes' && (!f.academicyear || f.academicyear === context.academicyear) &&
    (!f.programcodes?.length || f.programcodes.includes(context.programcode)));
  const rank = f => (f.academicyear ? 2 : 0) + (f.programcodes?.length ? 1 : 0);
  matching.sort((a, b) => rank(b) - rank(a));
  if (matching.length > 1 && rank(matching[0]) === rank(matching[1])) throw Error('More than one equally specific active workload workflow matches. Ask an administrator to resolve the overlap.');
  return matching[0] || null;
}
function hours(v) {
  if (!['string', 'number'].includes(typeof v) || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 168) throw Error('Hours per week must be a number from 0 to 168');
  return Number(v);
}
function modules(value) {
  if (!Array.isArray(value) || value.length > 200 || value.some(v => typeof v !== 'string' || !v.trim() || v.length > 1000)) throw Error('Select valid syllabus modules');
  return [...new Set(value.map(v => v.trim()))];
}
function ready(row) {
  return row.status === 'Approved' && (row.approvalmode === 'Not required' ||
    row.approvalmode === 'Workflow' && row.levels?.length > 0 && row.levels.every((l, i) => row.history?.some(h =>
      h.event === 'Reviewed' && h.attempt === row.attempt && h.level === i + 1 && h.decision === 'Approved' && String(h.actorid) === String(l.userid))));
}
function filters(list = []) {
  if (!Array.isArray(list) || list.length > 30) throw Error('Invalid filters');
  const and = list.map(f => {
    if (!fields.includes(f.field) || !Array.isArray(f.values) || !f.values.length || f.values.length > 200 || f.values.some(v => typeof v !== 'string' || v.length > 1000)) throw Error('Invalid filter field or value');
    return { [f.field]: { $in: f.values } };
  });
  return and.length ? { $and: and } : {};
}
function payload(row, course, faculty, actor) {
  return { ...Object.fromEntries([...contextFields, 'program', 'course', 'coursecode', 'coursetype'].map(f => [f, course[f]])),
    modules: course.modules, module: course.modules.join(', '), hoursperweek: course.hoursperweek,
    facultyname: faculty.name, facultyemail: faculty.email, facultydepartment: faculty.department || '',
    status: 'Active', colid: row.colid, user: actor.email };
}
module.exports = { text, contextFields, keyFields, fields, key, chooseWorkflow, hours, modules, ready, filters, payload,
  route: hr.route, documents: hr.documents, comment: hr.comment,
  approve: (row, actorid, decision) => hr.approve({ ...row, employeeid: row.facultyid }, actorid, decision) };
