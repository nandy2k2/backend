const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const { Workflow, WorkflowLock, Application } = require('../Models/hostelapplicationflowds');
const Room = require('../Models/hostelroommapds'), Assignment = require('../Models/hostelbedassignmentmapds'), LegacyRequest = require('../Models/hostelbedrequestds'), User = require('../Models/user');
const logic = require('../services/hostelApplication');
const paths = { workflow: '/hostel-application-workflow', review: '/hostel-application-approvals' };
const oid = value => { if (typeof value !== 'string' || !mongoose.isValidObjectId(value)) throw Error('Invalid record'); return value; };
const conflict = () => Object.assign(Error('This application changed or was already processed. Reload and try again.'), { status: 409 });
async function transaction(fn) { const session = await mongoose.startSession(); try { return await session.withTransaction(() => fn(session)); } finally { await session.endSession(); } }
async function can(actor, view) {
  if (/^Sysadmin$/i.test(actor.role)) return true;
  if (await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: paths[view] })) return false;
  return /^All$/i.test(actor.role) || await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: paths[view], access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, paths[view]);
}
const wrap = (view, fn) => async (req, res) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const person = await User.findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled colid regno phone academicyear program programcode semester').lean();
    if (!person || person.status === 0 || /^yes$/i.test(person.isdisabled || '')) return res.sendStatus(403);
    const actor = { ...person, colid: login.colid };
    if (view === 'student') {
      if (!/^Student$/i.test(actor.role) || Number(login.authenticationcolid || actor.colid) !== Number(actor.colid)) return res.sendStatus(403);
    } else if (/^Student$/i.test(actor.role) || !await can(actor, view)) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store'); await fn(req, res, actor);
  } catch (error) {
    const duplicate = error.code === 11000;
    res.status(error.status || (duplicate ? 409 : error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' ? 401 : 400)).json({ message: duplicate ? 'A bed or application was allocated concurrently. Reload availability before continuing.' : /Index build failed|E11000|duplicate key/i.test(error.message) ? 'Existing duplicate active hostel allocations must be resolved before automatic allocation can be enabled.' : error.message });
  }
};
const event = (actor, action, extra = {}) => ({ action, actorid: String(actor._id), actor: actor.name, email: actor.email, date: new Date(), ...extra });
async function notify(actor, recipient, title, link) { try { await require('../Models/userinboxnotification').create({ colid: actor.colid, recipient, title, text: 'Open Hostel application to view details.', link }); } catch { /* The application history remains authoritative. */ } }
async function available(colid, roomid, session, roomtype) {
  const query = { colid, status: 'Active', ...(roomid ? { _id: roomid } : {}), ...(roomtype ? { roomtype } : {}) };
  const find = (Model, q) => session ? Model.find(q).session(session).lean() : Model.find(q).lean();
  const rooms = await find(Room, query), ids = rooms.map(r => r._id);
  const assignments = await find(Assignment, { colid, roomid: { $in: ids }, status: 'Active' });
  const requests = await find(LegacyRequest, { colid, roomid: { $in: ids }, status: 'Pending' });
  return rooms.map(room => ({ ...room, availablebeds: logic.beds(room, assignments, requests) }));
}
router.get('/rooms', wrap('student', async (req, res, actor) => {
  const type = logic.text(req.query.roomtype);
  const roomtypes = (await Room.distinct('roomtype', { colid: actor.colid, status: 'Active' })).filter(Boolean).sort();
  const rooms = type ? await available(actor.colid, undefined, undefined, type) : [];
  const flow = await Workflow.exists({ colid: actor.colid, active: 'Yes' });
  res.json({ roomtypes, workflowready: Boolean(flow), rooms: rooms.filter(r => r.availablebeds.length).map(r => ({ _id: r._id, buildingname: r.buildingname, block: r.block, floor: r.floor, roomno: r.roomno, roomtype: r.roomtype, hosteltype: r.hosteltype, guesttype: r.guesttype, residenttype: r.residenttype, noofbeds: r.noofbeds, roomrentpermonth: r.roomrentpermonth, available: r.availablebeds.length })) });
}));
router.get('/mine', wrap('student', async (req, res, actor) => {
  res.json({ student: actor, rows: await Application.find({ colid: actor.colid, studentid: actor._id }).sort({ createdAt: -1 }).lean(), assignments: await Assignment.find({ colid: actor.colid, ...logic.identity(actor), status: 'Active' }).lean() });
}));
router.post('/apply', wrap('student', async (req, res, actor) => {
  const roomid = oid(req.body.roomid), key = logic.text(req.body.requestkey), comments = logic.text(req.body.comments);
  if (!key || key.length > 100 || comments.length > 5000) throw Error('Invalid application details');
  await Application.init(); await Workflow.init(); let row, repeated = false;
  await transaction(async session => {
    row = await Application.findOne({ colid: actor.colid, studentid: actor._id, requestkey: key }).session(session);
    if (row) { repeated = true; return; }
    if (await Assignment.exists({ colid: actor.colid, ...logic.identity(actor), status: 'Active' }).session(session)) throw Error('You already have an active hostel bed allocation');
    if (await Application.exists({ colid: actor.colid, studentid: actor._id, status: 'Pending' }).session(session) || await LegacyRequest.exists({ colid: actor.colid, ...logic.identity(actor), status: 'Pending' }).session(session)) throw Error('You already have a pending hostel application');
    const room = (await available(actor.colid, roomid, session))[0];
    if (!room || !room.availablebeds.length) throw Error('This room is no longer available. Refresh available rooms.');
    const flow = await Workflow.findOne({ colid: actor.colid, active: 'Yes' }).session(session).lean();
    if (!flow) throw Error('No active hostel application approval workflow is configured');
    const people = await User.find({ colid: actor.colid, _id: { $in: flow.levels.map(l => l.userid) } }).select('name email role status isdisabled').session(session).lean();
    const levels = logic.route(flow, people, actor._id);
    const touched = await Workflow.updateOne({ _id: flow._id, colid: actor.colid, revision: flow.revision, active: 'Yes' }, { $inc: { uses: 1 } }, { session });
    if (!touched.matchedCount) throw conflict();
    [row] = await Application.create([{ colid: actor.colid, studentid: actor._id, student: actor.name, email: actor.email, phone: actor.phone, regno: actor.regno, academicyear: actor.academicyear, program: actor.program, programcode: actor.programcode, semester: actor.semester, roomid: room._id, ...Object.fromEntries(['buildingname','block','floor','roomno','roomtype'].map(k => [k,room[k]])), comments, requestkey: key, workflowid: flow._id, workflowname: flow.name, levels, currentreviewerid: levels[0].userid, currentreviewer: levels[0].email, history: [event(actor, 'Submitted')] }], { session });
  });
  if (!repeated) await notify(actor, row.currentreviewer, 'Hostel application awaiting approval', paths.review);
  res.json({ message: repeated ? 'Application was already submitted' : 'Hostel application submitted', row });
}));
router.post('/cancel', wrap('student', async (req, res, actor) => {
  const row = await Application.findOneAndUpdate({ _id: oid(req.body.id), colid: actor.colid, studentid: actor._id, status: 'Pending', revision: req.body.revision }, { $set: { status: 'Cancelled', currentreviewerid: '', currentreviewer: '' }, $inc: { revision: 1 }, $push: { history: event(actor, 'Cancelled') } }, { new: true });
  if (!row) throw conflict(); res.json({ message: 'Application cancelled', row });
}));
router.get('/workflows', wrap('workflow', async (req, res, actor) => res.json({ rows: await Workflow.find({ colid: actor.colid }).sort({ createdAt: -1 }).lean() })));
router.get('/approvers', wrap('workflow', async (req, res, actor) => {
  const search = new RegExp(logic.text(req.query.search).slice(0,100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  res.json({ rows: await User.find({ colid: actor.colid, role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i }, $or: [{ name: search }, { email: search }] }).select('name email').sort({ name: 1 }).limit(50).lean() });
}));
router.post('/workflow', wrap('workflow', async (req, res, actor) => {
  const body = req.body, name = logic.text(body.name);
  if (!name || name.length > 200 || !['Yes','No'].includes(body.active) || !Array.isArray(body.levels) || !body.levels.length || body.levels.length > 15) throw Error('Enter workflow name, active status and 1 to 15 approval levels');
  body.levels.forEach(l => oid(l.userid));
  await Workflow.init(); let row;
  await WorkflowLock.updateOne({ _id: actor.colid }, { $setOnInsert: { version: 0 } }, { upsert: true });
  await transaction(async session => {
    await WorkflowLock.updateOne({ _id: actor.colid }, { $inc: { version: 1 } }, { session });
    const people = await User.find({ colid: actor.colid, _id: { $in: body.levels.map(l => l.userid) } }).select('name email role status isdisabled').session(session).lean();
    const levels = logic.route({ levels: body.levels }, people, '');
    if (body.active === 'Yes') await Workflow.updateMany({ colid: actor.colid, active: 'Yes', ...(body.id ? { _id: { $ne: oid(body.id) } } : {}) }, { $set: { active: 'No' }, $inc: { revision: 1 } }, { session });
    if (body.id) { row = await Workflow.findOneAndUpdate({ _id: oid(body.id), colid: actor.colid, revision: body.revision }, { $set: { name, active: body.active, levels }, $inc: { revision: 1 } }, { new: true, session, runValidators: true }); if (!row) throw conflict(); }
    else [row] = await Workflow.create([{ colid: actor.colid, name, active: body.active, levels }], { session });
  });
  res.json({ message: 'Workflow saved. Existing applications keep their submitted approval route.', row });
}));
router.get('/requests', wrap('review', async (req, res, actor) => {
  const query = { colid: actor.colid };
  if (req.query.tab === 'Completed') Object.assign(query, { 'history.actorid': String(actor._id), history: { $elemMatch: { actorid: String(actor._id), action: 'Reviewed' } } });
  else Object.assign(query, { status: 'Pending', currentreviewerid: String(actor._id) });
  const search = logic.text(req.query.search).slice(0,100);
  if (search) { const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); query.$or = ['student','regno','programcode','buildingname','roomno','roomtype'].map(f => ({ [f]: regex })); }
  const rows = await Application.find(query).sort({ createdAt: -1 }).lean();
  res.json({ rows: rows.map(row => ({ ...row, canreview: row.status === 'Pending' && row.currentreviewerid === String(actor._id) })) });
}));
router.post('/review', wrap('review', async (req, res, actor) => {
  const comments = logic.text(req.body.comments), action = req.body.decision;
  if (comments.length > 5000 || action === 'Rejected' && !comments) throw Error('Enter rejection comments (up to 5000 characters)');
  // These indexes also protect allocations created by existing hostel screens.
  if (action === 'Approved') try { await Assignment.init(); } catch { throw Error('Resolve duplicate active hostel bed/student allocations before automatic allocation can be enabled'); }
  let row;
  await transaction(async session => {
    row = await Application.findOne({ _id: oid(req.body.id), colid: actor.colid }).session(session);
    if (!row || row.revision !== req.body.revision) throw conflict();
    const next = logic.decision(row.toObject(), actor._id, action);
    if (next.status === 'Approved') {
      const student = await User.findOne({ _id: row.studentid, colid: actor.colid, role: /^Student$/i }).session(session).lean();
      if (!student || student.status === 0 || /^yes$/i.test(student.isdisabled || '')) throw Error('Student record is no longer active');
      if (await Assignment.exists({ colid: actor.colid, ...logic.identity(student), status: 'Active' }).session(session)) throw Error('Student already has an active bed allocation');
      const room = (await available(actor.colid, row.roomid, session))[0];
      if (!room || room.roomtype !== row.roomtype || !room.availablebeds.length) throw Error('No available bed remains in the requested room, or its type changed. The application remains pending. The student can cancel and apply for another room.');
      const locked = await Room.updateOne({ _id: room._id, colid: actor.colid, status: 'Active', noofbeds: room.noofbeds, roomtype: row.roomtype }, { $inc: { __v: 1 } }, { session });
      if (!locked.matchedCount) throw conflict();
      const bedno = room.availablebeds[0];
      const [assignment] = await Assignment.create([{ ...Object.fromEntries(['buildingid','buildingname','hosteltype','guesttype','block','floor','roomno','roomtype','residenttype'].map(k => [k,room[k]])), roomid: room._id, colid: actor.colid, bedno, studentid: student._id, student: student.name, studentemail: student.email, studentphone: student.phone, programcode: student.programcode, program: student.program, regno: student.regno, status: 'Active', user: actor.email }], { session });
      row.assignmentid = assignment._id; row.bedno = bedno;
    }
    row.history.push(event(actor, 'Reviewed', { decision: action, comments, level: row.step + 1 }));
    Object.assign(row, next); row.revision++; await row.save({ session });
  });
  await notify(actor, row.status === 'Pending' ? row.currentreviewer : row.email, 'Hostel application ' + (row.status === 'Pending' ? 'awaiting approval' : row.status.toLowerCase()), row.status === 'Pending' ? paths.review : '/student-hostel-application');
  res.json({ message: row.status === 'Approved' ? `Approved and allocated bed ${row.bedno}` : row.status === 'Rejected' ? 'Application rejected' : 'Approved at this level; sent to next approver', row: { ...row.toObject(), canreview: row.status === 'Pending' && row.currentreviewerid === String(actor._id) } });
}));
module.exports = router;
module.exports.testing = { available, can, wrap };
