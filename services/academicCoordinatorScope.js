// Who may use Academic coordinator dashboard 2, and for which programs. A user with rows in Programwise access sees and
// changes only those programs (and semesters, when given). Role All or Sysadmin, and users without rows, see every program.
const mongoose = require('mongoose');
const Access = require('../Models/programwiseaccessds'), CourseMap = require('../Models/regulationcoursemapds'), Workload = require('../Models/workloadassignmentds');
const { canOpen } = require('./crm2PageAccess'), { text, key } = require('./onboardingRules');
const PAGE = '/academic-coordinator-dashboard-2';
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const { semKey } = require('./examConductRules'); // "1" and "Semester 1" are the same
async function scopeOf(a) {
  if (/^(all|sysadmin)$/i.test(text(a.role))) return null;
  const rows = await Access.find({ colid: a.colid, useremail: new RegExp(`^${escape(a.email)}$`, 'i') }).select('programcode semester').lean();
  return rows.length ? rows.map(r => ({ programcode: key(r.programcode), semester: key(r.semester) })) : null;
}
// The courses a teacher has in Workload assignment, for Faculty dashboard 3.
async function teachingOf(a) {
  const rows = await Workload.find({ colid: a.colid, facultyemail: new RegExp(`^${escape(a.email)}$`, 'i'), status: { $not: /^inactive$/i } }).select('academicyear regulation programcode subject semester coursecode').lean();
  return rows.map(r => ({ year: text(r.academicyear), academicyear: key(r.academicyear), regulation: key(r.regulation), programcode: key(r.programcode), subject: key(r.subject), semester: key(r.semester), coursecode: key(r.coursecode) }));
}
const inScope = (scope, r) => !scope || scope.some(s => s.programcode === key(r.programcode) && (!s.semester || r.semester === undefined || semKey(s.semester) === semKey(r.semester)) && ['academicyear', 'regulation', 'coursecode'].every(f => !s[f] || !text(r[f]) || s[f] === key(r[f])));
// The dashboard also opens the course and teacher editors of the Onboarding pages. Someone who has only the dashboard may
// use them for their own programs: every program named in the request, or behind an id in it, must be in scope.
async function mayUseEditor(a, page, req) {
  if (!['courses', 'teachers'].includes(page) || /\/move$/.test(req.path) || !await canOpen(a, [PAGE])) return false;
  const scope = await scopeOf(a); if (!scope || req.method === 'GET') return true;
  const b = req.body || {}, rows = [...(Array.isArray(b.rows) ? b.rows : [])].map(r => ({ programcode: r?.programcode, semester: text(r?.semester) || undefined }));
  if (b.course && typeof b.course === 'object' && !b.id) rows.push(b.course);
  const ids = v => (Array.isArray(v) ? v : [v]).filter(x => typeof x === 'string' && mongoose.isValidObjectId(x)), q = list => ({ colid: a.colid, _id: { $in: list } });
  const own = [...ids(b.id), ...ids(b.ids)], Model = page === 'courses' ? CourseMap : Workload;
  if (own.length) rows.push(...await Model.find(q(own)).select('programcode semester').lean());
  if (ids(b.courseids).length) rows.push(...await CourseMap.find(q(ids(b.courseids))).select('programcode semester').lean());
  return rows.every(r => inScope(scope, r));
}
module.exports = { PAGE, scopeOf, teachingOf, inScope, mayUseEditor };
