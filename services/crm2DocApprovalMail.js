// Email alerts for lead document approval.
//   step      -> the approvers of the step a document is now waiting at (a named person, or every user with that role)
//   approved  -> the lead, when the last step approves the document
//   sentback  -> the lead, with the approver's remarks
// Sent from the institution's email configuration (Email configuration: admission default, any admission, any default,
// any active — same order as admission emails). Alerts never block an approval: failures are only logged on the request
// (emaillog) so the review popup can show them. Each workflow can switch approver and lead alerts off.
const nodemailer = require('nodemailer');
const EmailConfiguration = require('../Models/emailconfigurationds');
const User = require('../Models/user');
const { Workflow, ApprovalRequest } = require('../Models/crm2docapprovalds');

const text = v => String(v ?? '').trim();
const esc = v => text(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(v));
const day = v => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const baseUrl = workflow => text(process.env.FRONTEND_URL || workflow?.appurl).replace(/\/+$/, '');

const deps = {
  async config(colid) {
    const active = { colid, isactive: /^yes$/i };
    for (const extra of [{ type: /^admission$/i, default: /^yes$/i }, { type: /^admission$/i }, { default: /^yes$/i }, {}]) {
      const row = await EmailConfiguration.findOne({ ...active, ...extra }).sort({ updatedAt: -1, createdAt: -1 }).lean();
      if (row?.username && row.password) return row;
    }
    return null;
  },
  async send(config, message) {
    const host = text(config.smtp || config.smptp) || (/gmail/i.test(config.provider || '') || /@gmail\.com$/i.test(config.username) ? 'smtp.gmail.com' : '');
    if (!host) throw new Error('The email configuration has no SMTP server');
    const port = Number(config.port || (host === 'smtp.gmail.com' ? 465 : 587));
    const secure = /^(yes|true)$/i.test(config.secure) || port === 465;
    const transport = nodemailer.createTransport({ host, port, secure, requireTLS: !secure, auth: { user: config.username, pass: config.password }, connectionTimeout: 12000, greetingTimeout: 10000, socketTimeout: 20000 });
    return transport.sendMail({ from: config.username, ...message });
  },
  async roleEmails(colid, role) {
    const rows = await User.find({ colid, role: new RegExp(`^${text(role).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).select('email').limit(50).lean();
    return rows.map(r => r.email);
  }
};

function layout({ heading, intro, rows, note, noteColor = '#b91c1c', button, footer }) {
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="padding:22px 28px;background:linear-gradient(120deg,#312e81,#6d28d9 55%,#0d9488);background-color:#4f46e5;color:#fff">
<div style="font-size:13px;opacity:.85;letter-spacing:.04em;text-transform:uppercase">Document approval</div>
<div style="font-size:21px;font-weight:700;margin-top:4px">${esc(heading)}</div></td></tr>
<tr><td style="padding:24px 28px">
<p style="margin:0 0 16px;font-size:15px;line-height:1.55">${intro}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:12px;font-size:14px">
${rows.filter(([, v]) => text(v)).map(([k, v]) => `<tr><td style="padding:9px 14px;color:#64748b;width:38%">${esc(k)}</td><td style="padding:9px 14px;font-weight:600">${esc(v)}</td></tr>`).join('')}
</table>
${note ? `<div style="margin-top:16px;padding:12px 14px;border-left:4px solid ${noteColor};background:#fff7ed;border-radius:8px;font-size:14px;line-height:1.5">${esc(note)}</div>` : ''}
${button ? `<div style="margin-top:22px"><a href="${esc(button.url)}" style="display:inline-block;padding:12px 22px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:10px;font-weight:700">${esc(button.label)}</a></div>` : ''}
<p style="margin:22px 0 0;font-size:12px;color:#94a3b8">${footer}</p>
</td></tr></table></td></tr></table></body></html>`;
}

function compose(event, request, workflow) {
  const base = baseUrl(workflow);
  const doc = request.documentname || 'Document';
  const common = [['Lead', request.leadname || request.leademail], ['Document', doc], ['Program', [request.program || request.programcode, request.academicyear].filter(Boolean).join(' · ')]];
  if (event === 'step') {
    const step = request.steps[request.currentstep] || {};
    const prev = request.steps[request.currentstep - 1];
    const intro = `A document uploaded by <b>${esc(request.leadname || request.leademail)}</b> is waiting for your approval${prev?.actedbyname ? ` after ${esc(prev.actedbyname)} ${prev.status === 'Skipped' ? 'skipped' : 'approved'} the previous step` : ''}.`;
    const button = base ? { url: `${base}/crm2-doc-approvals?request=${request._id}`, label: 'Review document' } : null;
    return {
      subject: `Approval needed: ${doc} of ${request.leadname || request.leademail}`,
      html: layout({ heading: `${doc} needs your approval`, intro, rows: [...common, ['Step', `${request.currentstep + 1} of ${request.steps.length}: ${step.name || ''}`], ['Approve by', day(step.dueat)]], button,
        footer: base ? 'You receive this because a lead document approval step names you or your role.' : 'Open Lead document approval &gt; Document approvals to review it. You receive this because a lead document approval step names you or your role.' }),
      text: `${doc} of ${request.leadname} is waiting for your approval (step ${request.currentstep + 1} of ${request.steps.length}: ${step.name || ''}, approve by ${day(step.dueat)}).${button ? ` Review: ${button.url}` : ' Open Lead document approval > Document approvals.'}`
    };
  }
  const portal = base ? { url: `${base}/lead-login`, label: event === 'sentback' ? 'Upload a corrected document' : 'Open your portal' } : null;
  if (event === 'sentback') {
    const step = request.steps.find(s => s.status === 'Sent back') || {};
    return {
      subject: `Action needed: please re-upload your ${doc}`,
      html: layout({ heading: `Your ${doc} needs a correction`, intro: `Hello ${esc(request.leadname || '')}, the admissions team reviewed your <b>${esc(doc)}</b> and sent it back. Please upload a corrected file in your applicant portal.`,
        rows: common.slice(1), note: step.remarks ? `What to fix: ${step.remarks}` : '', button: portal, footer: 'This is an automatic message about your application documents.' }),
      text: `Your ${doc} was sent back. ${step.remarks ? `What to fix: ${step.remarks}. ` : ''}Please upload a corrected file${portal ? `: ${portal.url}` : ' in your applicant portal'}.`
    };
  }
  return {
    subject: `Your ${doc} has been approved`,
    html: layout({ heading: `${doc} approved`, intro: `Hello ${esc(request.leadname || '')}, good news: your <b>${esc(doc)}</b> has been verified and approved.`, rows: common.slice(1), button: portal,
      footer: 'This is an automatic message about your application documents.' }),
    text: `Your ${doc} has been verified and approved.${portal ? ` ${portal.url}` : ''}`
  };
}

const log = (request, entry) => ApprovalRequest.updateOne({ _id: request._id }, { $push: { emaillog: { $each: [{ ...entry, at: new Date() }], $slice: -20 } } }).catch(() => {});

// Sends the alert for one event. Resolves with what happened; never rejects.
async function notify(event, request, { workflow } = {}) {
  const entry = { event, to: [], status: 'Skipped', error: '' };
  try {
    const wf = workflow || (request.workflowid ? await Workflow.findOne({ _id: request.workflowid, colid: request.colid }).select('notifyapprovers notifylead appurl').lean() : null);
    let to;
    if (event === 'step') {
      if (wf?.notifyapprovers === false) { entry.error = 'Approver alerts are off for this workflow'; return entry; }
      const step = request.steps[request.currentstep];
      to = !step ? [] : step.approvertype === 'Role' ? await deps.roleEmails(request.colid, step.approver) : [step.approver];
    } else {
      if (wf?.notifylead === false) { entry.error = 'Lead alerts are off for this workflow'; return entry; }
      to = [request.leademail];
    }
    entry.to = [...new Set(to.map(e => text(e).toLowerCase()).filter(validEmail))];
    if (!entry.to.length) { entry.error = event === 'step' ? 'No approver email found' : 'The lead has no email'; return entry; }
    const config = await deps.config(request.colid);
    if (!config) { entry.error = 'No active email configuration for this institution'; return entry; }
    const message = compose(event, request, wf);
    // One email per approver so addresses are not shared between them.
    const results = await Promise.allSettled(entry.to.map(address => deps.send(config, { to: address, ...message })));
    const failed = results.filter(r => r.status === 'rejected');
    entry.status = !failed.length ? 'Sent' : failed.length === results.length ? 'Failed' : 'Partly sent';
    entry.error = failed.length ? text(failed[0].reason?.message).slice(0, 300) : '';
    return entry;
  } catch (e) {
    entry.status = 'Failed'; entry.error = text(e.message).slice(0, 300);
    return entry;
  } finally {
    if (entry.status !== 'Sent') console.warn(`Document approval email (${event}) ${entry.status.toLowerCase()}: ${entry.error}`);
    await log(request, entry);
  }
}

// Fire and forget, so saving a lead or approving never waits for the mail server.
const queue = (event, request, options) => { setImmediate(() => { notify(event, request, options); }); };

// ---- Daily reminders for overdue steps ----------------------------------------------------------------------------
// Once a day (after DOC_APPROVAL_REMINDER_HOUR, default 9, India time) every approver of an overdue step gets ONE email
// listing all their overdue documents. Each request is claimed for the day in the database first (remindedon), so a
// restart or several server instances never send the same reminder twice. DOC_APPROVAL_REMINDERS=off disables it.
const istDate = d => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const istHour = d => new Date(d.getTime() + 330 * 60000).getUTCHours();
const daysLate = (due, now) => Math.max(1, Math.floor((now - new Date(due)) / 86400000));

function reminderMail(items, base, now) {
  const rows = items.map(r => {
    const step = r.steps[r.currentstep] || {};
    const link = base ? `${base}/crm2-doc-approvals?request=${r._id}` : '';
    return `<tr><td style="padding:10px 12px;border-top:1px solid #e2e8f0"><div style="font-weight:700">${esc(r.documentname)}</div><div style="color:#64748b;font-size:13px">${esc(r.leadname || r.leademail)} · ${esc([r.program || r.programcode, r.academicyear].filter(Boolean).join(' · '))}</div><div style="color:#64748b;font-size:13px">Step ${r.currentstep + 1} of ${r.steps.length}: ${esc(step.name)}</div></td>
<td style="padding:10px 12px;border-top:1px solid #e2e8f0;text-align:right;white-space:nowrap"><span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700">${daysLate(r.currentdue, now)} day${daysLate(r.currentdue, now) === 1 ? '' : 's'} overdue</span>${link ? `<div style="margin-top:6px"><a href="${esc(link)}" style="color:#4f46e5;font-weight:700;font-size:13px;text-decoration:none">Review &rarr;</a></div>` : ''}</td></tr>`;
  }).join('');
  const n = items.length;
  const heading = `${n} document${n === 1 ? ' is' : 's are'} overdue for your approval`;
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="padding:22px 28px;background:linear-gradient(120deg,#7f1d1d,#dc2626 55%,#d97706);background-color:#dc2626;color:#fff">
<div style="font-size:13px;opacity:.85;letter-spacing:.04em;text-transform:uppercase">Daily reminder</div><div style="font-size:21px;font-weight:700;margin-top:4px">${esc(heading)}</div></td></tr>
<tr><td style="padding:20px 24px"><p style="margin:0 0 14px;font-size:15px;line-height:1.55">These lead documents are past the days allowed for your step. Applicants are waiting on them.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${rows}</table>
${base ? `<div style="margin-top:20px"><a href="${esc(base)}/crm2-doc-approvals" style="display:inline-block;padding:12px 22px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:10px;font-weight:700">Open Document approvals</a></div>` : '<p style="font-size:14px">Open Lead document approval &gt; Document approvals to review them.</p>'}
<p style="margin:20px 0 0;font-size:12px;color:#94a3b8">You get one reminder a day while documents waiting for you or your role are overdue.</p></td></tr></table></td></tr></table></body></html>`;
  const text = `${heading}:\n${items.map(r => `- ${r.documentname} of ${r.leadname} (step ${r.currentstep + 1}: ${r.steps[r.currentstep]?.name}, ${daysLate(r.currentdue, now)} days overdue)${base ? ` ${base}/crm2-doc-approvals?request=${r._id}` : ''}`).join('\n')}`;
  return { subject: `Reminder: ${heading}`, html, text };
}

// Sends today's reminders (optionally for one institution). Returns { documents, emails, failed, skipped }.
async function sendReminders({ colid, now = new Date(), limit = 2000 } = {}) {
  const today = istDate(now);
  const query = { status: 'Pending', currentdue: { $lt: now }, remindedon: { $ne: today }, ...(colid ? { colid } : {}) };
  const candidates = await ApprovalRequest.find(query).select('-emaillog').sort({ currentdue: 1 }).limit(limit).lean();
  const out = { documents: 0, emails: 0, failed: 0, skipped: 0 };
  if (!candidates.length) return out;
  const workflows = new Map((await Workflow.find({ _id: { $in: [...new Set(candidates.map(r => String(r.workflowid)))] } }).select('notifyapprovers remindoverdue appurl colid').lean()).map(w => [String(w._id), w]));
  const byColid = new Map();
  for (const r of candidates) {
    const wf = workflows.get(String(r.workflowid));
    if (wf && (wf.remindoverdue === false || wf.notifyapprovers === false)) continue;
    // Claim it for today; another server instance that got here first wins.
    const claimed = await ApprovalRequest.findOneAndUpdate({ _id: r._id, status: 'Pending', currentstep: r.currentstep, remindedon: { $ne: today } }, { $set: { remindedon: today }, $inc: { remindercount: 1 } }, { new: true }).select('_id').lean();
    if (!claimed) continue;
    out.documents++;
    if (!byColid.has(r.colid)) byColid.set(r.colid, []);
    byColid.get(r.colid).push({ r, wf });
  }
  for (const [col, list] of byColid) {
    const config = await deps.config(col);
    const recipients = new Map(), roleCache = new Map();
    for (const { r, wf } of list) {
      const step = r.steps[r.currentstep];
      let to = [];
      if (step?.approvertype === 'Role') { if (!roleCache.has(low(step.approver))) roleCache.set(low(step.approver), await deps.roleEmails(col, step.approver)); to = roleCache.get(low(step.approver)); }
      else if (step) to = [step.approver];
      to = [...new Set(to.map(e => text(e).toLowerCase()).filter(validEmail))];
      if (!to.length) { out.skipped++; await log(r, { event: 'reminder', to: [], status: 'Skipped', error: 'No approver email found' }); continue; }
      for (const address of to) { if (!recipients.has(address)) recipients.set(address, { items: [], base: baseUrl(wf) }); recipients.get(address).items.push(r); }
    }
    const results = new Map(); // request id -> { to, failed, error }
    for (const [address, { items, base }] of recipients) {
      let error = '';
      if (!config) error = 'No active email configuration for this institution';
      else { try { await deps.send(config, { to: address, ...reminderMail(items, base, now) }); out.emails++; } catch (e) { error = text(e.message).slice(0, 300); out.failed++; } }
      if (!config) out.skipped++;
      for (const r of items) { const k = String(r._id); const x = results.get(k) || { r, to: [], failed: 0, error: '' }; x.to.push(address); if (error) { x.failed++; x.error = error; } results.set(k, x); }
    }
    for (const { r, to, failed, error } of results.values()) await log(r, { event: 'reminder', to, status: !failed ? 'Sent' : !config ? 'Skipped' : failed === to.length ? 'Failed' : 'Partly sent', error });
  }
  return out;
}
const low = v => text(v).toLowerCase();

let timer = null, lastDay = '';
function startReminderScheduler() {
  if (timer || /^(off|false|0|no)$/i.test(text(process.env.DOC_APPROVAL_REMINDERS))) return;
  const hour = Math.min(23, Math.max(0, Number(process.env.DOC_APPROVAL_REMINDER_HOUR ?? 9) || 0));
  const tick = () => {
    const now = new Date();
    if (istHour(now) < hour || lastDay === istDate(now)) return;
    lastDay = istDate(now);
    sendReminders({ now }).then(r => { if (r.documents) console.log(`Document approval reminders: ${r.emails} emails for ${r.documents} overdue documents`); })
      .catch(e => { lastDay = ''; console.error('Document approval reminders failed', e.message); });
  };
  timer = setInterval(tick, 15 * 60000); timer.unref();
  setTimeout(tick, 60000).unref();
}

module.exports = { notify, queue, compose, deps, sendReminders, reminderMail, startReminderScheduler, istDate };
