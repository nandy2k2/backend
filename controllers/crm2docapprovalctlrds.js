// CRM 2 lead document approval setup (/api/v2/crm2-doc-approval): approval workflows with ordered steps and approvers,
// and their assignment to academic years and programs. Staff login, colid from the token; needs page access to the
// Lead document approval dashboard or CRM 2 Admin Dashboard 2 (All / Sysadmin always).
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const { masterModels } = require('../Models/crm2ds');
const { Workflow, WorkflowAssignment: Assign, ApprovalRequest: Request } = require('../Models/crm2docapprovalds');
const { Lead } = require('../Models/crm2ds');
const approval = require('../services/crm2DocApproval');
const { canOpen } = require('../services/crm2PageAccess');

const PAGES = ['/crm2-lead-doc-approval', '/crm2-admin-dashboard-2'];
const NOT_STAFF = /^(Student|Agent|Publisher)$/i;
const text = v => String(v ?? '').trim();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const oid = v => { if (!mongoose.isValidObjectId(v)) throw fail('Invalid record'); return new mongoose.Types.ObjectId(String(v)); };
const key = v => text(v).toLowerCase().replace(/\s+/g, ' ');

const router = express.Router();
// gate: true = setup pages (workflows) need page access; false = any staff login (approver inbox), req.admin tells if
// the user also manages document approval (sees every request, can skip optional steps, can scan documents).
const guard = (fn, gate = true) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = text(req.get('authorization') || req.body?.token || req.query.token).replace(/^Bearer\s+/i, '');
    const identity = jwt.verify(token, process.env.JWT_SECRET);
    const actor = await User.findOne({ colid: Number(identity.colid), email: text(identity.user || identity.email).toLowerCase(), role: { $not: NOT_STAFF } }).select('_id role colid email name').lean();
    if (!actor) throw fail('Authorized staff login required', 401);
    req.admin = await canOpen(actor, PAGES);
    if (gate && !req.admin) throw fail('You do not have access to Lead document approval. Ask an admin to grant /crm2-lead-doc-approval in Menu access.', 403);
    req.actor = actor; req.colid = actor.colid;
    await fn(req, res);
  } catch (e) {
    const status = e.name === 'JsonWebTokenError' || e.name === 'TokenExpiredError' ? 401 : e.status || (e.code === 11000 ? 409 : 400);
    res.status(status).json({ success: false, message: e.code === 11000 ? 'A workflow with this name already exists' : e.message });
  }
};
const wrap = fn => guard(fn, true), staff = fn => guard(fn, false);

// Counts shown on the workflow cards.
async function withCounts(colid, workflows) {
  const rows = await Assign.aggregate([{ $match: { colid, workflowid: { $in: workflows.map(w => w._id) } } },
    { $group: { _id: '$workflowid', assignments: { $sum: 1 }, programs: { $addToSet: '$programcode' }, years: { $addToSet: '$academicyear' } } }]);
  const by = new Map(rows.map(row => [String(row._id), row]));
  const pending = new Map((await Request.aggregate([{ $match: { colid, status: 'Pending', workflowid: { $in: workflows.map(w => w._id) } } },
    { $group: { _id: '$workflowid', pending: { $sum: 1 }, overdue: { $sum: { $cond: [{ $lt: ['$currentdue', new Date()] }, 1, 0] } } } }])).map(r => [String(r._id), r]));
  return workflows.map(w => {
    const row = by.get(String(w._id)), open = pending.get(String(w._id));
    return { ...w, stepcount: (w.steps || []).length, assignments: row?.assignments || 0, programs: row?.programs.length || 0, years: (row?.years || []).sort().reverse(), pending: open?.pending || 0, overdue: open?.overdue || 0 };
  });
}

router.get('/options', wrap(async (req, res) => {
  const [programs, users, documenttypes] = await Promise.all([
    Program.find({ colid: req.colid }).select('program programcode year').lean(),
    User.find({ colid: req.colid, role: { $not: NOT_STAFF } }).select('name email role department').sort({ name: 1 }).limit(3000).lean(),
    masterModels.document.find({ colid: req.colid, status: 'Active' }).select('name').sort({ name: 1 }).limit(500).lean()
  ]);
  const byCode = new Map();
  for (const p of programs) {
    const code = text(p.programcode); if (!code) continue;
    const row = byCode.get(code.toLowerCase()) || { programcode: code, program: text(p.program) || code, years: [] };
    if (text(p.year) && !row.years.includes(text(p.year))) row.years.push(text(p.year));
    byCode.set(code.toLowerCase(), row);
  }
  res.json({
    success: true,
    years: [...new Set(programs.map(p => text(p.year)).filter(Boolean))].sort().reverse(),
    programs: [...byCode.values()].sort((a, b) => a.program.localeCompare(b.program)),
    users: users.filter(u => text(u.email)).map(u => ({ email: text(u.email).toLowerCase(), name: text(u.name) || text(u.email), role: text(u.role), department: text(u.department) })),
    roles: [...new Set(users.map(u => text(u.role)).filter(r => r && !/^(All|Sysadmin)$/i.test(r)))].sort(),
    documenttypes: documenttypes.map(d => text(d.name)).filter(Boolean)
  });
}));

router.get('/workflows', wrap(async (req, res) => {
  const workflows = await Workflow.find({ colid: req.colid }).sort({ updatedAt: -1 }).lean();
  const data = await withCounts(req.colid, workflows);
  const [assignments, programs, mine] = await Promise.all([Assign.countDocuments({ colid: req.colid }), Assign.distinct('programcode', { colid: req.colid }), Request.countDocuments(approval.mineQuery(req.actor))]);
  res.json({ success: true, data, summary: { workflows: data.length, active: data.filter(w => w.status === 'Active').length, assignments, programs: programs.length,
    pending: data.reduce((t, w) => t + w.pending, 0), overdue: data.reduce((t, w) => t + w.overdue, 0), mine } });
}));

router.post('/workflows/save', wrap(async (req, res) => {
  const body = req.body || {};
  const name = text(body.name);
  if (name.length < 3 || name.length > 120) throw fail('Workflow name must be 3 to 120 characters');
  const steps = Array.isArray(body.steps) ? body.steps : [];
  if (!steps.length) throw fail('Add at least one approval step');
  if (steps.length > 20) throw fail('A workflow can have at most 20 steps');
  const emails = steps.filter(s => s.approvertype !== 'Role').map(s => text(s.approver).toLowerCase());
  const staff = new Map((await User.find({ colid: req.colid, email: { $in: emails }, role: { $not: NOT_STAFF } }).select('email name').lean()).map(u => [text(u.email).toLowerCase(), u]));
  const clean = steps.map((s, i) => {
    const label = text(s.name), type = s.approvertype === 'Role' ? 'Role' : 'User', approver = type === 'User' ? text(s.approver).toLowerCase() : text(s.approver);
    if (!label) throw fail(`Step ${i + 1}: enter a step name`);
    if (!approver) throw fail(`Step ${i + 1}: choose the approver`);
    if (type === 'User' && !staff.has(approver)) throw fail(`Step ${i + 1}: ${approver} is not a staff user of this institution`);
    if (type === 'Role' && /^(Student|Agent|Publisher)$/i.test(approver)) throw fail(`Step ${i + 1}: ${approver} cannot approve documents`);
    const days = s.days === '' || s.days === undefined ? 2 : Number(s.days);
    if (!Number.isInteger(days) || days < 0 || days > 365) throw fail(`Step ${i + 1}: days to approve must be a whole number from 0 to 365`);
    return { order: i + 1, name: label, approvertype: type, approver, approvername: type === 'User' ? text(staff.get(approver).name) || approver : approver, days, mandatory: s.mandatory !== false };
  });
  const set = {
    name, namekey: key(name), description: text(body.description).slice(0, 1000),
    documenttypes: [...new Set((Array.isArray(body.documenttypes) ? body.documenttypes : []).map(text).filter(Boolean))].slice(0, 200),
    steps: clean, status: body.status === 'Inactive' ? 'Inactive' : 'Active', updatedby: req.actor.email,
    notifyapprovers: body.notifyapprovers !== false, notifylead: body.notifylead !== false, remindoverdue: body.remindoverdue !== false,
    // Site address for the links in alert emails (FRONTEND_URL wins when set), so a deployed site links to its own domain.
    ...(/^https?:\/\/[^\s/]+$/i.test(text(req.get?.('origin'))) ? { appurl: text(req.get('origin')) } : {})
  };
  let saved;
  if (body._id) {
    saved = await Workflow.findOneAndUpdate({ _id: oid(body._id), colid: req.colid }, { $set: set }, { new: true, runValidators: true }).lean();
    if (!saved) throw fail('Workflow not found', 404);
  } else saved = (await Workflow.create({ ...set, colid: req.colid, createdby: req.actor.email })).toObject();
  res.json({ success: true, message: body._id ? 'Workflow saved' : 'Workflow created', data: (await withCounts(req.colid, [saved]))[0] });
}));

router.post('/workflows/:id/delete', wrap(async (req, res) => {
  const id = oid(req.params.id);
  const count = await Assign.countDocuments({ colid: req.colid, workflowid: id });
  if (count) throw fail(`This workflow is assigned to ${count} program${count === 1 ? '' : 's'}. Remove the assignments first.`, 409);
  const done = await Workflow.deleteOne({ _id: id, colid: req.colid });
  if (!done.deletedCount) throw fail('Workflow not found', 404);
  res.json({ success: true, message: 'Workflow deleted' });
}));

router.get('/workflows/:id/assignments', wrap(async (req, res) => {
  const id = oid(req.params.id);
  const workflow = await Workflow.findOne({ _id: id, colid: req.colid }).lean();
  if (!workflow) throw fail('Workflow not found', 404);
  const [rows, others, names] = await Promise.all([
    Assign.find({ colid: req.colid, workflowid: id }).sort({ academicyear: -1, program: 1 }).lean(),
    Assign.find({ colid: req.colid, workflowid: { $ne: id } }).select('academicyear programcode program workflowid').lean(),
    Workflow.find({ colid: req.colid }).select('name').lean()
  ]);
  const nameOf = new Map(names.map(w => [String(w._id), w.name]));
  res.json({ success: true, workflow: (await withCounts(req.colid, [workflow]))[0], data: rows, others: others.map(row => ({ ...row, workflowname: nameOf.get(String(row.workflowid)) || 'another workflow' })) });
}));

// Assigns the workflow to every chosen academic year x program. A program-year using another workflow moves to this one.
router.post('/workflows/:id/assign', wrap(async (req, res) => {
  const id = oid(req.params.id);
  if (!await Workflow.exists({ _id: id, colid: req.colid })) throw fail('Workflow not found', 404);
  const years = [...new Set((req.body.academicyears || []).map(text).filter(Boolean))];
  const programs = (req.body.programs || []).map(p => ({ programcode: text(p.programcode), program: text(p.program) })).filter(p => p.programcode);
  if (!years.length) throw fail('Choose at least one academic year');
  if (!programs.length) throw fail('Choose at least one program');
  if (years.length * programs.length > 2000) throw fail('Too many combinations at once; assign at most 2,000');
  const existing = await Assign.find({ colid: req.colid, academicyear: { $in: years }, programcode: { $in: programs.map(p => p.programcode) } }).select('workflowid academicyear programcode').lean();
  const moved = existing.filter(row => String(row.workflowid) !== String(id)).length;
  const unchanged = existing.length - moved;
  await Assign.bulkWrite(years.flatMap(academicyear => programs.map(p => ({ updateOne: {
    filter: { colid: req.colid, academicyear, programcode: p.programcode },
    update: { $set: { workflowid: id, program: p.program || p.programcode, createdby: req.actor.email } }, upsert: true
  } }))), { ordered: false });
  const added = years.length * programs.length - existing.length;
  res.json({ success: true, added, moved, unchanged, message: `${added} added${moved ? `, ${moved} moved from another workflow` : ''}${unchanged ? `, ${unchanged} already assigned` : ''}` });
}));

router.post('/assignments/delete', wrap(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  if (!ids.length) throw fail('Choose assignments to remove');
  const done = await Assign.deleteMany({ colid: req.colid, _id: { $in: ids.map(oid) } });
  res.json({ success: true, removed: done.deletedCount, message: `${done.deletedCount} assignment${done.deletedCount === 1 ? '' : 's'} removed` });
}));

/* ---------- approval inbox (approvers: any staff login) ---------- */
const PUBLIC_REQUEST = '-__v';
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// CRM 2 Counselor Dashboard 2: approval status of documents of the leads assigned to the signed-in counselor (read only).
router.get('/my-leads', staff(async (req, res) => {
  if (!req.admin && !(await canOpen(req.actor, ['/crm2-counselor-dashboard-2']))) throw fail('You do not have access to CRM 2 Counselor Dashboard 2', 403);
  const ids = await Lead.distinct('_id', { colid: req.colid, counselloremail: new RegExp(`^${escape(req.actor.email)}$`, 'i') });
  const rows = await Request.find({ colid: req.colid, leadid: { $in: ids } })
    .select('leadid leadname leademail leadphone academicyear program programcode documentname title url uploadedat workflowname steps currentstep currentdue status completedat updatedAt').sort({ updatedAt: -1 }).limit(1000).lean();
  const now = new Date();
  const counts = { total: rows.length, pending: 0, overdue: 0, approved: 0, sentback: 0, leads: new Set(rows.map(r => String(r.leadid))).size };
  const data = rows.map(r => {
    const step = r.steps?.[r.currentstep];
    if (r.status === 'Pending') { counts.pending += 1; if (r.currentdue && r.currentdue < now) counts.overdue += 1; }
    if (r.status === 'Approved') counts.approved += 1;
    if (r.status === 'Sent back') counts.sentback += 1;
    const remarks = [...(r.steps || [])].reverse().find(x => x.status === 'Sent back')?.remarks || '';
    return { ...r, steps: undefined, stepcount: r.steps?.length || 0, stepname: step?.name || '', approvername: step?.approvername || step?.approver || '', overdue: r.status === 'Pending' && !!r.currentdue && r.currentdue < now, remarks };
  });
  res.json({ success: true, data, counts });
}));
router.get('/inbox', staff(async (req, res) => {
  const box = ['mine', 'done', 'all'].includes(req.query.box) ? req.query.box : 'mine';
  if (box === 'all' && !req.admin) throw fail('Only document approval admins can see all requests', 403);
  const me = text(req.actor.email).toLowerCase();
  let query = box === 'mine' ? approval.mineQuery(req.actor) : box === 'done' ? { colid: req.colid, 'steps.actedby': me } : { colid: req.colid };
  if (box !== 'mine' && ['Pending', 'Approved', 'Sent back', 'Withdrawn'].includes(req.query.status)) query = { ...query, status: req.query.status };
  if (text(req.query.search)) { const rx = new RegExp(escape(req.query.search).slice(0, 100), 'i'); query = { $and: [query, { $or: [{ leadname: rx }, { leademail: rx }, { leadphone: rx }, { documentname: rx }, { program: rx }, { programcode: rx }] }] }; }
  const now = new Date();
  const [rows, mine, overdue, done, open] = await Promise.all([
    Request.find(query).select(PUBLIC_REQUEST).sort(box === 'mine' ? { currentdue: 1, createdAt: 1 } : { updatedAt: -1 }).limit(500).lean(),
    Request.countDocuments(approval.mineQuery(req.actor)),
    Request.countDocuments({ ...approval.mineQuery(req.actor), currentdue: { $lt: now } }),
    Request.countDocuments({ colid: req.colid, 'steps.actedby': me }),
    req.admin ? Request.countDocuments({ colid: req.colid, status: 'Pending' }) : null
  ]);
  res.json({ success: true, admin: req.admin, data: rows, counts: { mine, overdue, done, pending: open } });
}));
async function visibleRequest(req) {
  const row = await Request.findOne({ _id: oid(req.params.id), colid: req.colid }).lean();
  if (!row) throw fail('Approval request not found', 404);
  const me = text(req.actor.email).toLowerCase();
  const involved = row.steps.some(s => (s.approvertype === 'User' ? s.approver === me : s.approver.toLowerCase() === text(req.actor.role).toLowerCase()));
  if (!req.admin && !involved) throw fail('This document is not in your approvals', 403);
  return row;
}
router.get('/requests/:id', staff(async (req, res) => {
  const row = await visibleRequest(req);
  const [lead, history] = await Promise.all([
    Lead.findOne({ _id: row.leadid, colid: req.colid }).select('name email phone photo city state category counsellorname programsinterested').lean(),
    Request.find({ colid: req.colid, leadid: row.leadid, _id: { $ne: row._id } }).select('documentname status createdAt completedat url').sort({ createdAt: -1 }).limit(30).lean()
  ]);
  const step = row.steps[row.currentstep];
  res.json({ success: true, admin: Boolean(req.admin), data: row, lead, history, canAct: row.status === 'Pending' && approval.isApprover(step, req.actor), canSkip: row.status === 'Pending' && req.admin && step && !step.mandatory });
}));
router.post('/requests/:id/act', staff(async (req, res) => {
  await visibleRequest(req);
  const saved = await approval.act(oid(req.params.id), req.actor, req.body || {}, { admin: req.admin });
  const done = { Approved: 'Document approved', 'Sent back': 'Sent back to the lead' }[saved.status] || `Approved. Now waiting for step ${saved.currentstep + 1}: ${saved.steps[saved.currentstep].name}`;
  res.json({ success: true, message: req.body?.action === 'skip' && saved.status === 'Pending' ? `Step skipped. Now waiting for step ${saved.currentstep + 1}` : done, data: saved });
}));
// Sends today's overdue reminders for this institution now, instead of waiting for the daily run (approval admins).
// Documents already reminded today are not reminded again.
router.post('/reminders/run', wrap(async (req, res) => {
  const r = await require('../services/crm2DocApprovalMail').sendReminders({ colid: req.colid });
  const message = !r.documents ? 'No overdue documents need a reminder today' : `${r.emails} reminder email${r.emails === 1 ? '' : 's'} sent for ${r.documents} overdue document${r.documents === 1 ? '' : 's'}${r.failed ? `, ${r.failed} failed` : ''}${r.skipped ? `, ${r.skipped} skipped (see Email alerts on the document)` : ''}`;
  res.json({ success: true, message, ...r });
}));
// Sends the email alert for the document's current state again and reports what happened (approval admins).
router.post('/requests/:id/resend', wrap(async (req, res) => {
  const row = await visibleRequest(req);
  if (row.status === 'Withdrawn') return res.status(400).json({ success: false, message: 'This document was withdrawn; there is nothing to send' });
  const event = row.status === 'Pending' ? 'step' : row.status === 'Approved' ? 'approved' : 'sentback';
  const result = await require('../services/crm2DocApprovalMail').notify(event, row);
  const who = event === 'step' ? 'approvers' : 'lead';
  res.status(result.status === 'Sent' || result.status === 'Partly sent' ? 200 : 422).json({ success: result.status !== 'Failed' && result.status !== 'Skipped', result,
    message: result.status === 'Sent' ? `Email sent to the ${who}: ${result.to.join(', ')}` : result.status === 'Partly sent' ? `Sent to some ${who}; one failed: ${result.error}` : `Email not sent: ${result.error}` });
}));
// Starts approvals for documents uploaded before a workflow was assigned (admins).
router.post('/sync-all', wrap(async (req, res) => {
  let leads = 0, created = 0, withdrawn = 0;
  const cursor = Lead.find({ colid: req.colid, 'documents.0': { $exists: true } }).select('colid name email phone documents programsinterested academicyear program programcode').lean().cursor();
  for await (const lead of cursor) { const r = await approval.syncLeadDocuments(lead); leads += 1; created += r.created; withdrawn += r.withdrawn; if (leads >= 20000) break; }
  res.json({ success: true, leads, created, withdrawn, message: `${created} new approval request${created === 1 ? '' : 's'} from ${leads} lead${leads === 1 ? '' : 's'} with documents` });
}));
// Document approval status of one lead (lead edit / details screens).
router.get('/lead/:leadid/requests', staff(async (req, res) => {
  const data = await Request.find({ colid: req.colid, leadid: oid(req.params.leadid) }).select('documentname title url status currentstep steps workflowname program createdAt completedat').sort({ createdAt: -1 }).limit(200).lean();
  res.json({ success: true, data });
}));

module.exports = router;
