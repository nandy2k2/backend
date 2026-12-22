// Read helpers shared by Pre Exam Ayurveda, Ayurveda Post Exam and Ayurveda Marks. Every query is limited to the colid passed in.
const Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds'), User = require('../Models/user');
const R = require('./preExamAyurvedaRules');
const exact = s => new RegExp(`^${String(s ?? '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

// Courses of the exam with their regulation course map type and scheduled papers.
async function coursesOf(colid, exam) {
  const Map_ = require('../Models/regulationcoursemapds'), base = { colid, programcode: exact(exam.programcode), semester: exact(exam.semester) }, fields = 'course coursecode coursetype deliverytype';
  let mapped = await Map_.find({ ...base, academicyear: exact(exam.academicyear) }).select(fields).limit(2000).lean();
  if (!mapped.length) mapped = await Map_.find(base).select(fields).limit(2000).lean();
  const sched = await Sched.find({ colid, examid: String(exam._id) }).sort({ examdate: 1, examtime: 1 }).lean(), out = new Map();
  mapped.forEach(c => { const code = R.text(c.coursecode, 40), k = code.toLowerCase(); if (code && !out.has(k)) out.set(k, { course: R.text(c.course), coursecode: code, coursetype: c.coursetype || 'Theory', deliverytype: c.deliverytype || 'Compulsory', mapped: true, papers: [] }); });
  sched.forEach(s => { const k = s.coursecode.toLowerCase(); if (!out.has(k)) out.set(k, { course: s.course, coursecode: s.coursecode, coursetype: sched.filter(x => R.same(x.coursecode, s.coursecode)).every(x => x.type === 'Practical') ? 'Practical' : 'Theory', deliverytype: 'Compulsory', mapped: false, papers: [] }); out.get(k).papers.push({ type: s.type, examdate: s.examdate, examtime: s.examtime, examendtime: s.examendtime || '' }); });
  return [...out.values()].sort((a, b) => a.coursecode.localeCompare(b.coursecode));
}
async function rollWithPhotos(colid, exam) {
  const roll = await Roll.find({ colid, examid: String(exam._id) }).sort({ category: 1, regno: 1 }).lean();
  const users = await User.find({ colid, _id: { $in: roll.map(r => r.studentid) } }).select('photo email phone program section admissionyear rollno').lean();
  const byId = new Map(users.map(u => [String(u._id), u]));
  return roll.map(r => { const u = byId.get(r.studentid) || {}; return { ...r, _id: String(r._id), photo: u.photo || '', email: u.email || '', phone: u.phone || '', section: u.section || '', rollno: u.rollno || '' }; });
}
// Remedial students only sit the courses they failed.
const takes = (r, code) => r.category !== 'Remedial' || (r.courses || []).some(c => R.same(c.coursecode, code));
const bySeat = (a, b) => (a.seatno ? 0 : 1) - (b.seatno ? 0 : 1) || String(a.seatno || '').localeCompare(String(b.seatno || ''), undefined, { numeric: true }) || String(a.regno).localeCompare(String(b.regno));
const staffOf = colid => User.find({ colid, role: { $not: /^Student$/i }, isdisabled: { $not: /^yes$/i }, status: { $ne: 0 }, email: { $nin: [null, ''] } }).select('name email role department').sort({ name: 1 }).limit(5000).lean();
const institutionOf = async colid => { const i = await require('../Models/insdetails').findOne({ colid }).lean().catch(() => null); return { name: i?.institutionname || '', university: i?.university || '', logo: i?.logolink || '', address: i?.address || '' }; };
module.exports = { exact, coursesOf, rollWithPhotos, takes, bySeat, staffOf, institutionOf };
