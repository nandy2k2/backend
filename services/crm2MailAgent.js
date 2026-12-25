// Leads from email: checks an agent, runs it now or on its schedule, and turns reviewed emails into leads.
// An agent only reads the mailbox. Leads are created only when a person approves an email.
const { MailAgent, MailRun } = require('../Models/crm2mailagentds'), { Lead } = require('../Models/crm2ds'), Program = require('../Models/mprograms');
const intake = require('../controllers/crm2MailIntake'), { recordDuplicate, emailKey, phoneKey } = require('./crm2LeadHistory'), link = require('./crm2ApplicationLead');
const { text, key, exact, fail, invalid, staffBy } = require('./staffGuard');
const EVERY = [1, 3, 6, 12, 24], MODES = ['any', 'subject', 'body', 'both'], HOUR = 3600000, DAY = 24 * HOUR;
const deps = { scan: (...a) => intake.scanMailbox(...a) };
const readable = e => { const m = String(e?.responseText || e?.message || ''); return /auth|login|credential/i.test(`${m} ${e?.authenticationFailed ? 'auth' : ''}`) ? 'The mailbox did not accept the username or password. Use an app password if your provider needs one.' : /ENOTFOUND|EAI_AGAIN|ENODATA/.test(`${m} ${e?.code}`) ? 'The IMAP server was not found. Check its name.' : /timeout|ETIMEDOUT|ECONNREFUSED|ECONNRESET/i.test(`${m} ${e?.code}`) ? 'The mail server did not answer. Try again later.' : m || 'The mailbox could not be read'; };

async function programChoice(colid, b, errors) {
  const programcode = text(b.programcode), academicyear = text(b.academicyear); if (!programcode && !academicyear) return { academicyear: '', program: '', programcode: '' };
  const p = programcode && academicyear ? await Program.findOne({ colid, year: academicyear, programcode: exact(programcode) }).select('program programcode').lean() : null;
  if (!p) { errors.programcode = academicyear ? 'Choose a program of this academic year' : 'Choose the academic year first'; return {}; }
  return { academicyear, program: p.program, programcode: p.programcode };
}
async function cleanAgent(colid, b, old) {
  const errors = {}, name = text(b.name), subject = text(b.subject).slice(0, 200), body = text(b.body).slice(0, 200), days = Number(b.days), everyhours = Number(b.everyhours);
  if (!name) errors.name = 'Enter a name for the agent'; else if (name.length > 80) errors.name = 'Keep the name under 80 characters'; else if (await MailAgent.exists({ colid, namekey: key(name), ...(old ? { _id: { $ne: old._id } } : {}) })) errors.name = 'Another agent has this name';
  const box = /^[a-f\d]{24}$/i.test(text(b.configid)) ? await intake.Config.findOne({ _id: text(b.configid), colid }).lean() : null;
  if (!box) errors.configid = 'Choose the mailbox'; else if (!box.active) errors.configid = 'This mailbox is off. Turn it on first.'; else if (!box.imapHost) errors.configid = 'This mailbox has no IMAP server. Add it in Mailboxes.';
  if (!MODES.includes(b.matchMode)) errors.matchMode = 'Choose how emails are matched';
  if (['subject', 'both'].includes(b.matchMode) && !subject) errors.subject = 'Enter words to find in the subject'; if (['body', 'both'].includes(b.matchMode) && !body) errors.body = 'Enter words to find in the message';
  if (b.matchMode === 'any' && !subject && !body) errors.subject = 'Enter words for the subject or the message';
  if (!Number.isInteger(days) || days < 1 || days > 90) errors.days = 'Enter 1 to 90 days'; if (!EVERY.includes(everyhours)) errors.everyhours = 'Choose how often it runs';
  const program = await programChoice(colid, b, errors), person = text(b.counselloremail) ? await staffBy(colid, b.counselloremail) : null; if (text(b.counselloremail) && !person) errors.counselloremail = 'Choose a staff member from the list';
  invalid(errors);
  if (old && await MailAgent.exists({ _id: { $ne: old._id }, colid, configid: box._id, matchMode: b.matchMode, subject: exact(subject), body: exact(body) }) || !old && await MailAgent.exists({ colid, configid: box._id, matchMode: b.matchMode, subject: exact(subject), body: exact(body) })) throw fail('Another agent already reads this mailbox with the same words', 409, { subject: 'Another agent uses the same words' });
  return { name, namekey: key(name), configid: box._id, matchMode: b.matchMode, subject, body, days, everyhours, enabled: b.enabled === true, ...program, counselloremail: person ? key(person.email) : '', counsellorname: person?.name || '' };
}
const nextRun = (a, now = new Date()) => (a.enabled ? new Date(+now + a.everyhours * HOUR) : null);

// One run at a time for an agent, also when two servers share the database.
async function run(agentid, { colid, by = '', automatic = false, now = new Date(), from, to } = {}) {
  const free = { $or: [{ runningat: null }, { runningat: { $lt: new Date(+now - 20 * 60000) } }] };
  const a = await MailAgent.findOneAndUpdate({ _id: agentid, ...(colid ? { colid } : {}), ...free, ...(automatic ? { enabled: true, nextrun: { $lte: now } } : {}) }, { $set: { runningat: now } }, { new: true }).lean();
  if (!a) { if (automatic) return null; if (await MailAgent.exists({ _id: agentid, colid })) throw fail('This agent is already running. Wait for it to finish.', 409); throw fail('Agent not found', 404); }
  const box = await intake.Config.findOne({ _id: a.configid, colid: a.colid }).select('name username').lean(), started = Date.now();
  // Starts a day before the last run, because some mail servers deliver late. Emails read before are not added twice.
  const since = from || new Date(automatic && a.lastrun ? +a.lastrun - DAY : +now - a.days * DAY), until = to || now, row = { colid: a.colid, agentid: a._id, agent: a.name, mailbox: box ? `${box.name} (${box.username})` : 'Mailbox deleted', by, automatic, from: since, to: until };
  let result;
  try { const r = await deps.scan(a.colid, { configid: a.configid, matchMode: a.matchMode, subject: a.subject, body: a.body, from: since.toISOString(), to: until.toISOString() }); if (r.messageids?.length) await intake.Candidate.updateMany({ colid: a.colid, configid: a.configid, messageid: { $in: r.messageids }, agentid: null }, { $set: { agentid: a._id } }); result = { status: 'Done', scanned: r.scanned, matched: r.matched, added: r.added }; }
  catch (e) { result = { status: 'Failed', error: readable(e).slice(0, 300) }; }
  const saved = await MailRun.create({ ...row, ...result, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)) });
  await MailAgent.updateOne({ _id: a._id }, { $set: { runningat: null, nextrun: nextRun(a, now), lasterror: result.error || '', ...(result.status === 'Done' ? { lastrun: until, lastresult: `${result.added} new of ${result.matched} matching` } : {}) } });
  return saved.toObject ? saved.toObject() : saved;
}
async function tick(now = new Date()) { for (const a of await MailAgent.find({ enabled: true, nextrun: { $lte: now } }).select('_id').limit(50).lean()) await run(a._id, { automatic: true, by: 'Automatic', now }).catch(e => console.error('Email agent failed:', e.message)); }
let timer = null, busy = false;
function startScheduler() {
  if (timer || /^(off|false|0|no)$/i.test(text(process.env.CRM2_MAIL_AGENTS))) return;
  const go = async () => { if (busy) return; busy = true; try { await tick(); } catch (e) { console.error('Email agents failed:', e.message); } finally { busy = false; } };
  timer = setInterval(go, 5 * 60000); timer.unref(); setTimeout(go, 100000).unref();
}

/* ---------- review ---------- */
const FROM = { approve: ['Pending', 'Rejected'], reject: ['Pending'], restore: ['Rejected'] };
async function review(actor, ids, action, choice = {}) {
  const { colid } = actor, errors = {}; if (!FROM[action]) throw fail('Choose approve or reject');
  const program = action === 'approve' ? await programChoice(colid, choice, errors) : {}, person = text(choice.counselloremail) ? await staffBy(colid, choice.counselloremail) : null; if (text(choice.counselloremail) && !person) errors.counselloremail = 'Choose a staff member from the list'; invalid(errors);
  const agents = new Map((await MailAgent.find({ colid }).lean()).map(a => [String(a._id), a])), results = [];
  for (const id of ids) {
    const before = await intake.Candidate.findOneAndUpdate({ _id: id, colid, status: { $in: FROM[action] }, deletedat: null }, { $set: { status: 'Processing' } }).lean(); if (!before) { results.push({ id, error: 'Already reviewed. Refresh the list.' }); continue; }
    try {
      let status = action === 'reject' ? 'Rejected' : 'Pending', leadid = null, counselor = '';
      if (action === 'approve') {
        const a = agents.get(String(before.agentid || '')), p = program.programcode ? program : a?.programcode ? { academicyear: a.academicyear, program: a.program, programcode: a.programcode } : null, or = [{ emailkey: emailKey(before.email) }, { email: exact(before.email) }]; if (phoneKey(before.phone)) or.push({ phonekey: phoneKey(before.phone) });
        const same = await Lead.find({ colid, $or: or }).lean();
        if (same.length) { for (const l of same) await recordDuplicate(l, before, actor, 'Email agent'); if (same.length === 1) leadid = same[0]._id; status = 'Duplicate recorded'; }
        else {
          const chosen = person || (a?.counselloremail ? await staffBy(colid, a.counselloremail) : null), mapped = !chosen && p ? await link.pickCounselor(colid, p.programcode) : null, owner = chosen || (mapped ? { name: mapped.counsellorname, email: mapped.counselloremail } : actor);
          const saved = await require('../controllers/crm2ctlrds').saveLead({ name: before.name, email: before.email, phone: before.phone, user: actor.email, inputsource: 'Email agent', counsellorname: owner.name, counselloremail: owner.email, ...(p ? { academicyear: p.academicyear, programsinterested: [p] } : {}) }, colid, '', null, {}, { creationMode: 'Email agent' });
          if (p) await link.addProgram(saved.toObject ? saved.toObject() : saved, p, actor.email).catch(e => console.error('Program not assigned:', e.message));
          leadid = saved._id; status = 'Lead created'; counselor = owner.email;
        }
      }
      await intake.Candidate.updateOne({ _id: id, colid }, { $set: { status, leadid, ...(action === 'restore' ? { reviewedby: '', reviewedat: null } : { reviewedby: actor.email, reviewedat: new Date() }) } }); results.push({ id, name: before.name, status, counselor });
    } catch (e) { await intake.Candidate.updateOne({ _id: id, colid }, { $set: { status: before.status } }); results.push({ id, name: before.name, error: /valid email and phone/i.test(e.message) ? 'Add a valid name and mobile number first' : e.message }); }
  }
  return results;
}
module.exports = { EVERY, MODES, deps, readable, cleanAgent, nextRun, run, tick, startScheduler, review };
