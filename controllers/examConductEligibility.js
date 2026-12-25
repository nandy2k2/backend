// Exam conduct dashboard: class attendance and admit card eligibility. Added to the router of examConductDashboard.js.
// Attendance is read from the class attendance records. The decision is kept in the exam roll (admitcardeligible), which admit cards and room allocation already use.
const Roll = require('../Models/conductexamrollds'), Attendance = require('../Models/neplmsattendanceds'), Pay = require('./examPaymentStatus');
const { text, key, exact, fail, plural, invalid, run } = require('../services/staffGuard'), R = require('../services/examConductRules'), E = require('../services/examConductEligibility');
const keyOf = r => R.rollKey({ ...r, examcode: r.exam.examcode }), FIELDS = 'regno student email section program programcode semester exam examcode course coursecode attended admitcardeligible attendancepercent eligibilityreason eligibilityat';

module.exports = (router, { picked, grid, payments, entriesOf, write }) => {
  // One line for each student and course. Regular and supplementary attendance of one class count once: present in either is present.
  async function attendance(a, s, rows) {
    const list = f => [...new Map(rows.map(r => [key(r[f]), r[f]])).values()].map(exact), q = { colid: a.colid, academicyear: s.academicyear, programcode: { $in: list('programcode') } }; if (rows.length <= 400) q.coursecode = { $in: list('coursecode') };
    const who = { regno: '$regno', programcode: '$programcode', semester: '$semester', coursecode: '$coursecode' }, back = Object.fromEntries(Object.keys(who).map(k => [k, `$_id.${k}`]));
    const l = await Attendance.aggregate([{ $match: q }, { $group: { _id: { ...who, at: { $ifNull: ['$classid', { $concat: [{ $ifNull: ['$classdate', ''] }, '|', { $ifNull: ['$classtime', ''] }] }] } }, present: { $max: '$attendance' } } }, { $group: { _id: back, held: { $sum: 1 }, present: { $sum: '$present' } } }]).allowDiskUse(true);
    return E.attendanceMap(l.map(x => ({ ...x._id, held: x.held, present: x.present })));
  }
  router.get('/attendance', run(async (req, a) => {
    const minimum = E.minimumOf(req.query.minimum); if (minimum === null) invalid({ minimum: 'Enter 1 to 100' }); const { s, rows } = await grid(a, req.query), use = rows.filter(r => r.exam.examcode && r.roll.count); if (!use.length) return { minimum, rows: [] };
    const [entries, map] = await Promise.all([entriesOf(a, s, use, 'regno examcode programcode semester coursecode attendancepercent', 300000), attendance(a, s, use)]), m = E.byCourse(entries, map, minimum);
    return { minimum, rows: use.map(r => ({ id: r.id, ...(m.get(keyOf(r)) || { n: 0, known: 0, sum: 0, below: 0 }) })) };
  }));
  router.post('/eligibility/open', run(async (req, a) => {
    const { s, list } = await picked(a, req.body || {}), use = list.filter(r => r.roll.count); if (!use.length) throw fail('No student is on the exam roll of these courses yet. Post the students first.');
    const [entries, map, paid] = await Promise.all([entriesOf(a, s, use, FIELDS), attendance(a, s, use), payments(a, s, use)]), fee = new Map(paid.map(p => [`${key(p.examcode)}|${key(p.regno)}`, p])), free = new Set(use.filter(r => r.fees.state === 'na').map(r => key(r.exam.examcode)));
    return { rows: entries.map(e => { const p = fee.get(`${key(e.examcode)}|${key(e.regno)}`), none = free.has(key(e.examcode)); return { id: e.id, ...Object.fromEntries(['regno', 'student', 'email', 'section', 'program', 'programcode', 'semester', 'exam', 'examcode', 'course', 'coursecode'].map(f => [f, text(e[f])])), semkey: e.semkey, ...E.figure(e, map), fee: none ? 'nofee' : p ? Pay.bucket(p.status) : 'unpaid', feestatus: none ? 'Not needed' : p?.status || 'Not found', eligible: e.admitcardeligible === 'No' ? 'No' : 'Yes', reason: text(e.eligibilityreason), checked: !!e.eligibilityat, locked: e.attended === 'Yes' }; }) };
  }));
  router.post('/eligibility/save', run(async (req, a) => {
    const b = req.body || {}, given = Array.isArray(b.rows) ? b.rows.filter(x => x && typeof x === 'object') : []; if (!given.length || given.length > 40000) throw fail('Nothing has changed');
    const { s, list } = await picked(a, b), entries = await entriesOf(a, s, list, FIELDS), { errors, set } = E.cleanChanges(given, entries); invalid(errors); if (!set.length) throw fail('Nothing has changed');
    const now = new Date(); await write(Roll, set.map(x => ({ updateOne: { filter: { _id: x.id, colid: a.colid }, update: { $set: { ...x.put, ...(x.decided ? { eligibilityat: now } : {}), ...(x.put.admitcardeligible === 'No' ? { campus: '', building: '', examroom: '', roomseat: '' } : {}), user: a.email }, ...(Object.keys(x.unset).length ? { $unset: x.unset } : {}) } } })));
    const yes = set.filter(x => x.put.admitcardeligible === 'Yes').length, no = set.filter(x => x.put.admitcardeligible === 'No').length, rest = set.length - yes - no; return { message: `Saved: ${[yes && `${plural(yes, 'entry', 'entries')} eligible`, no && `${no} not eligible`, rest && `attendance of ${plural(rest, 'entry', 'entries')}`].filter(Boolean).join(', ')}` };
  }));
};
