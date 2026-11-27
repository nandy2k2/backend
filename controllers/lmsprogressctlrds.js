const Program = require('../Models/mprograms');
const Workload = require('../Models/workloadassignmentds');
const Timetable = require('../Models/neplmstimetableds');
const Course = require('../Models/regulationcoursemapds');
const User = require('../Models/user');
const Institution = require('../Models/insdetails');
const text = v => String(v ?? '').trim();
const unique = rows => [...new Set(rows.map(text).filter(Boolean))];
const scope = req => {
  const colid = Number(req.query.colid);
  if (!Number.isFinite(colid) || colid <= 0) throw Error('Institution is required');
  return { colid };
};
exports.options = async (req, res) => {
  try {
    const q = scope(req);
    const lists = await Promise.all([Program.distinct('year', q), Workload.distinct('academicyear', q), Timetable.distinct('academicyear', q)]);
    res.json({ academicyears: unique(lists.flat()).sort().reverse() });
  } catch (e) { res.status(400).json({ message: e.message }); }
};
exports.report = async (req, res) => {
  try {
    const q = scope(req), year = text(req.query.academicyear);
    if (!year) throw Error('Select academic year');
    const context = { ...q, academicyear: year };
    const [programs, workloads, timetable, courses, faculty, institution] = await Promise.all([
      Program.find({ ...q, year }).select('program programcode institution department').lean(),
      Workload.find({ ...context, status: { $ne: 'Inactive' } }).select('program programcode regulation semester course coursecode facultyname facultyemail hoursperweek').lean(),
      Timetable.find({ ...context, status: { $ne: 'Inactive' } }).select('program programcode regulation semester course coursecode facultyemail').lean(),
      Course.find(context).select('program programcode regulation semester course coursecode').lean(),
      User.find({ ...q, role: /^faculty$/i }).select('name email department').lean(),
      Institution.findOne(q).lean()
    ]);
    const groups = new Map();
    for (const row of [...courses, ...workloads, ...timetable]) {
      const key = JSON.stringify([text(row.programcode), text(row.semester)]);
      if (!groups.has(key)) groups.set(key, { program: row.program, programcode: row.programcode, semester: text(row.semester) || 'Not specified' });
    }
    for (const p of programs) if (![...groups.values()].some(g => g.programcode === p.programcode)) groups.set(JSON.stringify([p.programcode, '']), { ...p, semester: 'Not configured' });
    const facultyEmails = unique(faculty.map(f => text(f.email).toLowerCase()));
    const details = [...groups.values()].map(g => {
      const match = r => text(r.programcode) === text(g.programcode) && (text(r.semester) || 'Not specified') === g.semester;
      const w = workloads.filter(match), t = timetable.filter(match), c = courses.filter(match);
      const courseKeys = rows => unique(rows.map(r => JSON.stringify([text(r.regulation), text(r.coursecode)])));
      const assigned = unique(w.map(r => text(r.facultyemail).toLowerCase()));
      return { ...g, courses: courseKeys(c).length, workload: w.length, workloadCourses: courseKeys(w).length, assignedFaculty: assigned.length,
        unassignedFaculty: facultyEmails.filter(email => !assigned.includes(email)).length,
        hours: w.reduce((n, r) => n + (Number(r.hoursperweek) || 0), 0), timetable: t.length, scheduledCourses: courseKeys(t).length,
        missingCourses: courseKeys(c).filter(k => !courseKeys(t).includes(k)).length };
    }).sort((a,b) => text(a.program).localeCompare(text(b.program)) || a.semester.localeCompare(b.semester, undefined, { numeric: true }));
    res.json({ institution, programs, details, faculty, workloads, summary: { programs: unique(programs.map(p => p.programcode)).length, workload: workloads.length, assignedFaculty: unique(workloads.map(w => text(w.facultyemail).toLowerCase())).length,
      unassignedFaculty: facultyEmails.filter(email => !workloads.some(w => text(w.facultyemail).toLowerCase() === email)).length,
      timetable: timetable.length, scheduledPrograms: unique(timetable.map(t => t.programcode)).length } });
  } catch (e) { res.status(400).json({ message: e.message }); }
};
