// Student search and the full student profile of Academic coordinator dashboard 2. It only reads; data and documents are
// added in services/studentProfileRecords.js. Passwords, login keys and
// payment tokens never leave the server, and Aadhaar and PAN show their last 4 characters only.
const M = n => require(`../Models/${n}`);
const User = M('user'), { Lead, fields: leadFields } = M('crm2ds'), { Task, Note } = M('crm2leadrecordsds'), LeadPayment = M('crm2leadpaymentds'), OldLead = M('crmh1'), LeadActivity = M('leadactivityds');
const Application = M('admissionapplicationdynamic'), FormField = M('admissionformfield'), Form = M('admissiondynamicform');
const Marks2 = M('examinationmodel2marksds'), Viva = M('examinationmodel2vivamarksds'), PharmaEntry = M('pharmamarkentryds'), PharmaResult = M('pharmamarkresultds'), PharmaRemedial = M('pharmamarkresultremedialds');
const Academic = M('studentacademicactivityds'), Joined = M('extracurricularparticipantds'), Present = M('extracurricularattendanceds'), Event = M('extracurriculareventds'), Activity = M('studentactivityds'), Member = M('sportsnssmemberds'), SportsDay = M('sportsnsseventattendanceds'), Award = M('studawardsnew'), Cultural = M('mentoringculturalactivityds'), Sports = M('mentoringsportsactivityds');
const Workspace = M('mentoringworkspaceds'), Session = M('mentoringsessionds'), Visit = M('mentoringhomevisitds'), Mentee = M('mentoringnewassignmentds'), Meeting = M('mentoringnewinteractionds'), Mentor = M('studmentor');
const { Records, File } = M('studentprofilerecordds'), { NEW } = require('./studentProfileForms');
const { text, key, exact, uniq, fail } = require('./staffGuard'), { inScope } = require('./academicCoordinatorScope');

const STUDENT = { role: /^student$/i }, SHOWN = 60, CAP = 1000;
const CARD = 'name regno rollno email phone photo academicyear admissionyear regulation program programcode semester section status status1';
const escape = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), digits = v => String(v ?? '').replace(/\D/g, '');
const phoneKey = v => { const d = digits(v); return d.length >= 10 ? d.slice(-10) : ''; };
// A phone number however it was typed: +91 98765 43210 is also 9876543210.
const phoneRegex = (d, whole) => new RegExp(`${[...d].join('\\D*')}${whole ? '\\D*$' : ''}`);
const scopeQuery = scope => (scope ? { $or: scope.map(s => ({ programcode: exact(s.programcode), ...(s.semester ? { semester: exact(s.semester) } : {}) })) } : {});
const stateOf = u => (/cancel/i.test(text(u.status1)) ? 'Cancelled' : u.status === 0 ? 'Inactive' : 'Active');
const mask = v => { const s = text(v); return s ? `${'•'.repeat(Math.max(0, Math.min(8, s.length - 4)))}${s.slice(-4)}` : ''; };
const link = v => { const s = typeof v === 'string' ? v.trim() : ''; return /^(https?:\/\/|data:image\/)/i.test(s) ? s : ''; };
const PRIVATE = /passw|secret|token|otp$|vault|authenticator|cvv/i, MASKED = /aadh?aa?r|^pan([_ ]?(no|number|card|cardno|cardnumber|card number))?$/i;

/* ---------- search ---------- */
function searchQuery(q) {
  const s = text(q); if (s.length < 2) throw fail('Type at least 2 letters or numbers'); if (s.length > 80) throw fail('Type at most 80 letters');
  const any = new RegExp(escape(s), 'i'), words = s.split(' ').map(w => ({ name: new RegExp(escape(w), 'i') })), d = digits(s), or = [{ $and: words }, { email: any }, { regno: any }];
  if (d.length >= 4 && /^[\d\s+().-]+$/.test(s)) or.push({ phone: phoneRegex(d.length > 10 ? d.slice(-10) : d) });
  return { $or: or };
}
const cardOf = u => ({ ...Object.fromEntries(CARD.split(' ').map(f => [f, u[f] ?? ''])), _id: String(u._id), photo: link(u.photo), state: stateOf(u) });
async function search(a, q) {
  const query = { colid: a.colid, ...STUDENT, $and: [searchQuery(q), scopeQuery(a.scope)] };
  const [total, rows] = await Promise.all([User.countDocuments(query), User.find(query).select(CARD).sort({ name: 1, _id: 1 }).limit(SHOWN).lean()]);
  // The student meant by an exact reg no, email or phone comes first.
  const k = key(q), p = phoneKey(q), hit = u => (key(u.regno) === k || key(u.email) === k || (p && phoneKey(u.phone) === p) ? 0 : 1);
  return { total, limit: SHOWN, rows: rows.map(cardOf).sort((x, y) => hit(x) - hit(y)) };
}
async function summary(a) {
  const base = { colid: a.colid, ...STUDENT, ...scopeQuery(a.scope) }, n = q => User.countDocuments({ $and: [base, q] });
  const [students, cancelled, photo, programs] = await Promise.all([n({}), n({ status1: /cancel/i }), n({ photo: { $regex: /^\s*(https?:\/\/|data:image\/)/i } }), User.distinct('programcode', base)]);
  return { students, cancelled, photo, programs: uniq(programs).length };
}

/* ---------- names and values of any record ---------- */
const WORDS = { name: 'Name', email: 'Email', googleemail: 'Google email', regno: 'Reg no', rollno: 'Roll no', scholarnumber: 'Scholar number', abcid: 'ABC ID', dob: 'Date of birth', birthdate: 'Birth date', dateofbirth: 'Date of birth', dateofapplication: 'Date of application', academicyear: 'Academic year', admissionyear: 'Admission year', programcode: 'Program code', programapplied: 'Program applied', programtype: 'Program type', isfinalyear: 'Final year', aadhar: 'Aadhaar', pan: 'PAN', pin: 'PIN code', pincode: 'PIN code',
  fathername: "Father's name", mothername: "Mother's name", fathermobile: "Father's mobile", mothermobile: "Mother's mobile", guardianname: 'Guardian name', guardianmobile: 'Guardian mobile', guardianemail: 'Guardian email', permanentaddress: 'Permanent address', presentaddress: 'Present address', feecategory: 'Fee category', annualincome: 'Annual income', freeshipcardholder: 'Freeship card holder', samestate: 'Same state', isdisabled: 'Person with disability', Mediumofinstruction: 'Medium of instruction', joiningdate: 'Joining date', eligibilityname: 'Eligibility name', ncctype: 'NCC type',
  minorsub: 'Minor subject', vocationalsub: 'Vocational subject', mdcsub: 'MDC subject', othersub: 'Other subject', specialization1: 'Specialization 1', specialization2: 'Specialization 2', profileapprovalstatus: 'Profile approval', profileapprovalcomments: 'Approval comments', status1: 'Admission status', comments: 'Comments', biometricid: 'Biometric ID', ews: 'EWS', ph: 'PH', obtain: 'Marks obtained', bonus: 'Bonus marks', weightage: 'Weightage',
  leadgroup: 'Lead group', utmsource: 'UTM source', leadrating: 'Rating', crmcategory: 'CRM category', distributiontype: 'Distribution', dateadded: 'Added on', stagetime: 'In this stage since', followupdate: 'Next follow up', counsellorname: 'Counsellor', counselloremail: 'Counsellor email', telecallername: 'Telecaller', telecalleremail: 'Telecaller email', agentname: 'Agent', agentemail: 'Agent email', publisheremail: 'Publisher email', admissionstatus: 'Admission status', admissionoffice: 'Admission office', campusvisitdate: 'Campus visit', campuscounsellor: 'Campus counsellor', campuscounseloremail: 'Campus counsellor email', campuswalkin: 'Campus walk-in', profileverified: 'Profile verified', profileverifiedby: 'Verified by', profileverifiedat: 'Verified on', profileremarks: 'Profile remarks', admittedat: 'Admitted on', admittedbyname: 'Admitted by', admittedprogram: 'Admitted program', admittedprogramcode: 'Admitted program code', admittedacademicyear: 'Admitted academic year', createdby: 'Created by',
  applicationnumber: 'Application number', applicationid: 'Application ID', applicationstatus: 'Application status', enrollmentstatus: 'Enrollment status', applicationcomments: 'Comments', validationstatus: 'Validation', validationcomments: 'Validation comments', tenthmarks: 'Class 10 marks', twelvemarks: 'Class 12 marks', englishmarks: 'English marks', externaltheorymarks: 'External theory marks', twelvesubjects: 'Class 12 subjects', applicationfeeamount: 'Application fee', paymentstatus: 'Payment status', paymentrefno: 'Payment reference', paidamount: 'Paid amount', paiddate: 'Paid on', provisionalfeeamount: 'Provisional fee', provisionalpaymentstatus: 'Provisional payment status', provisionalpaymentrefno: 'Provisional payment reference', provisionalpaidamount: 'Provisional paid amount', provisionalpaiddate: 'Provisional paid on', entrancefeeamount: 'Entrance test fee', entrancepaymentstatus: 'Entrance payment status', entrancepaymentrefno: 'Entrance payment reference', entrancepaidamount: 'Entrance paid amount', entrancepaiddate: 'Entrance paid on',
  assignedto: 'Assigned to', pipeline_stage: 'Stage', leadstatus: 'Lead status', leadtype: 'Lead type', scores_10th: 'Class 10 score', scores_12th: 'Class 12 score', sourceemp: 'Source employee' };
const labelOf = f => { if (WORDS[f]) return WORDS[f]; const s = String(f).replace(/^(10th|12th)/, 'Class $1 ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/passingyear/, 'passing year').replace(/\s+/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
function valueOf(v, f = '', depth = 0) {
  if (v === null || v === undefined || v === '' || PRIVATE.test(f)) return ''; if (MASKED.test(f)) return mask(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString(); if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (typeof v === 'number') return v; if (typeof v === 'string') return v.trim();
  if (depth > 4 || v._bsontype || Buffer.isBuffer(v)) return '';
  if (Array.isArray(v)) return v.map(x => valueOf(x, f, depth + 1)).filter(x => x !== '').join(', ');
  return Object.entries(v).map(([k, x]) => [labelOf(k), valueOf(x, k, depth + 1)]).filter(([, x]) => x !== '').map(([k, x]) => `${k}: ${x}`).join(', ');
}
// Rows of [label, value] for the fields that have a value.
const facts = (o, list) => list.map(f => [labelOf(f), valueOf(o[f], f)]).filter(([, v]) => v !== '');
const groups = (o, map) => Object.entries(map).map(([title, list]) => ({ title, facts: facts(o, list) })).filter(g => g.facts.length);

/* ---------- the student ---------- */
const PROFILE = {
  'Personal details': ['name', 'gender', 'dob', 'birthdate', 'category', 'nationality', 'isdisabled', 'aadhar', 'pan', 'skills', 'uilanguage'],
  'Contact and address': ['email', 'googleemail', 'phone', 'contact', 'address', 'permanentaddress', 'presentaddress', 'city', 'district', 'state', 'country', 'pincode', 'samestate'],
  'Family': ['fathername', 'fathermobile', 'mothername', 'mothermobile', 'guardianname', 'guardianmobile', 'guardianemail', 'annualincome'],
  'Academic': ['regno', 'rollno', 'scholarnumber', 'abcid', 'institution', 'department', 'program', 'programcode', 'regulation', 'academicyear', 'admissionyear', 'semester', 'section', 'isfinalyear', 'degree', 'Mediumofinstruction', 'Major', 'Minor', 'AEC', 'SEC', 'VAC', 'IDC', 'MDC', 'minorsub', 'vocationalsub', 'mdcsub', 'othersub', 'specialization1', 'specialization2', 'biometricid', 'ncctype'],
  'Admission': ['joiningdate', 'eligibilityname', 'merit', 'obtain', 'bonus', 'weightage', 'quota', 'feecategory', 'scholarship', 'freeshipcardholder', 'status1', 'comments', 'profileapprovalstatus', 'profileapprovalcomments']
};
const plainObject = v => (v instanceof Map ? Object.fromEntries(v) : v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const doc = (from, name, url, x = {}) => ({ from, name: text(name) || text(x.filename) || 'Document', filename: text(x.filename), url: link(url), at: x.at ? valueOf(x.at) : '', note: text(x.note) });

/* ---------- leads: the same email or phone ---------- */
const matchOf = (u, r) => ['email', 'phone'].filter(f => (f === 'email' ? key(u.email) && key(u.email) === key(r.email) : phoneKey(u.phone) && phoneKey(u.phone) === phoneKey(r.phone)));
// A shared family phone also finds a brother or sister: same phone, another name. It is shown, but marked, and its
// documents are not counted as the student's.
const isOther = (u, r) => !matchOf(u, r).includes('email') && !(key(u.regno) && key(u.regno) === key(r.regno)) && key(u.name) !== key(r.name);
const contactQuery = u => [...(text(u.email) ? [{ email: exact(u.email) }] : []), ...(phoneKey(u.phone) ? [{ phone: phoneRegex(phoneKey(u.phone), true) }] : [])];
const SKIP = new Set(['documents', 'interactions', 'education', 'programsinterested', 'photo', 'status', 'enrollmentprofilerevision', 'feecategorytransferrevision', 'scholarshipapplicationrevision', 'wizardcompleted', 'lastlogin']);
const EXTRA = { 'CRM Details': ['stage', 'stagetime', 'dateadded', 'campuswalkin', 'createdby'], 'Admission office': ['profileverified', 'profileverifiedby', 'profileverifiedat', 'profileremarks', 'admittedat', 'admittedbyname', 'admittedprogram', 'admittedprogramcode', 'admittedacademicyear', 'regno'] };
const LEAD_GROUPS = {}; for (const f of leadFields) if (!SKIP.has(f.field)) (LEAD_GROUPS[f.group] ||= []).push(f.field); for (const [g, list] of Object.entries(EXTRA)) LEAD_GROUPS[g] = [...new Set([...(LEAD_GROUPS[g] || []), ...list])];
const TITLES = { 'CRM Details': 'CRM details', 'Family & Address': 'Family and address', 'Education & Work': 'Education and work', 'Additional Details': 'More details' };
const OLD_GROUPS = {
  Identity: ['name', 'email', 'phone', 'address', 'city', 'state', 'country', 'pin'], 'Interest': ['program', 'program_type', 'course_interested', 'institution', 'qualification', 'passout_year', 'scores_10th', 'scores_12th', 'preferred_mode', 'expected_admission_year', 'budget', 'scholarship_interest', 'category'],
  'CRM details': ['pipeline_stage', 'leadstatus', 'lead_temperature', 'lead_score', 'leadtype', 'source', 'source_campaign_id', 'utm_source', 'utm_medium', 'utm_campaign', 'sourceemp', 'assignedto', 'assigned_date', 'telecaller', 'telecalleremail', 'last_contact_date', 'followupdate', 'next_followup_date', 'fcomments', 'comments', 'campus_visit_date', 'campus_visit_completed', 'campusvisitcounselor', 'counselling_session_booked', 'application_form_sent', 'application_submitted', 'application_submitted_date', 'brochure_downloaded', 'fee_details_requested', 'lost_reason']
};
const when = v => { const d = v && new Date(v); return d && !Number.isNaN(d.getTime()) ? d.toISOString() : ''; };
const newest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
async function leadsOf(colid, u) {
  const by = contactQuery(u); if (!by.length) return { leads: [], ids: [] };
  const [rows, old] = await Promise.all([Lead.find({ colid, $or: [...by, ...(text(u.regno) ? [{ regno: u.regno }] : [])] }).select('-password -passwordvault').sort({ createdAt: -1 }).limit(50).lean(), OldLead.find({ colid, $or: by }).sort({ createdAt: -1 }).limit(50).lean()]);
  const ids = rows.map(r => r._id), [notes, tasks, payments, activities] = await Promise.all([Note, Task, LeadPayment, LeadActivity].map((Model, i) => { const list = i === 3 ? old.map(r => r._id) : ids; return list.length ? Model.find(i === 3 ? { colid, lead_id: { $in: list } } : { colid, leadid: { $in: list } }).sort({ createdAt: -1 }).limit(CAP).lean() : []; }));
  const mine = (list, r, f = 'leadid') => list.filter(x => String(x[f]) === String(r._id));
  const base = (r, kind) => ({ _id: String(r._id), kind, matched: matchOf(u, r), other: isOther(u, r), name: text(r.name), email: text(r.email), phone: text(r.phone), source: text(r.source), at: when(r.dateadded || r.createdAt) });
  return { ids, leads: [...rows.map(r => ({
    ...base(r, 'CRM 2'), stage: text(r.stage) || text(r.pipeline), counsellor: text(r.counsellorname), followup: when(r.followupdate),
    groups: groups(r, LEAD_GROUPS).map(g => ({ ...g, title: TITLES[g.title] || g.title })),
    programs: (r.programsinterested || []).map(p => ({ program: p.program, programcode: p.programcode, academicyear: p.academicyear, priority: p.priority || '' })).sort((a, b) => (a.priority || 99) - (b.priority || 99)),
    education: (r.education || []).map(e => ({ level: e.level, institution: e.institution, board: e.board, passingyear: e.passingyear, marks: e.marks, grade: e.grade, subjects: (e.subjects || []).map(s => `${s.subject}${s.obtained !== undefined ? ` ${s.obtained}${s.total ? `/${s.total}` : ''}` : ''}`).join(', ') })),
    timeline: [...(r.interactions || []).map(i => ({ type: 'Interaction', title: [i.mode, i.interactiontype].filter(Boolean).join(', '), text: text(i.details), note: [i.reachable === 'No' && 'Not reachable', i.rating, i.pipeline].filter(Boolean).join(' · '), by: text(i.createdby), at: when(i.interactiondate) })), ...mine(notes, r).map(n => ({ type: 'Note', title: 'Note', text: text(n.note), note: '', by: text(n.createdby), at: when(n.createdAt) })), ...mine(tasks, r).map(t => ({ type: 'Task', title: `Task${t.status ? `: ${t.status}` : ''}`, text: text(t.task), note: '', by: text(t.createdby), at: when(t.duedate || t.createdAt) }))].sort(newest),
    payments: mine(payments, r).map(p => ({ _id: String(p._id), purpose: p.purpose, program: p.program, amount: p.amount, mode: p.mode, status: p.status, receiptno: p.receiptno, reference: p.reference || p.gatewayref || '', at: when(p.paiddate || p.createdAt) })),
    documents: (r.documents || []).map(d => doc('Lead', d.title || d.documentname, d.url, { at: d.uploadedat }))
  })), ...old.map(r => ({
    ...base(r, 'CRM'), stage: text(r.pipeline_stage), counsellor: text(r.assignedto), followup: when(r.next_followup_date || r.followupdate), groups: [...groups(r, OLD_GROUPS), { title: 'More details', facts: (r.custom_fields || []).filter(c => !PRIVATE.test(c.field_name || '')).map(c => [labelOf(c.field_name || 'Field'), valueOf(c.field_value, c.field_name)]).filter(([, v]) => v !== '') }].filter(g => g.facts.length), programs: [], education: [], payments: [],
    timeline: mine(activities, r, 'lead_id').map(x => ({ type: 'Activity', title: labelOf(x.activity_type || 'Activity'), text: text(x.notes), note: [x.outcome, x.next_action].filter(Boolean).join(' · '), by: text(x.performed_by), at: when(x.activity_date) })).sort(newest),
    documents: [...(r.documents_uploaded || []).map(d => doc('Lead', d.document_type, d.document_url, { at: d.uploaded_date })), ...[['Class 10 marksheet', r.marksheet_10th_url], ['Class 12 marksheet', r.marksheet_12th_url]].filter(([, x]) => link(x)).map(([n, x]) => doc('Lead', n, x))]
  }))] };
}

/* ---------- applications ---------- */
const APP = {
  'Application': ['applicationnumber', 'applicationid', 'academicyear', 'level', 'programtype', 'programapplied', 'programcode', 'applicationstatus', 'enrollmentstatus', 'dateofapplication', 'applicationcomments', 'validationstatus', 'validationcomments', 'regno'],
  'Personal details': ['name', 'email', 'phone', 'gender', 'dateofbirth', 'age', 'category', 'ews', 'ph', 'minority'],
  'Address': ['address', 'district_form', 'state_form', 'country_form', 'pin'],
  'Permanent address': ['permanent_address', 'permanent_city', 'permanent_district', 'permanent_state', 'permanent_country', 'permanent_pin'],
  'Correspondence address': ['correspondence_address', 'correspondence_city', 'correspondence_district', 'correspondence_state', 'correspondence_country', 'correspondence_pin'],
  'Class 10': ['board_10th', 'result_status_10th', 'marks_type_10th', 'marks_10', 'cgpa_10', 'tenthmarks'],
  'Class 12': ['board_12th', 'result_status_12th', 'marks_type_12th', 'marks_12', 'cgpa_12', 'twelvemarks', 'englishmarks', 'externaltheorymarks', 'twelvesubjects'],
  'Diploma': ['diploma_program', 'diploma_university', 'diploma_college', 'diploma_year', 'diploma_medium', 'diploma_result_status', 'diploma_score_type', 'diploma_score'],
  'Undergraduate': ['University_UG', 'result_status_UG', 'marks_type_UG', 'marks_UG', 'cgpa_UG'], 'Postgraduate': ['University_PG', 'result_status_PG', 'marks_type_PG', 'marks_PG', 'cgpa_PG'],
  'Payment': ['applicationfeeamount', 'paymentstatus', 'paymentrefno', 'paidamount', 'paiddate', 'provisionalfeeamount', 'provisionalpaymentstatus', 'provisionalpaymentrefno', 'provisionalpaidamount', 'provisionalpaiddate', 'entrancefeeamount', 'entrancepaymentstatus', 'entrancepaymentrefno', 'entrancepaidamount', 'entrancepaiddate']
};
const APP_LABEL = f => labelOf(f).replace(/ form$/, '').replace(/^(Permanent|Correspondence) /, '').replace(/( 10th| 12th| 10| 12| UG| PG)$/, '').replace(/^\w/, c => c.toUpperCase());
// The older application pages keep the amount paid by default at 0. An unpaid zero says nothing, so it is left out.
const ZERO = ['applicationfeeamount', 'paidamount', 'provisionalfeeamount', 'provisionalpaidamount', 'entrancefeeamount', 'entrancepaidamount'];
async function applicationsOf(colid, u, leadids) {
  const own = text(u.admissionapplicationid), or = [...contactQuery(u), ...(text(u.regno) ? [{ regno: u.regno }] : []), ...(leadids.length ? [{ crmleadid: { $in: leadids } }] : []), ...(/^[a-f\d]{24}$/i.test(own) ? [{ _id: own }] : own ? [{ applicationid: own }] : [])];
  if (!or.length) return [];
  const rows = await Application.find({ colid, $or: or }).select('-username -password -paymentdetails -provisionalpaymentdetails').sort({ createdAt: -1 }).limit(50).lean(), formids = uniq(rows.map(r => r.formid));
  const [fields, forms] = formids.length ? await Promise.all([FormField.find({ colid, formid: { $in: formids } }).select('formid fieldname label section page order').sort({ order: 1 }).lean(), Form.find({ colid, formid: { $in: formids } }).select('formid title').lean()]) : [[], []];
  return rows.map(r => {
    const mine = fields.filter(f => f.formid === r.formid), extra = plainObject(r.extraFields), known = new Map(mine.map(f => [f.fieldname, f])), more = new Map();
    for (const f of [...mine.map(x => x.fieldname).filter(n => n in extra), ...Object.keys(extra).filter(n => !known.has(n))]) { const d = known.get(f), v = valueOf(extra[f], f), name = text(d?.label) || labelOf(f); if (v === '' || PRIVATE.test(name)) continue; const title = text(d?.section) || 'Additional details'; more.set(title, [...(more.get(title) || []), [name, MASKED.test(name) ? mask(v) : v]]); }
    const own2 = groups({ ...r, ...Object.fromEntries(ZERO.filter(f => !r[f]).map(f => [f, ''])) }, Object.fromEntries(Object.entries(APP)));
    return { _id: String(r._id), number: text(r.applicationnumber) || text(r.applicationid), form: text(forms.find(f => f.formid === r.formid)?.title), name: text(r.name), email: text(r.email), phone: text(r.phone), matched: matchOf(u, r), other: isOther(u, r) && String(r._id) !== own, academicyear: text(r.academicyear), program: text(r.programapplied), programcode: text(r.programcode), status: text(r.applicationstatus) || 'Draft', payment: text(r.paymentstatus), paid: Number(r.paidamount) || 0, at: when(r.createdAt),
      groups: [...own2.map(g => ({ title: g.title, facts: g.facts.map(([l, v]) => [['Application', 'Personal details', 'Payment'].includes(g.title) ? l : relabel(g.title, l), v]) })), ...[...more].map(([title, list]) => ({ title, facts: list }))],
      tenth: (r.tenthsubjectmarks || []).map(s => ({ subject: s.subject, marks: s.marks })), twelfth: (r.twelvesubjectmarks || []).map(s => ({ subject: s.subject, marks: s.marks })),
      documents: (r.documents || []).map(d => doc('Application', d.documenttype, d.url, { filename: d.originalname || d.filename, at: d.uploadedAt, note: d.description })) };
  });
}
// 'Permanent pin' under the heading Permanent address is just 'PIN code'.
const relabel = (title, l) => { const s = APP_LABEL(l); return /^pin$/i.test(s) ? 'PIN code' : s === 'Cgpa' ? 'CGPA' : /^Class 1[02] marks$/.test(l) ? l : s; };

/* ---------- marks ---------- */
const num = v => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v)), round = n => Math.round(n * 100) / 100;
const percent = (stored, got, of) => (num(stored) > 0 ? round(num(stored)) : num(got) !== null && num(of) > 0 ? round((num(got) / num(of)) * 100) : null);
const WHERE = ['academicyear', 'regulation', 'program', 'programcode', 'semester', 'exam', 'examcode', 'course', 'coursecode', 'type'], place = r => Object.fromEntries(WHERE.map(f => [f, text(r[f])]));
function examRow(r, viva) {
  const parts = [['Theory', r.theoryobtained, r.theorymarks, r.theorypercentage, r.theorygrade, r.theorystatus], ['Practical', r.practicalmarks, r.practicaltotal, r.practicalpercentage, r.practicalgrade, r.practicalstatus], ...(viva ? [['Viva', r.vivaobtained, r.vivatotal, r.vivapercentage, r.vivagrade, '']] : [])];
  const list = parts.filter(([, , of]) => num(of) > 0).map(([name, got, of, p, grade, status]) => ({ name, obtained: num(got), total: num(of), percent: percent(p, got, of), grade: text(grade), status: text(status) }));
  return { _id: String(r._id), ...place(r), credit: num(r.credit), attempt: num(r.attempt), parts: list, obtained: num(r.overallobtained), total: num(r.overalltotalmarks), percent: percent(r.overallpercentage, r.overallobtained, r.overalltotalmarks), grade: text(r.overallgrade), gradepoint: num(r.overallgradepoint), gpa: num(r.gpa), status: text(r.status), examdate: text(r.examdate) };
}
const resultRow = (r, remedial) => ({ _id: String(r._id), ...place(r), structure: text(r.structure), remedial, parts: (r.components || []).map(c => ({ name: text(c.name) || text(c.code), obtained: num(c.obtained), total: num(c.fullmarks), percent: percent(null, c.obtained, c.fullmarks), grade: '', status: [c.remedial ? 'Remedial' : '', text(c.result)].filter(Boolean).join(', ') })), obtained: num(r.final), total: num(r.scaledfullmarks) || num(r.fullmarks), percent: percent(null, r.final, num(r.scaledfullmarks) || r.fullmarks), grade: '', status: ['Pass', 'Fail'].includes(r.result) ? r.result : text(r.status), missing: (r.missing || []).map(m => valueOf(m)).filter(Boolean), at: when(r.processedat) });
const entryRow = e => ({ _id: String(e._id), ...place(e), component: text(e.componentcode), mode: text(e.mode), subcomponent: text(e.subcomponent), questions: (e.questions || []).map(num), obtained: num(e.total), total: num(e.fullmarks), percent: percent(null, e.total, e.fullmarks), at: when(e.updatedAt) });
async function marksOf(colid, u) {
  const reg = text(u.regno); if (!reg) return { exam: [], viva: [], pharmacy: [], entries: [] };
  const q = { colid, regno: { $in: [...new Set([u.regno, reg, reg.toUpperCase(), reg.toLowerCase()])] } }, all = Model => Model.find(q).limit(CAP).lean();
  const [exam, viva, results, remedial, entries] = await Promise.all([Marks2, Viva, PharmaResult, PharmaRemedial, PharmaEntry].map(all));
  const order = (a, b) => ['academicyear', 'semester', 'exam', 'course'].reduce((n, f) => n || a[f].localeCompare(b[f], undefined, { numeric: true }), 0) || (a.attempt || 0) - (b.attempt || 0);
  return { exam: exam.map(r => examRow(r)).sort(order), viva: viva.map(r => examRow(r, true)).sort(order), pharmacy: [...results.map(r => resultRow(r, false)), ...remedial.map(r => resultRow(r, true))].sort(order), entries: entries.map(entryRow).sort(order) };
}

/* ---------- publications, activities, mentoring ---------- */
const mineBy = (u, emailField, id) => [...(text(u.regno) ? [{ regno: exact(u.regno) }] : []), ...(emailField && text(u.email) ? [{ [emailField]: exact(u.email) }] : []), ...(id ? [{ studentid: u._id }] : [])];
const find = (Model, colid, or) => (or.length ? Model.find({ colid, $or: or }).limit(CAP).lean() : []);
async function publicationsOf(colid, u) {
  return (await find(Academic, colid, mineBy(u, 'studentemail'))).map(r => ({ _id: String(r._id), kind: text(r.activitytype) || 'Publication', title: text(r.title), category: text(r.category), level: text(r.level), journal: text(r.journal), publicationtype: text(r.publicationtype), issn: text(r.issn), doi: text(r.doi), organizer: text(r.organizer), venue: text(r.venue), academicyear: text(r.academicyear), semester: text(r.semester), status: text(r.status), remarks: text(r.remarks), link: link(r.link), file: link(r.filelink), at: when(r.activitydate) })).sort(newest);
}
async function activitiesOf(colid, u) {
  const own = mineBy(u, 'studentemail', true), plain = mineBy(u), [joined, present, other, member, days, awards, cultural, sports] = await Promise.all([find(Joined, colid, own), find(Present, colid, own), find(Activity, colid, mineBy(u, 'email')), find(Member, colid, own), find(SportsDay, colid, own), find(Award, colid, plain), find(Cultural, colid, plain), find(Sports, colid, plain)]);
  const ids = [...new Set([...joined, ...present].map(r => String(r.eventid || '')).filter(Boolean))], events = new Map((ids.length ? await Event.find({ colid, _id: { $in: ids } }).select('event description eventdescription startdate enddate reportlink').lean() : []).map(e => [String(e._id), e])), came = new Map();
  for (const p of present) { const k = String(p.eventid || p.event), c = came.get(k) || { event: p, came: 0, of: 0 }; c.of++; if (Number(p.attendance) === 1) c.came++; came.set(k, c); }
  const row = (r, kind, x) => ({ _id: `${kind}-${r._id}`, kind, title: '', type: text(r.activitytype), detail: '', place: '', result: '', status: text(r.status), link: '', at: '', ...x });
  const seen = new Set(joined.map(r => String(r.eventid || r.event))), only = [...came].filter(([k]) => !seen.has(k)).map(([, c]) => c.event);
  return [
    ...[...joined, ...only].map(r => { const e = events.get(String(r.eventid)), c = came.get(String(r.eventid || r.event)); return row(r, 'Extra curricular', { title: text(r.event) || text(e?.event), detail: [text(r.activity), text(e?.description) || text(e?.eventdescription)].filter(Boolean).join('. '), result: c ? `Present ${c.came} of ${c.of} ${c.of === 1 ? 'day' : 'days'}` : '', link: link(e?.reportlink), at: when(e?.startdate) || when(r.attendancedate) || when(r.createdAt) }); }),
    ...other.map(r => row(r, 'Student activity', { title: text(r.activitytype) || 'Activity', detail: text(r.activitydetails), link: link(r.documenturl), at: when(r.activitydate) || when(r.createdAt) })),
    ...member.map(r => { const d = days.filter(x => String(x.groupid) === String(r.groupid)); return row(r, 'Sports and NSS', { title: text(r.groupname) || text(r.activity), detail: text(r.activity), result: d.length ? `Present ${d.filter(x => /^present$/i.test(text(x.status))).length} of ${d.length} ${d.length === 1 ? 'day' : 'days'}` : 'Member', at: when(r.createdAt) }); }),
    ...days.filter(d => !member.some(r => String(r.groupid) === String(d.groupid))).map(r => row(r, 'Sports and NSS', { title: text(r.event), detail: text(r.groupname), result: text(r.status), at: when(r.attendancedate) })),
    ...awards.map(r => row(r, 'Award', { title: text(r.award) || text(r.event), type: text(r.type), detail: [text(r.event), text(r.year)].filter(Boolean).join(', '), result: num(r.amount) ? `₹${num(r.amount).toLocaleString('en-IN')}` : '', status: text(r.status1), link: link(r.doclink), at: when(r.createdAt) || (/^\d{4}/.test(text(r.year)) ? `${text(r.year).slice(0, 4)}-01-01T00:00:00.000Z` : '') })),
    ...[[cultural, 'Cultural'], [sports, 'Sports']].flatMap(([list, kind]) => list.map(r => row(r, kind, { title: text(r.activityname) || text(r.activitytype), place: [text(r.venue), text(r.location)].filter(Boolean).join(', '), result: /^(no|none|nil|-)?$/i.test(text(r.prizewon)) ? '' : `Prize: ${text(r.prizewon)}`, at: when(r.activitydate) })))
  ].sort(newest);
}
async function mentoringOf(colid, u) {
  const own = mineBy(u, 'studentemail'), plain = mineBy(u), inGroup = [...(text(u.regno) ? [{ 'students.regno': exact(u.regno) }] : []), ...(text(u.email) ? [{ 'students.email': exact(u.email) }] : [])];
  // Only the group itself is read, never the other students in it.
  const [spaces, sessions, visits, mentees, meetings, mentors] = await Promise.all([inGroup.length ? Workspace.find({ colid, $or: inGroup }).select('groupname description facultyname facultyemail academicyear semester status createdAt').limit(CAP).lean() : [], find(Session, colid, plain), find(Visit, colid, plain), find(Mentee, colid, own), find(Meeting, colid, own), find(Mentor, colid, plain)]);
  const person = (r, name, email, role, note, at) => ({ _id: String(r._id), name: text(name), email: text(email), role, note, academicyear: text(r.academicyear) || text(r.year), semester: text(r.semester), status: text(r.status) || text(r.status1), at: when(at) });
  const step = (r, type, title, x, at) => ({ _id: String(r._id), type, title, text: '', action: '', followup: '', remarks: '', by: text(r.faculty) || text(r.officer), status: text(r.status), ...x, at: when(at) });
  return {
    mentors: [...mentees.map(r => person(r, r.officer, r.officeremail, text(r.module) || 'Mentoring', text(r.transferredfrom) ? `Transferred from ${text(r.transferredfrom)}${text(r.transferremarks) ? `: ${text(r.transferremarks)}` : ''}` : '', r.assigneddate)), ...spaces.map(r => person(r, r.facultyname, r.facultyemail, 'Mentoring group', text(r.groupname), r.createdAt)), ...mentors.map(r => person(r, r.name, r.user, 'Student mentor', '', r.createdAt))],
    timeline: [...sessions.map(r => step(r, 'Session', text(r.activity) || 'Mentoring session', { text: text(r.description) }, r.activitydate || r.createdAt)), ...visits.map(r => step(r, 'Home visit', text(r.activity) || 'Home visit', { text: text(r.description) }, r.activitydate || r.createdAt)), ...meetings.map(r => step(r, text(r.module) === 'Mentoring' || !text(r.module) ? 'Interaction' : text(r.module), text(r.interactiontype) || 'Interaction', { text: text(r.interaction), action: text(r.actiontaken), followup: when(r.followupdate), remarks: text(r.remarks) }, r.interactiondate || r.createdAt))].sort(newest)
  };
}

// The newer sections of the profile, and the documents uploaded from it. Where a file is stored never leaves the server.
async function recordsOf(colid, u) { const lists = await Promise.all(NEW.map(k => Records[k].find({ colid, studentid: String(u._id) }).select('-colid -uniquekey -__v -studentid -student -regno -user').sort({ createdAt: -1 }).limit(CAP).lean())); return Object.fromEntries(NEW.map((k, i) => [k, lists[i].map(r => ({ ...r, _id: String(r._id) }))])); }
const filesOf = async (colid, u) => (await File.find({ colid, studentid: String(u._id) }).select('section recordid recordname title filename mime size username createdAt').sort({ createdAt: -1 }).limit(CAP).lean()).map(f => ({ ...f, _id: String(f._id), at: when(f.createdAt) }));
async function profile(a, id) {
  const u = await User.findOne({ _id: id, colid: a.colid, ...STUDENT }).select('-password -authenticator -authenticatorsecret -expotoken -expopushtoken -notification').lean();
  if (!u || !inScope(a.scope, u)) throw fail('Student not found, or outside the programs you can see', 404);
  // One source that fails is named on the page; the others still show.
  const failed = [], part = async (name, empty, fn) => { try { return await fn(); } catch (e) { console.error('Student profile', name, e); failed.push(name); return empty; } };
  const lead = part('Leads', { leads: [], ids: [] }, () => leadsOf(a.colid, u));
  const [found, applications, marks, publications, activities, mentoring, records, files] = await Promise.all([lead, lead.then(l => part('Applications', [], () => applicationsOf(a.colid, u, l.ids))), part('Marks', { exam: [], viva: [], pharmacy: [], entries: [] }, () => marksOf(a.colid, u)), part('Publications', [], () => publicationsOf(a.colid, u)), part('Activities', [], () => activitiesOf(a.colid, u)), part('Mentoring', { mentors: [], timeline: [] }, () => mentoringOf(a.colid, u)), part('Student records', Object.fromEntries(NEW.map(k => [k, []])), () => recordsOf(a.colid, u)), part('Uploaded documents', [], () => filesOf(a.colid, u))]);
  const custom = plainObject(u.customFields), extra = Object.entries(custom).filter(([f]) => !PRIVATE.test(f)).map(([f, v]) => [labelOf(f), valueOf(v, f)]).filter(([, v]) => v !== '');
  // The same file is often kept on the user, the lead and the application: it is listed once, with every place it is in.
  const documents = [], at = new Map(); for (const d of [...(u.documents || []).map(x => doc('Student', x.name, x.url, { filename: x.filename, at: x.addedat, note: x.source })), ...[...applications, ...found.leads].filter(x => !x.other).flatMap(x => x.documents)]) { const old = d.url && at.get(d.url); if (old) { if (!old.from.includes(d.from)) old.from.push(d.from); continue; } const n = { ...d, from: [d.from] }; if (d.url) at.set(d.url, n); documents.push(n); }
  return { student: { ...cardOf(u), department: text(u.department), createdAt: when(u.createdAt) }, profile: [...groups(u, PROFILE), ...(extra.length ? [{ title: 'More details', facts: extra }] : [])], documents, leads: found.leads, applications, marks, publications, activities, mentoring, records, files, ids: { abcid: text(u.abcid), biometricid: text(u.biometricid) }, failed };
}
// One application with the names of its fields, for the PDF attached to applicant emails.
const applicationView = async app => (await applicationsOf(app.colid, { admissionapplicationid: String(app._id) }, []))[0] || null;
module.exports = { applicationView, search, summary, profile, searchQuery, phoneKey, contactQuery, isOther, matchOf, valueOf, labelOf, mask, percent, examRow, link };
