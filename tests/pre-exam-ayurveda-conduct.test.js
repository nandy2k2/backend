const { test } = require('node:test'), assert = require('node:assert/strict');
const C = require('../services/preExamAyurvedaConductRules'), router = require('../controllers/preExamAyurveda'), conduct = require('../controllers/preExamAyurvedaConduct');
const Exam = require('../Models/preexamayurvedads'), Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds'), User = require('../Models/user'), Map_ = require('../Models/regulationcoursemapds');
const { Invite, Message, CourseFile, File, Paper, Barcode, Marks } = require('../Models/preexamayurvedaconductds'), mail = require('../services/crm2DocApprovalMail').deps;
const response = () => ({ headers: {}, status(code) { this.code = code; return this; }, json(value) { this.data = value; }, send(v) { this.sent = v; }, set(k, v) { this.headers[k] = v; } });
const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, catch() { return this; }, then(a, b) { return Promise.resolve(value).then(a, b); } });
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
function stub(object, values) { const old = {}; for (const [k, v] of Object.entries(values)) { old[k] = object[k]; object[k] = v; } return () => Object.assign(object, old); }
const rejects = (fn, pattern) => assert.throws(fn, err => pattern.test(err.message), `expected ${pattern}`);
const call = async (method, path, page, params, body, actor = { colid: 30, email: 'coe@x.in' }) => { const res = response(); await handler(method, path)({ params: { page, ...params }, actor, body, query: {} }, res); return res; };
const exam = { _id: 'e1', colid: 30, examname: 'Winter', examcode: 'W26', academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', startdate: '2026-05-01', enddate: '2026-05-20', minattendance: 75 };
const map = [{ course: 'Kriya', coursecode: 'KS', coursetype: 'Theory', deliverytype: 'Compulsory' }, { course: 'Yoga', coursecode: 'YG', coursetype: 'Theory', deliverytype: 'Elective' }, { course: 'Kriya lab', coursecode: 'KP', coursetype: 'Practical', deliverytype: 'Elective' }];
const roll = [{ _id: 'r1', studentid: 's1', regno: 'R10', name: 'Asha', status: 'Approved', category: 'Regular', courses: [], seatno: 'W26-0001' }, { _id: 'r2', studentid: 's2', regno: 'R2', name: 'Bala', status: 'Approved', category: 'Remedial', courses: [{ coursecode: 'YG' }] }, { _id: 'r3', studentid: 's3', regno: 'R3', name: 'Chitra', status: 'Pending', category: 'Regular' }];
const base = () => [stub(Exam, { findOne: q => { assert.equal(q.colid, 30); return chain(exam); }, find: () => chain([exam]) }), stub(Map_, { find: () => chain(map) }), stub(Sched, { find: () => chain([{ course: 'Kriya', coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-02', examtime: '10:00' }]) }), stub(Roll, { find: () => chain(roll) }), stub(User, { find: () => chain([]) })];
const run = async (extra, fn) => { const undo = [...base(), ...extra()]; try { await fn(); } finally { undo.reverse().forEach(r => r()); } };
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]).toString('base64');

test('seat numbers follow reg no order, continue a series and refuse bad settings', () => {
  assert.deepEqual(C.seatNumbers([{ _id: 'a', regno: 'R10' }, { _id: 'b', regno: 'R2' }], { prefix: 'W-', start: 9, digits: 3 }), [{ _id: 'b', seatno: 'W-009' }, { _id: 'a', seatno: 'W-010' }]);
  assert.equal(C.nextSeat(['W-009', 'W-010', 'X-99', ''], 'W-'), 11);
  rejects(() => C.seatNumbers([{ regno: 'a' }, { regno: 'b' }], { prefix: '', start: 9, digits: 1 }), /not enough/);
  rejects(() => C.seatNumbers([{ regno: 'a' }], { prefix: 'A B', start: 1, digits: 2 }), /Prefix/);
});
test('generate gives seats only to approved students without one and refuses used numbers', async () => {
  let writes = [];
  await run(() => [stub(Roll, { find: q => chain(roll.filter(r => !q.status || r.status === q.status)), findOne: () => chain(null), bulkWrite: async w => (writes = w) })], async () => {
    let res = await call('post', '/:page/exam/:examid/seats/generate', 'seat-numbers', { examid: 'e1' }, { prefix: 'W26-', start: 2, digits: 4 });
    assert.equal(res.data.generated, 1); assert.equal(writes[0].updateOne.filter.colid, 30); assert.equal(writes[0].updateOne.update.$set.seatno, 'W26-0002');
    Roll.findOne = () => chain({ seatno: 'W26-0002' });
    res = await call('post', '/:page/exam/:examid/seats/generate', 'seat-numbers', { examid: 'e1' }, { prefix: 'W26-', start: 2, digits: 4 });
    assert.equal(res.code, 409);
    res = await call('post', '/:page/exam/:examid/seats/generate', 'hall-ticket', { examid: 'e1' }, {}); assert.equal(res.code, 404);
  });
});
test('hall tickets: many exams together, saved details, colid scope and validation', async () => {
  const Ticket = require('../Models/preexamayurvedahallticketds'), Ins = require('../Models/insdetails');
  const other = { ...exam, _id: 'e2', examname: 'Fellowship', startdate: '2026-12-17' }; let writes, created, existing = null;
  await run(() => [stub(Ins, { findOne: () => chain({ institutionname: 'College', university: 'Uni', address: 'Road', logolink: 'l' }) }), stub(Exam, { find: q => { assert.equal(q.colid, 30); return chain([exam, other].filter(e => q._id.$in.includes(e._id))); }, bulkWrite: async w => (writes = w) }),
    stub(Sched, { find: q => { assert.equal(q.colid, 30); return chain([{ examid: 'e1', coursecode: 'KS' }, { examid: 'e2', coursecode: 'YG' }]); } }), stub(Ticket, { findOne: () => chain(existing), exists: async () => existing, create: async d => (created = d), findOneAndUpdate: q => { assert.equal(q.colid, 30); return chain(q.revision === 1 ? {} : null); } })], async () => {
    const load = examids => call('post', '/:page/halltickets', 'hall-ticket', {}, { examids });
    const { data } = await load(['e1', 'e2']); assert.equal(data.sets.length, 2); assert.deepEqual(data.sets.map(s => [s.roll.length, s.noSeat, s.schedule[0].coursecode]), [[1, 1, 'KS'], [1, 1, 'YG']]);
    assert.equal(data.settings.name, 'Uni'); assert.equal(data.settings.instructions.length, 7); assert.equal(data.settings.saved, false);
    assert.equal((await load([])).code, 400); assert.equal((await load(['e1', 'x'])).code, 404); assert.equal((await call('post', '/:page/halltickets', 'barcodes', {}, { examids: ['e1'] })).code, 404);
    const settings = { name: 'Uni', address: 'Road', faculty: 'Ayurveda', email: 'a@b.in', website: 'www.b.in', instructions: ['One', ''] }, save = (extra, body = {}) => call('post', '/:page/halltickets/settings', 'hall-ticket', {}, { settings: { ...settings, ...extra }, revision: 0, ...body });
    assert.equal((await save({}, { exams: [{ id: 'e2', speciality: 'Shalya', standard: '' }] })).data.ok, true); assert.equal(created.colid, 30); assert.deepEqual(created.instructions, ['One']); assert.equal(writes[0].updateOne.filter.colid, 30); assert.equal(writes[0].updateOne.update.$set.ticketspeciality, 'Shalya');
    for (const [bad, msg] of [[{ name: '' }, /University name/], [{ faculty: ' ' }, /Faculty/], [{ email: 'x' }, /Email/], [{ website: 'x' }, /Website/], [{ instructions: [] }, /at least one/], [{ instructions: ['a', 'A'] }, /twice/]]) assert.match((await save(bad)).data.message, msg);
    assert.equal((await save({}, { exams: [{ id: 'zz' }] })).code, 404);
    existing = { revision: 1 }; assert.equal((await save({})).code, 409); assert.equal((await save({}, { revision: 1 })).data.ok, true); assert.equal((await save({}, { revision: 5 })).code, 409);
  });
});
test('invite rules, duplicate check, and email only after approval', async () => {
  const staff = [{ name: 'Dr Rao', email: 'Rao@x.in' }], data = { coursecode: 'ks', email: 'rao@x.in', type: 'External', fromdate: '2026-04-01', todate: '2026-04-10', status: 'Sent for approval', notify: true };
  const clean = C.cleanInvite(data, map, staff); assert.equal(clean.coursecode, 'KS'); assert.equal(clean.email, 'rao@x.in');
  rejects(() => C.cleanInvite({ ...data, todate: '2026-03-01' }, map, staff), /before the from date/); rejects(() => C.cleanInvite({ ...data, email: 'x@y.z' }, map, staff), /list of staff/); rejects(() => C.cleanInvite({ ...data, status: 'Approved' }, map, staff), /Draft or Sent/);
  const sent = []; let config = { ok: 1 };
  await run(() => [stub(User, { find: () => chain(staff) }), stub(Message, { create: async () => ({}) }), stub(Invite, { exists: async () => ({ _id: 'x' }), findOneAndUpdate: (q, u) => { assert.equal(q.colid, 30); return chain({ ...clean, _id: 'i1', colid: 30, examid: 'e1', ...u.$set }); }, updateOne: async () => ({}) }), stub(mail, { config: async () => config, send: async (c, m) => sent.push(m) })], async () => {
    let res = await call('post', '/:page/exam/:examid/invites/save', 'invite-theory-examiner', { examid: 'e1' }, { data }); assert.equal(res.code, 409); assert.equal(sent.length, 0);
    res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Reject', reason: 'no', revision: 0 }); assert.equal(res.code, 400);
    res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Approve', revision: 0 }); assert.equal(res.data.emailed, true); assert.equal(sent[0].to, 'rao@x.in');
    config = null; res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Approve', revision: 0 }); assert.equal(res.data.status, 'Approved'); assert.match(res.data.emailError, /email configuration/i);
  });
  assert(!C.inviteMail(exam, { ...clean, name: '<b>x' }).html.includes('<b>x'));
});
test('each invite page only reaches its own kind of course', async () => {
  const page = 'invite-theory-examiner', seen = [], staff = { email: 'rao@x.in', name: 'Dr Rao' }, note = q => { seen.push(q); return chain([]); };
  await run(() => [stub(Invite, { find: note, findOne: q => { seen.push(q); return chain(null); }, exists: async () => null, create: async d => d }), stub(Message, { find: note, findOne: q => { seen.push(q); return chain(null); } }), stub(User, { find: () => chain([staff]) })], async () => {
    const at = '/:page/exam/:examid/invites', p = { examid: 'e1', id: 'i1' }, codes = async pg => (await call('get', at, pg, p)).data.courses.map(c => c.coursecode);
    const practical = await codes('invite-examiner'), theory = await codes(page); assert.deepEqual(practical, ['KP']); assert(theory.includes('KS')); assert(!theory.includes('KP')); assert.equal(seen[0].coursetype, 'Practical'); assert.deepEqual(seen[1].coursetype, { $ne: 'Practical' });
    const save = (coursecode, pg = page) => call('post', `${at}/save`, pg, p, { data: { coursecode, email: staff.email, type: 'External', fromdate: '2026-04-01', todate: '2026-04-05', status: 'Draft' } });
    assert.match((await save('kp')).data.message, /Only theory courses/); assert.equal((await save('KS')).data.invite.coursecode, 'KS'); assert.match((await save('KS', 'invite-examiner')).data.message, /Only practical courses/); assert.equal((await save('KP', 'invite-examiner')).data.invite.coursetype, 'Practical');
    seen.length = 0; assert.equal((await call('post', '/:page/invites/:id/delete', page, p, {})).code, 404); assert.equal((await call('post', `${at}/:id/cancel`, page, p, { reason: 'Not free' })).code, 404); assert.equal((await call('get', '/:page/message/:id', page, p)).code, 404); await call('get', '/:page/exam/:examid/message-log', page, p);
    assert.equal(seen.length, 5); seen.forEach(q => { assert.equal(q.colid, 30); assert.deepEqual(q.coursetype, { $ne: 'Practical' }); });
  });
});
test('message log, WhatsApp through Ping and cancelling', async () => {
  const ping = require('../controllers/pingwhatsappsendctlrds'), logs = [], sent = [], pinged = [], sets = [];
  let invite = { _id: 'i1', colid: 30, examid: 'e1', name: 'Dr Rao', email: 'rao@x.in', course: 'Kriya', coursecode: 'KS', type: 'External', status: 'Approved', revision: 0, notifiedAt: new Date('2026-01-01') }, config = { ok: 1 }, accepted = false, reply = { status: 'Accepted', messageid: 'w1' };
  const templates = [{ _id: 't1', templatename: 'Exam invite', noofvariables: 2, variablenames: 'Name, Course' }];
  await run(() => [stub(Invite, { find: () => chain([invite]), findOne: q => { assert.equal(q.colid, 30); return chain(!q.status || (q.status.$in || [q.status]).includes(invite.status) ? invite : null); }, findOneAndUpdate: (q, u) => chain(q.revision === invite.revision && q.status === invite.status ? (invite = { ...invite, ...u.$set, revision: invite.revision + 1 }) : null), updateOne: async (q, u) => { sets.push(u.$set); } }),
    stub(Message, { create: async m => { assert.equal(m.colid, 30); logs.push(m); }, find: q => { assert.equal(q.colid, 30); return chain(logs); }, findOne: q => { assert.equal(q.colid, 30); return chain(null); } }), stub(User, { findOne: q => { assert.equal(q.colid, 30); return chain({ phone: '9876543210' }); } }), stub(Paper, { exists: async () => accepted }),
    stub(mail, { config: async () => config, send: async (c, m) => { if (config.bad) throw new Error('refused'); sent.push(m); } }),
    stub(ping, { options: async (req, res) => { assert.equal(req.user.colid, 30); res.json({ configs: [{ _id: 'c1' }], templates, balance: 5 }); }, sendDirect: async (req, res) => { pinged.push(req.body); if (reply.error402) return res.status(402).json({ error: 'Insufficient WhatsApp credits' }); return res.json({ recipients: [reply], balance: 4 }); } })], async () => {
    const at = '/:page/exam/:examid/invites/:id', p = { examid: 'e1', id: 'i1' }, page = 'invite-examiner', log = async () => (await call('get', '/:page/exam/:examid/message-log', page, p)).data.messages;
    assert.deepEqual((await log()).map(m => [m.earlier, m.kind]), [[true, 'Invitation']]);
    await call('post', `${at}/notify`, page, p, {}); assert.equal(logs[0].status, 'Sent'); assert.equal(logs[0].createdBy, 'coe@x.in'); assert.match(logs[0].body, /Dr Rao/); assert.equal((await log()).length, 1);
    config = { bad: 1 }; assert.equal((await call('post', `${at}/notify`, page, p, {})).code, 502); assert.deepEqual([logs[1].status, logs[1].error], ['Failed', 'refused']);
    config = null; assert.equal((await call('post', `${at}/notify`, page, p, {})).code, 409); assert.equal(logs[2].status, 'Failed'); config = { ok: 1 };
    assert.equal((await call('get', `${at}/whatsapp`, page, p)).data.phone, '9876543210');
    const wa = extra => call('post', `${at}/whatsapp`, page, p, { configid: 'c1', templateid: 't1', phone: '98765 43210', values: ['Dr Rao', 'Kriya'], ...extra });
    for (const [bad, msg] of [[{ configid: 'x' }, /configuration/], [{ templateid: 'x' }, /template/], [{ phone: '123' }, /valid WhatsApp number/], [{ values: ['a', ' '] }, /every value/], [{ values: ['a', 'b\nc'] }, /line breaks/], [{ language: 'E1' }, /Language/]]) assert.match((await wa(bad)).data.message, msg);
    assert.equal(pinged.length, 0);
    assert.deepEqual((await wa()).data, { status: 'Sent', to: '919876543210', balance: 4, error: '' }); assert.equal(logs[3].channel, 'WhatsApp'); assert.match(logs[3].body, /Course: Kriya/); assert(sets.at(-1).whatsappAt);
    reply = { status: 'Unknown', error: 'Check Ping' }; assert.equal((await wa()).data.status, 'Unconfirmed'); reply = { status: 'Failed', error: 'No' }; assert.equal((await wa()).code, 502); reply = { error402: true }; assert.match((await wa()).data.message, /credits/); assert.equal(logs.at(-1).status, 'Failed');
    const cancel = body => call('post', `${at}/cancel`, page, p, { reason: 'Not available', revision: 0, email: true, ...body });
    assert.equal((await cancel({ reason: 'no' })).code, 400); assert.equal((await cancel({ revision: 4 })).code, 409); accepted = true; assert.match((await cancel()).data.message, /already accepted/); accepted = false;
    const done = await cancel(); assert.equal(done.data.invite.status, 'Cancelled'); assert.equal(done.data.emailed, true); assert.match(sent.at(-1).subject, /cancelled/); assert.equal(logs.at(-1).kind, 'Cancellation');
    assert.match((await cancel({ revision: 1 })).data.message, /already cancelled/); assert.equal((await call('post', `${at}/notify`, page, p, {})).code, 404);
    reply = { status: 'Accepted' }; await wa(); assert.equal(logs.at(-1).kind, 'Cancellation'); assert.equal((await call('get', '/:page/exam/:examid/message-log', 'submit-paper', p)).code, 404);
  });
});
test('files are recognised by content, and paper setters only reach their own files', async () => {
  rejects(() => C.cleanFile({ name: 'a.pdf', data: Buffer.from('<script>').toString('base64') }, ['pdf'], 8), /Only PDF/);
  assert.equal(C.cleanFile({ name: 'x".exe', data: png }, ['png'], 2).name, 'x_.png');
  const file = { purpose: 'question', inviteid: 'other', name: 'a.png', mime: 'image/png', data: Buffer.from('x') };
  await run(() => [stub(File, { findOne: () => chain(file) }), stub(Invite, { find: q => { assert.equal(q.email, 'coe@x.in'); assert.equal(q.status, 'Approved'); return chain([{ _id: 'mine', examid: 'e1', coursecode: 'KS' }]); } })], async () => {
    assert.equal((await call('get', '/:page/file/:id', 'submit-paper', { id: 'f' })).code, 404);
    assert.equal((await call('get', '/:page/file/:id', 'setter-order', { id: 'f' })).code, 404);
    file.inviteid = 'mine'; assert((await call('get', '/:page/file/:id', 'submit-paper', { id: 'f' })).sent);
  });
});
test('question paper keeps the BAMS pattern, needs every question to submit, and respects the dates', async () => {
  const blank = C.blankQuestions(); assert.equal(blank.length, 32); assert.equal(blank.reduce((t, q) => t + q.marks, 0), 100);
  const full = blank.map(q => ({ ...q, marks: 99, text: 'Q', options: q.options.map(() => 'o') }));
  assert.equal(C.cleanQuestions(full, true)[0].marks, 1); rejects(() => C.cleanQuestions(full.slice(1), true), /Missing: 1.1/); rejects(() => C.cleanQuestions([{ ...full[0], options: ['a'] }, ...full.slice(1)], true), /four options/);
  let old = null, saved;
  const invite = { _id: 'i1', examid: 'e1', course: 'Kriya', coursecode: 'KS', email: 'coe@x.in', name: 'C', fromdate: '2000-01-01', todate: '2999-01-01' };
  await run(() => [stub(Invite, { find: () => chain([invite]) }), stub(Paper, { findOne: () => chain(old), create: async d => (saved = { ...d, revision: 0 }) })], async () => {
    const save = (id = 'i1') => call('post', '/:page/mine/:invite/:type/save', 'submit-paper', { invite: id, type: 'Paper 1' }, { questions: full, submit: true });
    assert.equal((await save('i2')).code, 404);
    assert.equal((await save()).data.status, 'Submitted'); assert.equal(saved.colid, 30);
    old = { status: 'Submitted' }; assert.equal((await save()).code, 409);
    old = null; invite.todate = '2000-01-02'; assert.match((await save()).data.message, /closed/);
  });
});
test('accept and reject only move submitted papers', async () => {
  const seen = []; await run(() => [stub(Paper, { findOneAndUpdate: (q, u) => { seen.push([q.status, u.$set.status]); return chain(q.revision === 1 ? { status: u.$set.status } : null); } })], async () => {
    const go = b => call('post', '/:page/papers/:id/decide', 'paper-selection', { id: 'p' }, b);
    assert.equal((await go({ decision: 'Accept', revision: 1 })).data.status, 'Accepted'); assert.equal((await go({ decision: 'Accept', revision: 0 })).code, 409); assert.equal((await go({ decision: 'Reject', revision: 1 })).code, 400);
    assert.deepEqual(seen[0], ['Submitted', 'Accepted']);
  });
});
test('barcodes: numbers already used are replaced', async () => {
  let turn = 0, rows = [];
  await run(() => [stub(Barcode, { find: q => chain(q.code ? (turn++ < 3 ? q.code.$in.map(code => ({ code })) : []) : []), insertMany: async r => { rows = r; } })], async () => {
    const res = await call('post', '/:page/exam/:examid/barcodes', 'barcodes', { examid: 'e1' }, { coursecode: 'KS', type: 'Paper 1' });
    assert.equal(res.code || 200, 200); assert.equal(turn, 4); assert.equal(rows.length, 1); assert.match(rows[0].code, /^\d{6}$/);
  });
});
test('barcodes: one stable unique code per seated student of the course', async () => {
  let rows = []; assert.equal(new Set(C.newCodes(500, new Set())).size, 500);
  await run(() => [stub(Barcode, { find: q => chain(q.code ? [] : rows), insertMany: async r => { rows = r; } })], async () => {
    const go = b => call('post', '/:page/exam/:examid/barcodes', 'barcodes', { examid: 'e1' }, b);
    const one = await go({ coursecode: 'KS', type: 'Paper 1' }); assert.deepEqual(one.data.labels.map(l => l.regno), ['R10']); assert.match(one.data.labels[0].code, /^\d{6}$/);
    const two = await go({ coursecode: 'KS', type: 'Paper 1' }); assert.equal(two.data.created, 0); assert.equal(two.data.labels[0].code, one.data.labels[0].code);
    assert.equal((await go({ coursecode: 'KS', type: 'Paper 9' })).code, 400);
  });
});
test('marks pages cover separate courses and check marks', async () => {
  await run(() => [stub(Marks, { find: () => chain([]), findOne: () => chain(null), create: async d => ({ ...d, revision: 0 }) })], async () => {
    for (const [page, code] of [['internal-marks', 'KS'], ['elective-marks', 'YG'], ['practical-marks', 'KP']]) assert.deepEqual((await call('get', '/:page/exam/:examid/courses', page, { examid: 'e1' })).data.courses.map(c => c.coursecode), [code]);
    const at = '/:page/exam/:examid/marks/:coursecode', go = (page, code, body) => call('post', `${at}/save`, page, { examid: 'e1', coursecode: code }, body);
    assert.equal((await call('get', at, 'internal-marks', { examid: 'e1', coursecode: 'YG' })).code, 409);
    assert.deepEqual((await call('get', at, 'elective-marks', { examid: 'e1', coursecode: 'YG' })).data.students.map(s => s.regno), ['R10', 'R2']);
    assert.match((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Present', marks: 51 } } })).data.message, /maximum is 50/);
    assert.match((await go('internal-marks', 'KS', { maxmarks: 50, entries: {}, submit: true })).data.message, /no attendance or marks/);
    assert.equal((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Not opted' } } })).code, 400);
    assert.equal((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Present', marks: 40 } }, submit: true })).data.submitted, true);
  });
});
test('marksheet adds internal to external and keeps drafts pending', () => {
  const papers = [{ coursecode: 'KS', passpercent: 50 }], sheet = o => [{ studentid: 's1', subjects: [{ paperid: 'p', coursecode: 'KS', max: 100, pass: 50, obtained: 45, result: 'Fail', ...o }] }];
  const ks = { _id: 'm', kind: 'Internal', coursecode: 'KS', maxmarks: 50, submitted: true, entries: { s1: { status: 'Present', marks: 35 } } }, lab = { _id: 'l', kind: 'Practical', coursecode: 'KP', course: 'Lab', maxmarks: 100, submitted: true, entries: { s1: { status: 'Present', marks: 60 } } };
  const [m] = C.combineMarksheets(sheet(), papers, [ks, lab]); assert.deepEqual([m.total, m.max, m.result], [140, 250, 'Pass']); assert.equal(m.subjects[0].internal, 35);
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, submitted: false }])[0].result, 'Incomplete');
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, entries: { s1: { status: 'Absent' } } }])[0].subjects[0].obtained, 45);
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, entries: { s1: { status: 'Not opted' } } }, lab])[0].subjects.length, 1);
});
test('every page is in the menu, routes, Help and AI help', () => {
  const fs = require('fs'), read = p => fs.readFileSync(require('path').join(__dirname, p), 'utf8'), files = ['../../ep3-main/src/App.js', '../../ep3-main/src/pages/menuall.js', '../../ep3-main/src/pages/HelpDocumentationPages.jsx', '../services/aiHelpKnowledge.js'].map(read);
  for (const p of conduct.pages) for (const f of files) assert(f.includes(`/pre-exam-ayurveda/${p}`), p);
});
