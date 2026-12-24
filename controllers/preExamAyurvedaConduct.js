// Pre Exam Ayurveda, exam conduct routes. Attached to the router in preExamAyurveda.js, so its login, page access and colid guard applies to all of them.
const Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds'), Exam = require('../Models/preexamayurvedads'), Ticket = require('../Models/preexamayurvedahallticketds'), User = require('../Models/user');
const { Invite, Message, CourseFile, File, Paper, Barcode, Marks } = require('../Models/preexamayurvedaconductds');
const R = require('../services/preExamAyurvedaRules'), C = require('../services/preExamAyurvedaConductRules'), D = require('../services/preExamAyurvedaData');
const F = require('../services/ayurvedaPaperFormats');

const pages = ['seat-numbers', 'hall-ticket', 'invite-examiner', 'invite-theory-examiner', 'approve-examiner', 'course-files', 'setter-order', ...F.submitPages, 'paper-selection', 'barcodes', ...Object.keys(C.kinds)];
// Two pages share the invites: one for practical courses only, one for all other (theory) courses.
const inviting = ['invite-examiner', 'invite-theory-examiner'];
const forTheory = req => req.params.page === 'invite-theory-examiner';
const inviteKind = req => ({ coursetype: forTheory(req) ? { $ne: 'Practical' } : 'Practical' });
const fitsPage = (req, course) => (course.coursetype === 'Practical') !== forTheory(req);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const ping = () => require('./pingwhatsappsendctlrds');
// The Ping sender is an Express handler; this calls it for one institution and returns its answer.
const pingCall = (action, colid, body = {}) => new Promise((resolve, reject) => {
  let status = 200;
  Promise.resolve(action({ user: { colid }, body, query: {} }, { status(code) { status = code; return this; }, json(data) { if (status >= 400) reject(new Error(data?.error || 'Ping request failed')); else resolve(data); } })).catch(reject);
});
const mail = () => require('../services/crm2DocApprovalMail').deps;

function attach(router, { handle, who, exact, only, ids, examOf, rollWithPhotos, examCode }) {
  const scope = (req, exam) => ({ colid: req.actor.colid, examid: String(exam._id) });
  const reasonOf = (req, label) => { const r = R.text(req.body?.reason, 300); if (r.length < 5) throw R.fail(`Give ${label} of at least 5 characters`); return r; };
  const reload = 'This record was changed by someone else. Reload and try again.';
  const { staffOf, institutionOf, takes, bySeat } = D;

  const coursesOf = (req, exam) => D.coursesOf(req.actor.colid, exam);
  const courseIn = (list, code) => { const c = list.find(x => R.same(x.coursecode, code)); if (!c) throw R.fail('Choose a course of this exam'); return c; };
  // Approved candidates only.
  const approvedOf = async (req, exam) => (await rollWithPhotos(req.actor.colid, exam)).filter(r => r.status === 'Approved');

  router.get('/:page/exam/:examid/courses', handle(async (req, res) => {
    only(req, 'course-files', 'paper-selection', 'barcodes', ...Object.keys(C.kinds));
    const exam = await examOf(req), kind = C.kinds[req.params.page]; let courses = await coursesOf(req, exam);
    if (kind) {
      const sheets = await Marks.find(scope(req, exam)).select('coursecode submitted maxmarks').lean();
      courses = courses.filter(c => c.mapped && kind.match(c)).map(c => { const s = sheets.find(x => R.same(x.coursecode, c.coursecode)); return { ...c, sheet: s ? (s.submitted ? 'Submitted' : 'Draft') : '' }; });
    }
    res.json({ exam, courses });
  }));

  // ---------- Seat numbers and hall tickets ----------
  router.get('/:page/exam/:examid/seats', handle(async (req, res) => {
    only(req, 'seat-numbers');
    const exam = await examOf(req), all = await rollWithPhotos(req.actor.colid, exam), roll = all.filter(r => r.status === 'Approved').sort(bySeat), prefix = `${exam.examcode}-`;
    res.json({ exam, roll, waiting: all.length - roll.length, suggest: { prefix, start: C.nextSeat(all.map(r => r.seatno), prefix), digits: 4 } });
  }));
  router.post('/:page/exam/:examid/seats/generate', handle(async (req, res) => {
    only(req, 'seat-numbers');
    const exam = await examOf(req), where = scope(req, exam), regenerate = req.body?.regenerate === true;
    const approved = await Roll.find({ ...where, status: 'Approved' }).select('regno seatno').lean();
    if (!approved.length) throw R.fail('No eligible students. Approve students on Confirm students for exam first.');
    const target = regenerate ? approved : approved.filter(r => !r.seatno);
    if (!target.length) throw R.fail('Every eligible student already has a seat number');
    const list = C.seatNumbers(target, req.body || {}), targetIds = target.map(r => r._id);
    const taken = await Roll.findOne({ colid: req.actor.colid, seatno: { $in: list.map(l => l.seatno) }, _id: { $nin: targetIds } }).select('seatno').lean();
    if (taken) throw R.fail(`Seat number ${taken.seatno} is already used. Change the prefix or the start number.`, 409);
    if (regenerate) await Roll.updateMany({ ...where, _id: { $in: targetIds } }, { $unset: { seatno: 1 } });
    await Roll.bulkWrite(list.map(l => ({ updateOne: { filter: { _id: l._id, ...where, seatno: { $exists: false } }, update: { $set: { seatno: l.seatno } } } })));
    res.json({ generated: list.length });
  }));
  // Hall tickets of one or many exams together. Details not saved yet are suggested from Institution details.
  const ticketOf = async colid => {
    const [saved, ins] = await Promise.all([Ticket.findOne({ colid }).lean(), institutionOf(colid)]);
    return { name: saved?.name || ins.university || ins.name, address: saved?.address || ins.address, email: saved?.email || '', website: saved?.website || '', faculty: saved?.faculty || '', instructions: saved?.instructions?.length ? saved.instructions : R.ticketInstructions, logo: ins.logo, saved: !!saved, revision: saved?.revision || 0 };
  };
  const examsOf = async (req, list) => {
    if (!list.length) throw R.fail('Select at least one exam');
    if (list.length > 100) throw R.fail('Select at most 100 exams at a time');
    const exams = await Exam.find({ _id: { $in: list }, colid: req.actor.colid }).sort({ startdate: 1, examname: 1 }).lean();
    if (exams.length !== list.length) throw R.fail('An exam was not found. Reload the page.', 404);
    return exams;
  };
  router.post('/:page/halltickets', handle(async (req, res) => {
    only(req, 'hall-ticket');
    const colid = req.actor.colid, exams = await examsOf(req, ids(req.body?.examids)), sets = [];
    const [settings, sched] = await Promise.all([ticketOf(colid), Sched.find({ colid, examid: { $in: exams.map(e => String(e._id)) } }).sort({ examdate: 1, examtime: 1 }).lean()]);
    for (const e of exams) {
      const exam = { ...e, _id: String(e._id), examcode: examCode(e) }, approved = (await approvedOf(req, exam)).sort(bySeat);
      sets.push({
        exam, noSeat: approved.filter(r => !r.seatno).length, schedule: sched.filter(s => s.examid === exam._id),
        roll: approved.filter(r => r.seatno).map(r => ({ studentid: r.studentid, seatno: r.seatno, regno: r.regno, name: r.name, photo: r.photo, category: r.category, courses: r.courses }))
      });
    }
    res.json({ settings, sets });
  }));
  router.post('/:page/halltickets/settings', handle(async (req, res) => {
    only(req, 'hall-ticket');
    const colid = req.actor.colid, data = R.cleanTicket(req.body?.settings || {}), revision = Number(req.body?.revision) || 0;
    const lines = (Array.isArray(req.body?.exams) ? req.body.exams : []).slice(0, 100).map(x => ({ id: String(x?.id || ''), ticketspeciality: String(x?.speciality ?? '').trim(), ticketstandard: String(x?.standard ?? '').trim() }));
    if (lines.some(l => l.ticketspeciality.length > 120 || l.ticketstandard.length > 160)) throw R.fail('Speciality can have at most 120 characters and Year/Semester of Std. at most 160');
    if (lines.length) await examsOf(req, [...new Set(lines.map(l => l.id))]);
    // A first save creates the record (the unique colid stops two first saves); later saves need the revision that was loaded.
    if (revision) {
      const saved = await Ticket.findOneAndUpdate({ colid, revision }, { $set: { ...data, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
      if (!saved) throw R.fail(reload, 409);
    } else {
      if (await Ticket.exists({ colid })) throw R.fail(reload, 409);
      await Ticket.create({ ...data, colid, revision: 1, updatedBy: who(req.actor) });
    }
    if (lines.length) await Exam.bulkWrite(lines.map(l => ({ updateOne: { filter: { _id: l.id, colid }, update: { $set: { ticketspeciality: l.ticketspeciality, ticketstandard: l.ticketstandard } } } })));
    res.json({ ok: true });
  }));

  // ---------- Examiner invites and approval ----------
  // The log never blocks sending: a message that went out must not be reported as failed because its log entry could not be saved.
  const logMessage = (invite, by, entry) => Message.create({ colid: invite.colid, examid: invite.examid, inviteid: String(invite._id), name: invite.name, course: invite.course, coursecode: invite.coursecode, coursetype: invite.coursetype, createdBy: by, ...entry, error: String(entry.error || '').slice(0, 500) }).catch(err => console.warn(`Examiner message log not saved: ${err.message}`));
  async function sendMail(invite, exam, by, order) {
    const { attachments = [], ...info } = order || {}, cancelled = invite.status === 'Cancelled', m = cancelled ? C.cancelMail(exam, invite) : C.inviteMail(exam, invite, order && info);
    const entry = { channel: 'Email', kind: cancelled ? 'Cancellation' : order ? 'Order' : 'Invitation', to: invite.email, subject: m.subject, body: m.html };
    const config = await mail().config(invite.colid);
    if (!config) { const error = 'No active email configuration was found for this institution. Add one in Email configuration first.'; await logMessage(invite, by, { ...entry, status: 'Failed', error }); throw R.fail(error, 409); }
    try { await mail().send(config, { to: invite.email, subject: m.subject, html: m.html, ...(attachments.length ? { attachments } : {}) }); }
    catch (err) { await logMessage(invite, by, { ...entry, status: 'Failed', error: err.message }); throw R.fail(`The email to ${invite.email} could not be sent: ${err.message}`, 502); }
    await logMessage(invite, by, { ...entry, status: 'Sent' });
  }
  const inviteById = async (req, id, extra = {}) => { const i = await Invite.findOne({ _id: id, colid: req.actor.colid, ...inviteKind(req), ...extra }).lean(); if (!i) throw R.fail('Invite not found', 404); return i; };
  const inviteCourses = async (req, exam) => (await coursesOf(req, exam)).filter(c => fitsPage(req, c));
  router.get('/:page/exam/:examid/invites', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req);
    const [invites, courses, staff] = await Promise.all([Invite.find({ ...scope(req, exam), ...inviteKind(req) }).sort({ coursecode: 1, name: 1 }).lean(), inviteCourses(req, exam), staffOf(req.actor.colid)]);
    res.json({ exam, invites, courses, staff });
  }));
  router.post('/:page/exam/:examid/invites/save', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), where = scope(req, exam), id = req.body?.id, old = id ? await inviteById(req, id, { examid: where.examid }) : null;
    if (old?.status === 'Approved') {
      // An approved invite is locked, except for giving the examiner more time.
      const todate = R.text(req.body?.data?.todate, 10);
      if (!R.validDay(todate) || todate < old.fromdate) throw R.fail('To date must be a valid date on or after the from date');
      const saved = await Invite.findOneAndUpdate({ _id: id, ...where, status: 'Approved', revision: Number(req.body.revision) }, { $set: { todate, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
      if (!saved) throw R.fail(reload, 409);
      return res.json({ invite: saved });
    }
    const courses = await coursesOf(req, exam);
    const chosen = courses.find(c => R.same(c.coursecode, req.body?.data?.coursecode));
    if (chosen && !fitsPage(req, chosen)) throw R.fail(forTheory(req) ? 'Only theory courses can be chosen here. Use Invite practical examiner for practical courses.' : 'Only practical courses can be chosen here. Use Invite theory examiner for theory courses.');
    const data = C.cleanInvite(req.body?.data || {}, courses, await staffOf(req.actor.colid));
    if (await Invite.exists({ ...where, coursecode: data.coursecode, email: data.email, ...(id ? { _id: { $ne: id } } : {}) })) throw R.fail(`${data.name} is already invited for ${data.coursecode} in this exam. If that invite was cancelled, use Invite again on it.`, 409);
    const overlap = await Invite.findOne({ colid: req.actor.colid, email: data.email, status: { $nin: ['Rejected', 'Cancelled'] }, fromdate: { $lte: data.todate }, todate: { $gte: data.fromdate }, ...(id ? { _id: { $ne: id } } : {}) }).lean();
    const warning = overlap ? `${data.name} also has ${overlap.coursecode} from ${C.day(overlap.fromdate)} to ${C.day(overlap.todate)}.` : '';
    const set = { ...data, reason: '', decidedBy: '', cancelledBy: '', cancelledAt: null, ...(old?.status === 'Cancelled' ? { notifiedAt: null, notifyError: '', orderSentAt: null, whatsappAt: null } : {}), updatedBy: who(req.actor) };
    if (id) {
      const saved = await Invite.findOneAndUpdate({ _id: id, ...where, status: { $ne: 'Approved' }, revision: Number(req.body.revision) }, { $set: set, $inc: { revision: 1 } }, { new: true }).lean();
      if (!saved) throw R.fail(reload, 409);
      return res.json({ invite: saved, warning });
    }
    res.json({ invite: await Invite.create({ ...set, ...where, createdBy: who(req.actor) }), warning });
  }));
  router.post('/:page/invites/:id/delete', handle(async (req, res) => {
    only(req, ...inviting);
    const invite = await inviteById(req, req.params.id);
    if (await Paper.exists({ colid: req.actor.colid, inviteid: String(invite._id) })) throw R.fail('This examiner has already started a question paper, so the invite cannot be deleted', 409);
    await Invite.deleteOne({ _id: invite._id, colid: req.actor.colid });
    res.json({ ok: true });
  }));
  // Cancelling keeps the invite and its log, and takes the course away from the examiner at once.
  router.post('/:page/exam/:examid/invites/:id/cancel', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), where = scope(req, exam), reason = reasonOf(req, 'a reason'), old = await inviteById(req, req.params.id, { examid: where.examid });
    if (!['Sent for approval', 'Approved'].includes(old.status)) throw R.fail(old.status === 'Cancelled' ? 'This invite is already cancelled' : 'Only invites that are waiting for approval or approved can be cancelled', 409);
    if (await Paper.exists({ colid: where.colid, inviteid: String(old._id), status: 'Accepted' })) throw R.fail('A question paper of this examiner is already accepted, so the invite cannot be cancelled', 409);
    const invite = await Invite.findOneAndUpdate({ _id: old._id, ...where, status: old.status, revision: Number(req.body.revision) }, { $set: { status: 'Cancelled', reason, cancelledBy: who(req.actor), cancelledAt: new Date(), notifyError: '', updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!invite) throw R.fail(reload, 409);
    let emailed = false, emailError = '';
    if (req.body.email === true) { try { await sendMail(invite, exam, who(req.actor)); emailed = true; } catch (err) { emailError = err.message; await Invite.updateOne({ _id: invite._id, colid: where.colid }, { $set: { notifyError: emailError } }); } }
    res.json({ invite, emailed, emailError });
  }));

  // ---------- WhatsApp through Ping ----------
  const canMessage = { status: { $in: ['Approved', 'Cancelled'] } };
  router.get('/:page/exam/:examid/invites/:id/whatsapp', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), invite = await inviteById(req, req.params.id, { examid: String(exam._id), ...canMessage });
    const [options, user, last] = await Promise.all([pingCall(ping().options, invite.colid), User.findOne({ colid: invite.colid, email: exact(invite.email) }).select('phone').lean(), Message.findOne({ colid: invite.colid, inviteid: String(invite._id), channel: 'WhatsApp' }).sort({ createdAt: -1 }).select('status createdAt to').lean()]);
    res.json({ ...options, phone: String(user?.phone || ''), last });
  }));
  router.post('/:page/exam/:examid/invites/:id/whatsapp', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), invite = await inviteById(req, req.params.id, { examid: String(exam._id), ...canMessage }), by = who(req.actor);
    const options = await pingCall(ping().options, invite.colid), config = options.configs.find(c => String(c._id) === String(req.body?.configid)), template = options.templates.find(t => String(t._id) === String(req.body?.templateid));
    if (!config) throw R.fail('Choose an active Ping configuration');
    const m = C.cleanWhatsapp(req.body || {}, template), entry = { channel: 'WhatsApp', kind: invite.status === 'Cancelled' ? 'Cancellation' : 'Invitation', to: m.phone, subject: template.templatename, body: m.values.map((v, i) => `${String(template.variablenames || '').split(',')[i]?.trim() || `Value ${i + 1}`}: ${v}`).join('\n') };
    let result;
    try { result = await pingCall(ping().sendDirect, invite.colid, { configid: String(config._id), templateid: String(template._id), language: m.language, values: m.values, mobileNumbers: m.phone, user: by }); }
    catch (err) { await logMessage(invite, by, { ...entry, status: 'Failed', error: err.message }); throw R.fail(`WhatsApp not sent: ${err.message}`, 409); }
    const row = result.recipients?.[0] || {}, status = row.status === 'Accepted' ? 'Sent' : row.status === 'Unknown' ? 'Unconfirmed' : 'Failed';
    await logMessage(invite, by, { ...entry, status, error: row.error, messageid: row.messageid });
    if (status === 'Failed') throw R.fail(`WhatsApp not sent: ${row.error || 'Ping refused the message'}`, 502);
    if (status === 'Sent') await Invite.updateOne({ _id: invite._id, colid: invite.colid }, { $set: { whatsappAt: new Date() } });
    res.json({ status, to: m.phone, balance: result.balance, error: row.error || '' });
  }));

  // ---------- Message log ----------
  router.get('/:page/exam/:examid/message-log', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), where = scope(req, exam);
    const [messages, invites] = await Promise.all([Message.find({ ...where, ...inviteKind(req) }).select('-body').sort({ createdAt: -1 }).limit(2000).lean(), Invite.find({ ...where, ...inviteKind(req) }).lean()]);
    // Emails sent before this log existed only left their last date on the invite, so they are shown without a text.
    const has = (i, kind) => messages.some(m => m.inviteid === String(i._id) && m.channel === 'Email' && m.kind === kind);
    const earlier = invites.flatMap(i => [['Invitation', i.notifiedAt], ['Order', i.orderSentAt]].filter(([kind, at]) => at && !has(i, kind)).map(([kind, at]) => ({ _id: `${i._id}-${kind}`, earlier: true, inviteid: String(i._id), channel: 'Email', kind, to: i.email, name: i.name, course: i.course, coursecode: i.coursecode, subject: '', status: 'Sent', createdAt: at })));
    res.json({ messages: [...messages, ...earlier].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) });
  }));
  router.get('/:page/message/:id', handle(async (req, res) => {
    only(req, ...inviting);
    const message = await Message.findOne({ _id: req.params.id, colid: req.actor.colid, ...inviteKind(req) }).lean();
    if (!message) throw R.fail('Message not found', 404);
    res.json({ message });
  }));
  router.get('/:page/approvals', handle(async (req, res) => {
    only(req, 'approve-examiner');
    const colid = req.actor.colid, invites = await Invite.find({ colid, status: { $nin: ['Draft', 'Cancelled'] } }).sort({ updatedAt: -1 }).limit(2000).lean();
    const exams = new Map((await Exam.find({ colid, _id: { $in: [...new Set(invites.map(i => i.examid))] } }).lean()).map(e => [String(e._id), { ...e, examcode: examCode(e) }]));
    res.json({ invites: invites.map(i => { const e = exams.get(i.examid); return { ...i, examname: e?.examname || 'Deleted exam', examcode: e?.examcode || '', academicyear: e?.academicyear || '', programcode: e?.programcode || '', semester: e?.semester || '' }; }) });
  }));
  router.post('/:page/approvals/:id/decide', handle(async (req, res) => {
    only(req, 'approve-examiner');
    const colid = req.actor.colid, approve = req.body?.decision === 'Approve';
    if (!approve && req.body?.decision !== 'Reject') throw R.fail('Choose Approve or Reject');
    const reason = approve ? '' : reasonOf(req, 'a reason');
    const invite = await Invite.findOneAndUpdate({ _id: req.params.id, colid, status: 'Sent for approval', revision: Number(req.body.revision) }, { $set: { status: approve ? 'Approved' : 'Rejected', reason, decidedBy: who(req.actor), decidedAt: new Date() }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!invite) throw R.fail('This invite is no longer waiting for approval. Reload the page.', 409);
    let emailed = false, emailError = '';
    if (approve && invite.notify) {
      // A failed email never undoes the approval; it is shown and can be sent again from the invite page.
      try { const e = await Exam.findOne({ _id: invite.examid, colid }).lean(); await sendMail(invite, { ...e, examcode: examCode(e || {}) }, who(req.actor)); emailed = true; } catch (err) { emailError = err.message; }
      await Invite.updateOne({ _id: invite._id, colid }, { $set: emailed ? { notifiedAt: new Date(), notifyError: '' } : { notifyError: emailError } });
    }
    res.json({ status: invite.status, emailed, emailError });
  }));
  router.post('/:page/exam/:examid/invites/:id/notify', handle(async (req, res) => {
    only(req, ...inviting);
    const exam = await examOf(req), invite = await inviteById(req, req.params.id, { examid: String(exam._id), status: 'Approved' });
    await sendMail(invite, exam, who(req.actor));
    await Invite.updateOne({ _id: invite._id, colid: req.actor.colid }, { $set: { notifiedAt: new Date(), notifyError: '' } });
    res.json({ ok: true, to: invite.email });
  }));

  // ---------- Syllabus, paper format and files ----------
  router.get('/:page/exam/:examid/course-files', handle(async (req, res) => {
    only(req, 'course-files');
    const exam = await examOf(req), [courses, files] = await Promise.all([coursesOf(req, exam), CourseFile.find(scope(req, exam)).lean()]);
    res.json({ exam, courses, files });
  }));
  router.post('/:page/exam/:examid/course-files/save', handle(async (req, res) => {
    only(req, 'course-files');
    const exam = await examOf(req), where = scope(req, exam), kind = req.body?.kind;
    if (!['syllabus', 'format'].includes(kind)) throw R.fail('Choose syllabus or paper format');
    const course = courseIn(await coursesOf(req, exam), req.body?.coursecode), file = C.cleanFile(req.body?.file, ['pdf', 'docx', 'doc'], 8), key = { ...where, coursecode: course.coursecode, kind };
    const old = await CourseFile.findOne(key).lean(), saved = await File.create({ ...where, ...file, purpose: 'course', coursecode: course.coursecode, createdBy: who(req.actor) });
    await CourseFile.updateOne(key, { $set: { course: course.course, fileid: String(saved._id), name: file.name, size: file.size, updatedBy: who(req.actor) } }, { upsert: true });
    if (old) await File.deleteOne({ _id: old.fileid, colid: req.actor.colid });
    res.json({ ok: true, name: file.name });
  }));
  router.post('/:page/exam/:examid/course-files/delete', handle(async (req, res) => {
    only(req, 'course-files');
    const exam = await examOf(req), row = await CourseFile.findOneAndDelete({ ...scope(req, exam), _id: req.body?.id });
    if (!row) throw R.fail('File not found', 404);
    await File.deleteOne({ _id: row.fileid, colid: req.actor.colid });
    res.json({ ok: true });
  }));
  const myInvites = req => Invite.find({ colid: req.actor.colid, email: String(req.actor.email || '').trim().toLowerCase(), status: 'Approved' }).lean();
  router.get('/:page/file/:id', handle(async (req, res) => {
    only(req, 'course-files', 'setter-order', ...F.submitPages, 'paper-selection');
    const file = await File.findOne({ _id: req.params.id, colid: req.actor.colid }).lean();
    if (!file) throw R.fail('File not found', 404);
    if (file.purpose === 'question' && ![...F.submitPages, 'paper-selection'].includes(req.params.page)) throw R.fail('File not found', 404);
    if (F.submitPages.includes(req.params.page)) {
      // Paper setters only get their own question images and the files of courses they are appointed for.
      const mine = await myInvites(req), ok = file.purpose === 'question' ? mine.some(i => String(i._id) === file.inviteid) : mine.some(i => i.examid === file.examid && R.same(i.coursecode, file.coursecode));
      if (!ok) throw R.fail('File not found', 404);
    }
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data.buffer || file.data);
    res.set('Content-Type', file.mime); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename="${file.name}"`);
    res.send(data);
  }));

  // ---------- Paper setter order ----------
  const datesOf = course => (course?.papers || []).map(p => `${p.type}: ${C.day(p.examdate)}`).join(', ');
  router.get('/:page/exam/:examid/orders', handle(async (req, res) => {
    only(req, 'setter-order');
    const exam = await examOf(req), where = scope(req, exam);
    const [invites, files, courses, papers] = await Promise.all([Invite.find({ ...where, status: 'Approved' }).sort({ coursecode: 1, name: 1 }).lean(), CourseFile.find(where).lean(), coursesOf(req, exam), Paper.find(where).select('inviteid type status').lean()]);
    res.json({ exam, orders: invites.map(i => ({ ...i, files: files.filter(f => R.same(f.coursecode, i.coursecode)), dates: courses.find(c => R.same(c.coursecode, i.coursecode))?.papers || [], papers: papers.filter(p => p.inviteid === String(i._id)) })) });
  }));
  router.post('/:page/exam/:examid/orders/notify', handle(async (req, res) => {
    only(req, 'setter-order');
    const exam = await examOf(req), where = scope(req, exam), list = ids(req.body?.ids).slice(0, 100);
    if (!list.length) throw R.fail('Select at least one paper setter');
    const [invites, files, courses] = await Promise.all([Invite.find({ ...where, _id: { $in: list }, status: 'Approved' }).lean(), CourseFile.find(where).lean(), coursesOf(req, exam)]);
    if (invites.length !== list.length) throw R.fail('Some selected paper setters are no longer approved. Reload the page.', 409);
    const errors = []; let sent = 0;
    for (const invite of invites) {
      const mine = files.filter(f => R.same(f.coursecode, invite.coursecode)), stored = await File.find({ colid: req.actor.colid, _id: { $in: mine.map(f => f.fileid) } }).lean();
      try {
        await sendMail(invite, exam, who(req.actor), { dates: datesOf(courses.find(c => R.same(c.coursecode, invite.coursecode))), files: mine.map(f => `${f.kind === 'syllabus' ? 'Syllabus' : 'Paper format'} (${f.name})`).join(', '), attachments: stored.map(f => ({ filename: f.name, content: Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data.buffer || f.data), contentType: f.mime })) });
        await Invite.updateOne({ _id: invite._id, colid: req.actor.colid }, { $set: { orderSentAt: new Date() } }); sent++;
      } catch (err) { if (err.status === 409) throw err; errors.push(err.message); }
    }
    res.json({ sent, errors });
  }));

  // ---------- Submit paper: only the signed-in user's own approved courses ----------
  const mineById = async (req, id) => { const i = (await myInvites(req)).find(x => String(x._id) === String(id)); if (!i) throw R.fail('This course is not assigned to you', 404); return i; };
  const typesOf = course => (course?.papers?.length ? [...new Set(course.papers.map(p => p.type))] : [course?.coursetype === 'Practical' ? 'Practical' : 'Paper 1']);
  const closedBy = (invite, paper) => (paper?.status === 'Submitted' || paper?.status === 'Accepted' ? `This paper is already ${paper.status.toLowerCase()}` : paper?.status === 'Rejected' ? '' : today() < invite.fromdate ? `Paper submission opens on ${C.day(invite.fromdate)}` : today() > invite.todate ? `Paper submission closed on ${C.day(invite.todate)}` : '');
  // Each Submit paper page writes one format. A paper started in another format can be replaced while it is still open.
  const pageFormat = req => F.byPage('submit', req.params.page), otherFormat = (req, paper) => (paper && F.keyOf(paper) !== pageFormat(req) ? F.formats[F.keyOf(paper)] : null);
  const letterheadOf = async colid => { const [ins, t] = await Promise.all([institutionOf(colid), Ticket.findOne({ colid }).select('name faculty').lean()]); return { ...ins, heading: t?.name || ins.university || ins.name, faculty: t?.faculty || '' }; };
  router.get('/:page/mine', handle(async (req, res) => {
    only(req, ...F.submitPages);
    const colid = req.actor.colid, invites = await myInvites(req), examIds = [...new Set(invites.map(i => i.examid))];
    const [exams, files, papers] = await Promise.all([Exam.find({ colid, _id: { $in: examIds } }).lean(), CourseFile.find({ colid, examid: { $in: examIds } }).lean(), Paper.find({ colid, inviteid: { $in: invites.map(i => String(i._id)) } }).select('-questions').lean()]);
    const courses = new Map(await Promise.all(exams.map(async e => [String(e._id), await coursesOf(req, e)])));
    res.json({ items: invites.filter(i => courses.has(i.examid)).map(i => {
      const e = exams.find(x => String(x._id) === i.examid), course = courses.get(i.examid).find(c => R.same(c.coursecode, i.coursecode)), own = papers.filter(p => p.inviteid === String(i._id));
      return { _id: String(i._id), course: i.course, coursecode: i.coursecode, coursetype: i.coursetype, type: i.type, fromdate: i.fromdate, todate: i.todate, examname: e.examname, examcode: examCode(e), program: e.program, programcode: e.programcode, semester: e.semester, academicyear: e.academicyear, files: files.filter(f => f.examid === i.examid && R.same(f.coursecode, i.coursecode)), papers: typesOf(course).map(type => { const p = own.find(x => x.type === type); return { type, examdate: course?.papers.find(x => x.type === type)?.examdate || '', status: p?.status || 'Not started', remark: p?.remark || '', closed: closedBy(i, p), other: otherFormat(req, p)?.submitTitle || '' }; }) };
    }) });
  }));
  router.get('/:page/mine/:invite/:type', handle(async (req, res) => {
    only(req, ...F.submitPages);
    const invite = await mineById(req, req.params.invite), exam = await Exam.findOne({ _id: invite.examid, colid: req.actor.colid }).lean();
    if (!exam) throw R.fail('Exam not found', 404);
    const course = (await coursesOf(req, exam)).find(c => R.same(c.coursecode, invite.coursecode));
    if (!typesOf(course).includes(req.params.type)) throw R.fail('This paper is not in the exam schedule', 404);
    const paper = await Paper.findOne({ colid: req.actor.colid, inviteid: String(invite._id), type: req.params.type }).lean();
    const other = otherFormat(req, paper), slot = course?.papers.find(p => p.type === req.params.type), format = pageFormat(req), f = F.formats[format];
    if (other && closedBy(invite, paper)) throw R.fail(`This paper was written on ${other.submitTitle}. Open it there.`, 409);
    res.json({ exam: { ...exam, examcode: examCode(exam) }, institution: await letterheadOf(req.actor.colid), closed: closedBy(invite, paper), examdate: slot?.examdate || '', examtime: slot?.examtime || '', examendtime: slot?.examendtime || '', replaces: other?.submitTitle || '', paper: paper && !other ? { ...paper, format } : { course: invite.course, coursecode: invite.coursecode, type: req.params.type, format, pattern: f.pattern, instructions: f.instructions || C.defaultInstructions, questions: C.blankQuestions(f.pattern), status: 'Not started', revision: paper?.revision || 0 } });
  }));
  async function openPaper(req) {
    const invite = await mineById(req, req.params.invite), key = { colid: req.actor.colid, inviteid: String(invite._id), type: req.params.type }, old = await Paper.findOne(key).lean(), closed = closedBy(invite, old);
    if (closed) throw R.fail(closed, 409);
    return { invite, key, old };
  }
  router.post('/:page/mine/:invite/:type/image', handle(async (req, res) => {
    only(req, ...F.submitPages);
    const { invite } = await openPaper(req), file = C.cleanFile(req.body?.file, ['png', 'jpg'], 2);
    if (await File.countDocuments({ colid: req.actor.colid, inviteid: String(invite._id) }) >= 300) throw R.fail('Too many images were uploaded for this course');
    const saved = await File.create({ colid: req.actor.colid, examid: invite.examid, inviteid: String(invite._id), coursecode: invite.coursecode, purpose: 'question', ...file, createdBy: who(req.actor) });
    res.json({ id: String(saved._id) });
  }));
  router.post('/:page/mine/:invite/:type/save', handle(async (req, res) => {
    only(req, ...F.submitPages);
    const { invite, key, old } = await openPaper(req), submit = req.body?.submit === true;
    if (!old) { const exam = await Exam.findOne({ _id: invite.examid, colid: req.actor.colid }).lean(), course = exam && (await coursesOf(req, exam)).find(c => R.same(c.coursecode, invite.coursecode)); if (!exam || !typesOf(course).includes(req.params.type)) throw R.fail('This paper is not in the exam schedule', 404); }
    const format = pageFormat(req), other = otherFormat(req, old);
    if (other && req.body?.replace !== true) throw R.fail(`This paper was started on ${other.submitTitle}. Reload before saving.`, 409);
    const questions = C.cleanQuestions(req.body?.questions, submit, F.formats[format].pattern), images = [...new Set(questions.flatMap(q => q.images))];
    if (images.length && await File.countDocuments({ _id: { $in: images }, colid: req.actor.colid, inviteid: String(invite._id), purpose: 'question' }) !== images.length) throw R.fail('An image is missing. Remove it and add it again.');
    const set = { questions, format, pattern: F.formats[format].pattern, instructions: R.text(req.body?.instructions, 2000), course: invite.course, coursecode: invite.coursecode, email: invite.email, name: invite.name, updatedBy: who(req.actor), ...(submit ? { status: 'Submitted', submittedAt: new Date() } : {}) };
    if (!old) { const p = await Paper.create({ ...set, ...key, examid: invite.examid, createdBy: who(req.actor) }); return res.json({ revision: p.revision, status: p.status }); }
    const saved = await Paper.findOneAndUpdate({ _id: old._id, colid: req.actor.colid, status: { $in: ['Draft', 'Rejected'] }, revision: Number(req.body.revision) }, { $set: set, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('This paper was changed in another window. Reload and try again.', 409);
    res.json({ revision: saved.revision, status: saved.status });
  }));

  // ---------- Paper selection ----------
  router.get('/:page/exam/:examid/papers/:coursecode', handle(async (req, res) => {
    only(req, 'paper-selection');
    const exam = await examOf(req), where = { ...scope(req, exam), coursecode: exact(req.params.coursecode) };
    const [invites, papers, institution] = await Promise.all([Invite.find({ ...where, status: 'Approved' }).sort({ name: 1 }).lean(), Paper.find({ ...where, status: { $in: ['Submitted', 'Accepted', 'Rejected'] } }).sort({ type: 1, submittedAt: 1 }).lean(), letterheadOf(req.actor.colid)]);
    const sent = new Set(papers.map(p => p.inviteid));
    res.json({ exam, institution, papers: papers.map(p => ({ ...p, format: F.keyOf(p), formatlabel: F.formats[F.keyOf(p)].label, invite: invites.find(i => String(i._id) === p.inviteid) || null })), waiting: invites.filter(i => !sent.has(String(i._id))) });
  }));
  router.post('/:page/papers/:id/decide', handle(async (req, res) => {
    only(req, 'paper-selection');
    const move = { Accept: ['Submitted', 'Accepted'], Reject: ['Submitted', 'Rejected'], Undo: ['Accepted', 'Submitted'] }[req.body?.decision];
    if (!move) throw R.fail('Choose Accept or Reject');
    const remark = req.body.decision === 'Reject' ? reasonOf(req, 'a reason') : '';
    const saved = await Paper.findOneAndUpdate({ _id: req.params.id, colid: req.actor.colid, status: move[0], revision: Number(req.body.revision) }, { $set: { status: move[1], remark, decidedBy: who(req.actor), decidedAt: new Date() }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('This paper has already moved. Reload the page.', 409);
    res.json({ status: saved.status });
  }));

  // ---------- Answer book barcodes ----------
  router.post('/:page/exam/:examid/barcodes', handle(async (req, res) => {
    only(req, 'barcodes');
    const exam = await examOf(req), course = courseIn(await coursesOf(req, exam), req.body?.coursecode), type = R.text(req.body?.type, 20), paper = course.papers.find(p => p.type === type);
    if (course.papers.length ? !paper : type) throw R.fail('Choose a paper from the exam schedule of this course');
    const students = (await approvedOf(req, exam)).filter(r => takes(r, course.coursecode)).sort(bySeat), ready = students.filter(r => r.seatno), key = { ...scope(req, exam), coursecode: course.coursecode, type };
    const have = await Barcode.find(key).lean(), done = new Set(have.map(b => b.studentid)), missing = ready.filter(r => !done.has(r.studentid));
    if (missing.length) {
      const codes = [], seen = new Set();
      for (let turn = 0; codes.length < missing.length && turn < 25; turn++) {
        const tried = C.newCodes(missing.length - codes.length, seen); tried.forEach(x => seen.add(x));
        const taken = new Set((await Barcode.find({ colid: req.actor.colid, code: { $in: tried } }).select('code').lean()).map(b => b.code));
        codes.push(...tried.filter(x => !taken.has(x)));
      }
      if (codes.length < missing.length) throw R.fail('New barcode numbers could not be created. Please try again.', 409);
      const rows = missing.map((r, i) => ({ ...key, studentid: r.studentid, code: codes[i], createdBy: who(req.actor) }));
      await Barcode.insertMany(rows); have.push(...rows);
    }
    const codeOf = new Map(have.map(b => [b.studentid, b.code]));
    res.json({ exam, course, paper: paper || null, noSeat: students.length - ready.length, created: missing.length, labels: ready.map(r => ({ studentid: r.studentid, seatno: r.seatno, regno: r.regno, name: r.name, code: codeOf.get(r.studentid) })) });
  }));

  // ---------- Internal, elective and practical marks ----------
  const byExaminers = 'This course is allocated to examiners on Ayurveda Practical > Practical allocation. Marks are entered and unlocked there.';
  async function sheetFor(req) {
    only(req, ...Object.keys(C.kinds));
    const exam = await examOf(req), kind = C.kinds[req.params.page], course = (await coursesOf(req, exam)).find(c => R.same(c.coursecode, req.params.coursecode));
    if (!course || !course.mapped || !kind.match(course)) throw R.fail(`This page is only for ${kind.label} courses of the regulation course map`, 409);
    const students = (await approvedOf(req, exam)).filter(r => takes(r, course.coursecode)).sort(bySeat).map(r => ({ studentid: r.studentid, seatno: r.seatno || '', regno: r.regno, rollno: r.rollno || '', name: r.name, category: r.category }));
    const key = { ...scope(req, exam), coursecode: course.coursecode };
    const allocated = kind.kind === 'Practical' && !!await require('../Models/ayurvedapracticalds').PracticalOrder.exists(key);
    return { exam, kind, course, students, key, allocated, sheet: await Marks.findOne(key).lean() };
  }
  router.get('/:page/exam/:examid/marks/:coursecode', handle(async (req, res) => {
    const { exam, course, students, sheet, allocated } = await sheetFor(req);
    res.json({ exam, course, students, allocated, sheet: sheet || { maxmarks: '', entries: {}, submitted: false, revision: 0 } });
  }));
  router.post('/:page/exam/:examid/marks/:coursecode/save', handle(async (req, res) => {
    const { kind, course, students, key, sheet, allocated } = await sheetFor(req), submit = req.body?.submit === true;
    if (allocated) throw R.fail(byExaminers, 409);
    if (sheet?.submitted) throw R.fail('These marks are submitted. Reopen them to make changes.', 409);
    const set = { ...C.cleanMarks(req.body || {}, students, kind.kind), kind: kind.kind, course: course.course, submitted: submit, ...(submit ? { submittedAt: new Date() } : {}), updatedBy: who(req.actor) };
    if (!sheet) { const s = await Marks.create({ ...set, ...key, createdBy: who(req.actor) }); return res.json({ revision: s.revision, submitted: s.submitted }); }
    const saved = await Marks.findOneAndUpdate({ _id: sheet._id, colid: req.actor.colid, submitted: false, revision: Number(req.body.revision) }, { $set: set, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('These marks were changed by someone else. Reload and try again.', 409);
    res.json({ revision: saved.revision, submitted: saved.submitted });
  }));
  router.post('/:page/exam/:examid/marks/:coursecode/reopen', handle(async (req, res) => {
    const { sheet, allocated } = await sheetFor(req), reopenReason = reasonOf(req, 'a reason');
    if (allocated) throw R.fail(byExaminers, 409);
    const saved = sheet && await Marks.findOneAndUpdate({ _id: sheet._id, colid: req.actor.colid, submitted: true }, { $set: { submitted: false, reopenReason, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('These marks are not submitted', 409);
    res.json({ revision: saved.revision, submitted: false });
  }));
}
module.exports = { pages, attach };
