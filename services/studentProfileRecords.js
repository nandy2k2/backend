// Adds data and documents to the student profile of Academic coordinator dashboard 2. New sections are kept in their own
// modules (Models/studentprofilerecordds.js). Entries of the older sections go to the same records the profile already
// reads, so they also show on the pages those records come from. Documents are stored privately in AWS.
const { Records, File } = require('../Models/studentprofilerecordds'), User = require('../Models/user'), CourseMap = require('../Models/regulationcoursemapds'), Application = require('../Models/admissionapplicationdynamic');
const { Lead, masterModels } = require('../Models/crm2ds'), { Task, Note } = require('../Models/crm2leadrecordsds');
const M = n => require(`../Models/${n}`), Marks2 = M('examinationmodel2marksds'), Viva = M('examinationmodel2vivamarksds'), Academic = M('studentacademicactivityds'), Activity = M('studentactivityds'), Session = M('mentoringsessionds'), Visit = M('mentoringhomevisitds');
const Forms = require('./studentProfileForms'), P = require('./studentProfile'), Store = require('./studentRecordStore'), Applicant = require('./crm2ApplicationLead'), masters = require('./studentMasters'), files = require('./examFileStore'), D = require('./onboardingDesk');
const { locked } = require('./ledgerFromStructure'), { inScope } = require('./academicCoordinatorScope'), { text, key, exact, uniq, fail } = require('./staffGuard'), { KINDS } = Forms;
const BASIC = 'colid name email phone regno rollno academicyear regulation institution department program programcode semester section abcid biometricid admissionapplicationid', GONE = 'This record was not found. Refresh the page.', MAXFILES = 5, MAXSIZE = 15 * 1024 * 1024, TYPES = /\.(pdf|jpe?g|png|docx?|xlsx?|pptx?)$/i;
const stop = Store.stop, by = a => ({ user: a.email, username: text(a.name) || a.email }), round = n => Math.round(n * 100) / 100, percent = (x, of) => (of ? round(x / of * 100) : 0);
const isNew = kind => Object.hasOwn(KINDS, kind) && !KINDS[kind].old, kindOf = v => { if (typeof v !== 'string' || !Object.hasOwn(KINDS, v)) throw fail('Unknown section', 404); return v; };
const studentOf = async (a, id) => { const u = await User.findOne({ _id: id, colid: a.colid, ...Store.ROLE }).select(BASIC).lean(); if (!u || !inScope(a.scope, u)) throw fail('Student not found, or outside the programs you can see', 404); return u; };
const awsReady = async colid => files.usable(await files.deps.config(colid)), needAws = async colid => { if (!await awsReady(colid)) throw fail('Document upload needs AWS. Add a default AWS configuration for this institution in Aws configuration.', 409, { files: 'AWS is not configured for this institution' }); };

/* ---------- lists for the dropdowns ---------- */
const common = async colid => { const [m, sources] = await Promise.all([masters.load(colid), masterModels.source.find({ colid, status: { $ne: 'Inactive' } }).distinct('name')]); return { years: m.academicyears, programs: m.programs, sources: uniq(sources) }; };
// CRM 2 leads of the student. A lead of another person with the same phone is left out.
const leadsOf = async (colid, u) => { const or = [...P.contactQuery(u), ...(text(u.regno) ? [{ regno: text(u.regno) }] : [])]; return or.length ? (await Lead.find({ colid, $or: or }).select('name email phone regno academicyear programsinterested counselloremail pipeline').limit(20).lean()).filter(l => !P.isOther(u, l)) : []; };
const coursesOf = async (colid, u) => (text(u.programcode) ? CourseMap.find({ colid, programcode: exact(u.programcode), status: { $not: /^inactive$/i } }).select('academicyear regulation program programcode semester course coursecode credit').limit(5000).lean() : []);
const courseList = rows => [...new Map(rows.map(c => [key(c.coursecode), { value: c.coursecode, label: `${c.course} (${c.coursecode}), semester ${c.semester}` }])).values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
async function options(a, id) {
  const u = await studentOf(a, id), [base, leads, courses, aws] = await Promise.all([common(a.colid), leadsOf(a.colid, u), coursesOf(a.colid, u), awsReady(a.colid)]);
  return { aws, years: base.years, programs: base.programs.map(p => ({ value: p.label, label: `${p.program} (${p.programcode})` })), sources: base.sources, leads: leads.map(l => ({ value: String(l._id), label: `${l.name}, ${l.phone}` })), courses: courseList(courses), academicyear: text(u.academicyear), program: base.programs.find(p => key(p.programcode) === key(u.programcode))?.label || '' };
}

/* ---------- entries of the older sections ---------- */
const fromList = (e, f, v, list, label) => { const hit = list.find(x => key(x) === key(v)); if (v && !hit) e[f] = `Choose the ${label} from the list`; return hit || ''; };
const place = u => Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(f => [f, text(u[f])]));
const needReg = (u, e) => { if (!text(u.regno)) e.student = 'This student has no reg no. Add it first.'; };
// Each entry returns the errors and a write(). ctx holds the lists, so an upload reads them once.
const OLD = {
  async publication(a, u, v, e) { needReg(u, e); if (await Academic.exists({ colid: a.colid, regno: exact(u.regno), title: exact(v.title), activitytype: v.activitytype })) e.title = 'This is already added for the student'; return () => Academic.create({ colid: a.colid, ...place(u), ...v, institution: text(u.institution), department: text(u.department), student: text(u.name), regno: text(u.regno), studentemail: text(u.email), status: 'Active', name: text(a.name), user: a.email }); },
  async studentactivity(a, u, v, e) { needReg(u, e); if (await Activity.exists({ colid: a.colid, regno: exact(u.regno), activitytype: exact(v.activitytype), activitydate: v.activitydate })) e.activitytype = 'This activity is already added for that date'; return () => Activity.create({ colid: a.colid, ...place(u), ...v, studentid: String(u._id), student: text(u.name) || text(u.regno), regno: text(u.regno), email: text(u.email), phone: text(u.phone), status: 'Active', user: a.email }); },
  async mentoring(a, u, { type, ...v }, e) { needReg(u, e); const Model = type === 'Home visit' ? Visit : Session; if (await Model.exists({ colid: a.colid, regno: exact(u.regno), activity: exact(v.activity), activitydate: v.activitydate })) e.activity = 'This topic is already recorded for that date'; return () => Model.create({ colid: a.colid, academicyear: text(u.academicyear), ...v, faculty: text(a.name) || a.email, facultyemail: a.email, student: text(u.name), regno: text(u.regno), status: 'Active', user: a.email }); },
  async lead(a, u, v, e, ctx) {
    const year = fromList(e, 'academicyear', v.academicyear, ctx.years, 'academic year'), p = ctx.programs.find(x => [x.label, x.programcode].some(y => key(y) === key(v.program))); if (!p) e.program = 'Choose the program from Program master'; const source = fromList(e, 'source', v.source, ctx.sources, 'source');
    const bad = Applicant.contactProblem(u); if (bad) e.student = `${bad} in the student record. Correct it in Personal details first.`;
    else { const email = key(u.email), old = await Lead.findOne({ colid: a.colid, $or: [{ emailkey: email }, { phonekey: { $in: Applicant.phoneKeys(u.phone) } }] }).select('name').lean(); if (old) e.student = `The lead ${text(old.name)} already has this email or phone. Add a follow up to it instead.`; }
    return async () => { const program = { academicyear: year, program: p.program, programcode: p.programcode }, l = (await Lead.create({ colid: a.colid, name: text(u.name), email: key(u.email), phone: text(u.phone), emailkey: key(u.email), phonekey: String(u.phone).replace(/\D/g, ''), academicyear: year, source: source || undefined, addedby: 'Student profile', user: a.email, createdby: a.email, dateadded: new Date(), active: 'Yes', admitted: 'No', crm2profileversion: 2, programsinterested: [{ ...program, priority: 1 }] })).toObject();
      await Applicant.addProgram(l, program, a.email).catch(x => console.error('Student profile: lead program', x)); if (v.note) await Note.create({ colid: a.colid, academicyear: year, leadid: l._id, lead: l.name, leademail: l.email, leadphone: l.phone, note: v.note, createdby: a.email, updatedby: a.email }); return l; };
  },
  async leadnote(a, u, v, e) {
    const list = await leadsOf(a.colid, u), l = v.leadid ? list.find(x => String(x._id) === v.leadid) : list.length === 1 ? list[0] : null; if (!list.length) e.student = 'This student has no lead in CRM 2. Add the lead first.'; else if (!l) e.leadid = 'Choose the lead';
    return () => { const base = { colid: a.colid, academicyear: text(l.academicyear), leadid: l._id, lead: l.name, leademail: l.email, leadphone: l.phone, createdby: a.email, updatedby: a.email }; return v.type === 'Task' ? Task.create({ ...base, task: v.details, duedate: new Date(`${v.duedate}T00:00:00.000Z`), status: 'Open' }) : Note.create({ ...base, note: v.details }); };
  },
  async application(a, u, { program, ...v }, e, ctx) {
    v.academicyear = fromList(e, 'academicyear', v.academicyear, ctx.years, 'academic year'); const p = ctx.programs.find(x => [x.label, x.programcode].some(y => key(y) === key(program))); if (!p) e.program = 'Choose the program from Program master';
    const bad = Applicant.contactProblem(u); if (bad) e.student = `${bad} in the student record. Correct it in Personal details first.`; const email = key(u.email), lead = bad ? null : (await leadsOf(a.colid, u))[0];
    if (!bad) { const mine = { $or: [{ email: exact(email) }, { phone: text(u.phone) }] }; if (p && await Application.exists({ colid: a.colid, ...mine, academicyear: v.academicyear, programcode: exact(p.programcode) })) e.program = 'An application for this program and academic year is already there'; else if (!lead && await Application.exists({ colid: a.colid, ...mine, crmleadid: null })) e.student = 'The student already has an application without a lead. Add the lead first, then another application.'; }
    return () => Application.create({ colid: a.colid, formid: 'default', name: text(u.name), email, phone: text(u.phone), regno: text(u.regno), programapplied: p.program, programcode: p.programcode, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== '')), ...(v.marks_10 !== null ? { marks_type_10th: 'Percentage' } : {}), ...(v.marks_12 !== null ? { marks_type_12th: 'Percentage' } : {}), ...(lead ? { crmleadid: lead._id } : {}) });
  },
  async marks(a, u, { coursecode, ...v }, e, ctx) {
    needReg(u, e); v.academicyear = fromList(e, 'academicyear', v.academicyear, ctx.years, 'academic year'); v.attempt ||= 1;
    const k = key(u.programcode); if (!ctx.courses.has(k)) ctx.courses.set(k, coursesOf(a.colid, u)); const all = (await ctx.courses.get(k)).filter(c => key(c.coursecode) === key(coursecode)), score = c => (key(c.academicyear) === key(v.academicyear) ? 2 : 0) + (key(c.regulation) === key(u.regulation) ? 1 : 0), c = [...all].sort((x, y) => score(y) - score(x))[0]; if (!c) e.coursecode = `${coursecode} is not a course of ${text(u.programcode) || 'this program'} in the regulation course map`;
    const viva = v.vivatotal !== null, Model = viva ? Viva : Marks2; if (c && await Model.exists({ colid: a.colid, academicyear: v.academicyear, examcode: exact(v.examcode), programcode: exact(c.programcode), semester: text(c.semester), coursecode: exact(c.coursecode), regno: exact(u.regno), attempt: v.attempt })) e.coursecode = 'Marks of this course, exam and attempt are already entered';
    return () => { const n = f => v[f] || 0, got = n('theoryobtained') + n('practicalmarks') + n('vivaobtained'), of = n('theorymarks') + n('practicaltotal') + n('vivatotal'), credit = Number(c.credit) || 0, point = n('overallgradepoint');
      return Model.create({ colid: a.colid, academicyear: v.academicyear, regulation: text(c.regulation), exam: v.exam, examcode: v.examcode, program: text(c.program), programcode: text(c.programcode), semester: text(c.semester), course: text(c.course), coursecode: text(c.coursecode), credit, student: text(u.name), regno: text(u.regno), abcid: text(u.abcid), theorymarks: n('theorymarks'), theoryobtained: n('theoryobtained'), theorypercentage: percent(n('theoryobtained'), n('theorymarks')), practicalmarks: n('practicalmarks'), practicaltotal: n('practicaltotal'), practicalpercentage: percent(n('practicalmarks'), n('practicaltotal')), ...(viva ? { vivaobtained: n('vivaobtained'), vivatotal: n('vivatotal'), vivapercentage: percent(n('vivaobtained'), n('vivatotal')) } : {}), overallobtained: got, overalltotalmarks: of, overallpercentage: percent(got, of), overallgrade: v.overallgrade, overallgradepoint: point, gpa: round(credit * point), status: v.status, type: v.type, attempt: v.attempt, examdate: v.examdate, user: a.email }); };
  }
};
const contextOf = async a => ({ ...await common(a.colid), courses: new Map() });

/* ---------- one record ---------- */
// Checks one entry. Returns its errors and, when there are none, how to save it.
async function prepare(a, kind, u, input, ctx, old) {
  const { value, errors } = Forms.clean(kind, input); if (Object.keys(errors).length) return { value, errors };
  if (!isNew(kind)) return { value, errors, write: await OLD[kind](a, u, value, errors, ctx) };
  const Model = Records[kind], id = String(u._id), uniquekey = Forms.uniqueOf(kind, value, id), rest = old ? { _id: { $ne: old._id } } : {}, first = KINDS[kind].unique[0], words = KINDS[kind].unique.map(f => KINDS[kind].fields.find(x => x.key === f).label.toLowerCase());
  if (await Model.exists({ colid: a.colid, uniquekey, ...rest })) errors[first] = `Already added for this student with the same ${words.join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
  else if (KINDS[kind].overlap) { const bad = Forms.clash(kind, value, await Model.find({ colid: a.colid, studentid: id, ...rest }).limit(500).lean()); if (bad) errors.startdate = bad; }
  const row = { ...value, uniquekey, studentid: id, student: text(u.name), regno: text(u.regno), ...by(a) };
  return { value, errors, write: () => (old ? Model.findOneAndUpdate({ _id: old._id, colid: a.colid }, { $set: row }, { new: true, runValidators: true }) : Model.create({ colid: a.colid, ...row })) };
}
// The files are read and checked before anything is stored.
function readFiles(list) {
  if (list.length > MAXFILES) throw fail(`Add at most ${MAXFILES} files at a time`, 400, { files: `Add at most ${MAXFILES} files at a time` }); const seen = new Set();
  return list.map(raw => { const f = D.file(raw), m = f.error || (!TYPES.test(f.name) ? `${f.name}: use PDF, JPG, PNG, Word, Excel or PowerPoint` : f.data.length > MAXSIZE ? `${f.name} is larger than 15 MB` : seen.has(key(f.name)) ? `${f.name} is chosen twice` : ''); if (m) throw fail(m, 400, { files: m }); seen.add(key(f.name)); return f; });
}
const drop = async (colid, places) => { for (const p of places) await files.remove({ colid, ...p }).catch(() => {}); };
async function storeFiles(a, list) { const places = []; try { for (const f of list) places.push(await files.put(a.colid, f, 'student-profile')); } catch (e) { await drop(a.colid, places); throw e; } return places; }
const fileRows = (a, u, list, places, x) => list.map((f, i) => ({ colid: a.colid, studentid: String(u._id), student: text(u.name), regno: text(u.regno), section: x.section, recordid: x.recordid || '', recordname: x.recordname || '', title: x.title || f.name.replace(/\.[^.]+$/, ''), filename: f.name, mime: f.mime, size: f.data.length, ...places[i], data: undefined, ...by(a) }));
async function save(a, body, raw) {
  const kind = kindOf(body.kind), u = await studentOf(a, body.studentid), list = readFiles(raw), ctx = isNew(kind) ? null : await contextOf(a); let old = null;
  if (body.id) { if (!isNew(kind)) throw fail('Change this record on the page it comes from'); old = await Records[kind].findOne({ _id: body.id, colid: a.colid, studentid: String(u._id) }).lean(); if (!old) throw fail(GONE, 404); }
  const first = await prepare(a, kind, u, body.values, ctx, old); stop(first.errors); if (list.length) await needAws(a.colid); const places = await storeFiles(a, list); let record;
  try { record = await locked(`${a.colid}|studentprofile|${u._id}`, async () => { const p = await prepare(a, kind, u, body.values, ctx, old); stop(p.errors); const r = await p.write(); if (!r) throw fail(GONE, 404); return r; }); } catch (e) { await drop(a.colid, places); throw e.code === 11000 ? fail('This is already added', 409) : e; }
  const name = Forms.nameOf(kind, first.value), section = KINDS[kind].section || kind, recordid = String(record._id); let lost = '';
  if (old && name !== Forms.nameOf(kind, old)) await File.updateMany({ colid: a.colid, recordid }, { $set: { recordname: name } });
  if (list.length) try { await File.insertMany(fileRows(a, u, list, places, { section, recordid, recordname: name })); } catch (e) { console.error('Student profile files', e); await drop(a.colid, places); lost = ' The documents could not be saved. Add them again.'; }
  return { message: `${KINDS[kind].title} ${old ? 'updated' : 'added'}${list.length && !lost ? ` with ${list.length} ${list.length === 1 ? 'document' : 'documents'}` : ''}.${lost}`, id: recordid };
}
async function remove(a, body) {
  const kind = kindOf(body.kind); if (!isNew(kind)) throw fail('Delete this record on the page it comes from'); const u = await studentOf(a, body.studentid), r = await Records[kind].findOneAndDelete({ _id: body.id, colid: a.colid, studentid: String(u._id) }).lean(); if (!r) throw fail(GONE, 404);
  const q = { colid: a.colid, studentid: String(u._id), section: kind, recordid: String(r._id) }, own = await File.find(q).lean(); await File.deleteMany(q); await drop(a.colid, own); return { message: `${KINDS[kind].title} deleted` };
}

/* ---------- documents ---------- */
const SECTIONS = new Set(['documents', 'leads', 'applications', 'marks', 'publications', 'activities', 'mentoring', 'ids', ...Forms.NEW]);
async function addFiles(a, body, raw) {
  const u = await studentOf(a, body.studentid), section = text(body.section), e = {}; if (!SECTIONS.has(section)) throw fail('Unknown section', 404); const title = text(body.title); if (title.length > 150) e.title = 'Use at most 150 letters'; if (!raw.length) e.files = 'Choose a file'; stop(e);
  let recordid = '', recordname = ''; if (text(body.recordid)) { if (!isNew(section)) { recordid = text(body.recordid).slice(0, 60); recordname = text(body.recordname).slice(0, 200); } else { const r = await Records[section].findOne({ _id: body.recordid, colid: a.colid, studentid: String(u._id) }).lean(); if (!r) throw fail(GONE, 404); recordid = String(r._id); recordname = Forms.nameOf(section, r); } }
  const list = readFiles(raw), names = (await File.find({ colid: a.colid, studentid: String(u._id), section, recordid }).select('filename').lean()).map(f => key(f.filename)), again = list.find(f => names.includes(key(f.name))); if (again) stop({ files: `${again.name} is already uploaded here` });
  await needAws(a.colid); const places = await storeFiles(a, list); try { await File.insertMany(fileRows(a, u, list, places, { section, recordid, recordname, title: title && list.length > 1 ? '' : title })); } catch (x) { await drop(a.colid, places); throw x; } return { message: `${list.length} ${list.length === 1 ? 'document' : 'documents'} uploaded` };
}
const fileOf = async (a, id) => { const f = await File.findOne({ _id: id, colid: a.colid }).lean(); if (!f) throw fail('This document was not found. Refresh the page.', 404); await studentOf(a, f.studentid); return f; };
const removeFile = async (a, id) => { const f = await fileOf(a, id); await File.deleteOne({ _id: f._id, colid: a.colid }); await drop(a.colid, [f]); return { message: `${f.filename} deleted` }; };
const openFile = async (a, id) => { const f = await fileOf(a, id); return { f, data: await files.get(f) }; };

/* ---------- personal details, ABC ID and biometric ID: the student's own user record ---------- */
const HIDDEN = ['aadhar', 'pan'];
async function details(a, id) {
  const u = await studentOf(a, id), [full, lists] = await Promise.all([Store.pupil(a, u._id), Store.listsOf(a.colid)]), S = require('./studentRecord');
  return { name: text(u.name), programs: lists.programs, sections: lists.sections, groups: S.profile(full, lists).map(g => ({ ...g, fields: g.fields.map(f => (HIDDEN.includes(f.key) && f.value ? { ...f, value: P.mask(f.value) } : f)) })) };
}
async function saveDetails(a, body) {
  const u = await studentOf(a, body.studentid), input = body.values && typeof body.values === 'object' && !Array.isArray(body.values) ? body.values : {}; if ('email' in input) stop({ email: 'The email is the login of the student and cannot be changed here' });
  // A hidden number that comes back as it was shown was not changed.
  const values = now => Object.fromEntries(Object.entries(input).filter(([k, v]) => !(HIDDEN.includes(k) && text(v) && text(v) === P.mask(now[k]))));
  const allow = (was, now) => { if (!inScope(a.scope, now)) stop({ program: 'You can only choose a program and semester given to you in Programwise access' }); };
  const { r } = await Store.change(a, u._id, values, await Store.listsOf(a.colid), false, allow); return { message: r.changed.length ? `${r.changed.length} ${r.changed.length === 1 ? 'detail' : 'details'} saved` : 'Nothing was changed' };
}
async function saveIds(a, body) {
  const u = await studentOf(a, body.studentid), abcid = text(body.abcid).replace(/[\s-]/g, ''), biometricid = text(body.biometricid), e = {}; if (abcid && !/^\d{12}$/.test(abcid) && abcid !== text(u.abcid)) e.abcid = 'Enter 12 digits'; if (biometricid.length > 200 || /[<>]/.test(biometricid)) e.biometricid = 'Enter a valid biometric ID'; stop(e);
  return locked(`${a.colid}|studentprofile`, async () => {
    for (const [f, v] of [['abcid', abcid], ['biometricid', biometricid]]) if (v) { const o = await User.findOne({ colid: a.colid, ...Store.ROLE, _id: { $ne: u._id }, [f]: v }).select('name regno').lean(); if (o) e[f] = `This belongs to ${text(o.name)} (${text(o.regno)})`; } stop(e);
    await User.updateOne({ _id: u._id, colid: a.colid }, { $set: { abcid, biometricid } }); return { message: 'ABC ID and biometric ID saved' };
  });
}

/* ---------- Excel: one row for each record, the student by reg no ---------- */
async function uploadRows(a, kind, raw) {
  if (!Array.isArray(raw) || !raw.length) throw fail('The file has no rows'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const rows = raw.map(r => (r && typeof r === 'object' ? r : {})), regs = uniq(rows.map(r => r.regno)), people = new Map(), seen = new Map(), fresh = new Map(), ctx = await contextOf(a), out = [];
  for (const u of regs.length ? await User.find({ colid: a.colid, ...Store.ROLE, regno: { $in: [...new Set(regs.flatMap(r => [r, r.toUpperCase(), r.toLowerCase()]))] } }).select(BASIC).lean() : []) people.set(key(u.regno), [...(people.get(key(u.regno)) || []), u]);
  for (const r of rows) {
    const list = people.get(key(r.regno)) || [], u = list[0]; let error = !text(r.regno) ? 'Enter the Reg no' : list.length > 1 ? 'More than one student has this Reg no' : !u ? `${text(r.regno)} is not a student` : !inScope(a.scope, u) ? 'This student is outside the programs you can see' : '', value = {};
    if (!error) {
      const p = await prepare(a, kind, u, r, ctx); value = p.value; error = Object.entries(p.errors).map(([f, m]) => { const s = KINDS[kind].fields.find(x => x.key === f); return s ? `${s.label}: ${m}` : m; }).join('. ');
      if (!error) { const same = isNew(kind) ? Forms.uniqueOf(kind, value, String(u._id)) : kind === 'lead' ? String(u._id) : `${u._id}|${JSON.stringify(value).toLowerCase()}`, group = fresh.get(String(u._id)) || [], bad = seen.has(same) ? `Same as row ${seen.get(same)}` : isNew(kind) ? Forms.clash(kind, value, group) : ''; if (bad) error = bad; else { seen.set(same, r.rowNumber); fresh.set(String(u._id), [...group, value]); } }
    }
    out.push({ u, value: r, error, view: { rowNumber: r.rowNumber, regno: text(r.regno), name: text(u?.name), record: Object.keys(value).length ? Forms.nameOf(kind, value) : '' } });
  } return { rows: out, ctx };
}
const uploadCheck = async (a, kind, raw) => ({ rows: (await uploadRows(a, kindOf(kind), raw)).rows.map(r => ({ ...r.view, error: r.error })) });
async function upload(a, kind, raw) {
  const { rows, ctx } = await uploadRows(a, kindOf(kind), raw), results = [];
  for (const r of rows) { let { error } = r; if (!error) try { await locked(`${a.colid}|studentprofile|${r.u._id}`, async () => { const p = await prepare(a, kind, r.u, r.value, ctx); stop(p.errors); await p.write(); }); } catch (e) { if (!e.status && e.code !== 11000) console.error('Student profile upload', e); error = e.status ? e.message : e.code === 11000 ? 'This is already added' : 'Could not be saved. Try again.'; } results.push({ ...r.view, status: error ? 'Failed' : 'Saved', error }); }
  return { results };
}
const forms = () => ({ kinds: Object.entries(KINDS).map(([kind, { unique, overlap, ...k }]) => ({ kind, ...k })) });
module.exports = { forms, options, save, remove, addFiles, removeFile, openFile, details, saveDetails, saveIds, uploadCheck, upload, studentOf, MAXFILES, MAXSIZE };
