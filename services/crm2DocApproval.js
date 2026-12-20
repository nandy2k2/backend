// Lead document approval process. When a lead's documents are saved (lead portal or staff), every new document gets an
// approval request using the workflow assigned to the lead's program (academic year + program code, first matching
// program interested) that covers that document type. Approvers act on the current step: approve (next step, or done)
// or send back with remarks. Removing a pending document withdraws its request.
const { Workflow, WorkflowAssignment, ApprovalRequest } = require('../Models/crm2docapprovalds');

const text = v => String(v ?? '').trim();
const low = v => text(v).toLowerCase();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const DAY = 86400000;
// Email alerts (services/crm2DocApprovalMail.js); replaceable in tests.
const alerts = { queue: (event, request) => require('./crm2DocApprovalMail').queue(event, request) };
const plain = d => (d && d.toObject ? d.toObject() : d);
const dueFrom = (now, days) => new Date(now.getTime() + Math.max(0, Number(days) || 0) * DAY);

// Programs to try, in priority order: programs interested, then the lead's own program.
function leadPrograms(lead) {
  const list = (lead.programsinterested || []).map(p => ({ academicyear: text(p.academicyear), programcode: text(p.programcode), program: text(p.program) }));
  if (text(lead.programcode)) list.push({ academicyear: text(lead.academicyear), programcode: text(lead.programcode), program: text(lead.program) });
  return list.filter(p => p.academicyear && p.programcode);
}

async function workflowsFor(lead) {
  const programs = leadPrograms(lead);
  if (!programs.length) return [];
  const assignments = await WorkflowAssignment.find({ colid: lead.colid, $or: programs.map(p => ({ academicyear: p.academicyear, programcode: new RegExp(`^${p.programcode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })) }).lean();
  if (!assignments.length) return [];
  const workflows = new Map((await Workflow.find({ colid: lead.colid, status: 'Active', _id: { $in: assignments.map(a => a.workflowid) } }).lean()).map(w => [String(w._id), w]));
  return programs.flatMap(p => {
    const a = assignments.find(row => row.academicyear === p.academicyear && low(row.programcode) === low(p.programcode));
    const w = a && workflows.get(String(a.workflowid));
    return w && w.steps?.length ? [{ program: { ...p, program: p.program || text(a.program) }, workflow: w }] : [];
  });
}
const covers = (workflow, documentname) => !workflow.documenttypes?.length || workflow.documenttypes.some(t => low(t) === low(documentname));

function newRequest(lead, doc, { program, workflow }, now) {
  const steps = workflow.steps.map((s, i) => ({
    order: i + 1, name: s.name, approvertype: s.approvertype, approver: s.approvertype === 'User' ? low(s.approver) : text(s.approver), approvername: s.approvername || s.approver,
    days: s.days, mandatory: s.mandatory !== false, status: i === 0 ? 'Pending' : 'Waiting', ...(i === 0 ? { dueat: dueFrom(now, s.days) } : {})
  }));
  return {
    colid: lead.colid, leadid: lead._id, leadname: text(lead.name), leademail: text(lead.email), leadphone: text(lead.phone),
    academicyear: program.academicyear, program: program.program, programcode: program.programcode,
    documentname: text(doc.documentname), title: text(doc.title), url: text(doc.url), uploadedat: doc.uploadedat || now,
    workflowid: workflow._id, workflowname: workflow.name, steps, currentstep: 0, status: 'Pending', ...current(steps[0])
  };
}
const current = step => (step ? { currentapprovertype: step.approvertype, currentapprover: low(step.approver), currentdue: step.dueat } : { currentapprovertype: '', currentapprover: '', currentdue: null });

// Creates requests for new documents and withdraws pending requests whose document was removed.
async function syncLeadDocuments(lead, now = new Date()) {
  if (!lead?._id || !lead.colid) return { created: 0, withdrawn: 0 };
  const docs = (lead.documents || []).filter(d => text(d.url));
  const existing = await ApprovalRequest.find({ colid: lead.colid, leadid: lead._id }).select('url status').lean();
  const known = new Set(existing.map(r => r.url));
  const urls = new Set(docs.map(d => text(d.url)));
  const removed = existing.filter(r => r.status === 'Pending' && !urls.has(r.url)).map(r => r._id);
  let withdrawn = 0, created = 0;
  if (removed.length) withdrawn = (await ApprovalRequest.updateMany({ _id: { $in: removed }, status: 'Pending' }, { $set: { status: 'Withdrawn', completedat: now, currentapprovertype: '', currentapprover: '' } })).modifiedCount || 0;
  const fresh = docs.filter(d => !known.has(text(d.url)));
  if (fresh.length) {
    const options = await workflowsFor(lead);
    const rows = fresh.map(doc => { const match = options.find(o => covers(o.workflow, doc.documentname)); return match && newRequest(lead, doc, match, now); }).filter(Boolean);
    if (rows.length) {
      let inserted = [];
      try { inserted = await ApprovalRequest.insertMany(rows, { ordered: false }); }
      catch (e) { if (e.code !== 11000 && !e.writeErrors) throw e; inserted = e.insertedDocs || []; }
      created = inserted.length;
      for (const row of inserted) alerts.queue('step', plain(row));
    }
  }
  return { created, withdrawn };
}

const isApprover = (step, actor) => Boolean(step) && (step.approvertype === 'Role' ? low(step.approver) === low(actor.role) : low(step.approver) === low(actor.email));

// approve | sendback | skip (skip: admins only, on steps that are not mandatory).
async function act(requestId, actor, { action, remarks }, { admin = false, now = new Date() } = {}) {
  const req = await ApprovalRequest.findOne({ _id: requestId, colid: actor.colid }).lean();
  if (!req) throw fail('Approval request not found', 404);
  if (req.status !== 'Pending') throw fail(`This document is already ${req.status.toLowerCase()}`, 409);
  const n = req.currentstep, step = req.steps[n];
  const note = text(remarks).slice(0, 1000);
  if (action === 'skip') { if (!admin) throw fail('Only document approval admins can skip a step', 403); if (step.mandatory) throw fail('A mandatory step cannot be skipped'); }
  else if (!isApprover(step, actor)) throw fail(`This step is waiting for ${step.approvertype === 'Role' ? `the ${step.approver} role` : step.approvername || step.approver}`, 403);
  if (action === 'sendback' && note.length < 3) throw fail('Write what the lead should fix before sending it back');
  if (!['approve', 'sendback', 'skip'].includes(action)) throw fail('Unknown action');
  const steps = req.steps.map(s => ({ ...s }));
  Object.assign(steps[n], { status: action === 'approve' ? 'Approved' : action === 'skip' ? 'Skipped' : 'Sent back', actedby: low(actor.email), actedbyname: text(actor.name) || low(actor.email), actedat: now, remarks: note });
  const set = { steps };
  if (action === 'sendback') Object.assign(set, { status: 'Sent back', completedat: now }, current(null));
  else if (n + 1 >= steps.length) Object.assign(set, { status: 'Approved', completedat: now }, current(null));
  else { Object.assign(steps[n + 1], { status: 'Pending', dueat: dueFrom(now, steps[n + 1].days) }); Object.assign(set, { currentstep: n + 1 }, current(steps[n + 1])); }
  const saved = await ApprovalRequest.findOneAndUpdate({ _id: req._id, status: 'Pending', currentstep: n }, { $set: set }, { new: true }).lean();
  if (!saved) throw fail('Someone else acted on this document just now. Refresh and try again.', 409);
  alerts.queue(saved.status === 'Pending' ? 'step' : saved.status === 'Approved' ? 'approved' : 'sentback', saved);
  return saved;
}

// Requests waiting for this person (their email, or their role).
const mineQuery = actor => ({ colid: actor.colid, status: 'Pending', $or: [{ currentapprovertype: 'User', currentapprover: low(actor.email) }, { currentapprovertype: 'Role', currentapprover: low(actor.role) }] });

module.exports = { alerts, syncLeadDocuments, act, isApprover, mineQuery, workflowsFor, leadPrograms };
