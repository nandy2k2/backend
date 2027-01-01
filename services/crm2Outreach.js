// Campaigns: save, send in the background, pause, continue and repeat. A person is written to once in a campaign: every
// message is a saved record before it is sent, and one server process at a time sends a campaign.
const crypto = require('node:crypto');
const { Campaign, Delivery, Stop, Group } = require('../Models/crm2outreachds'), { Lead } = require('../Models/crm2ds'), Form = require('../Models/admissiondynamicform');
const A = require('./crm2OutreachAudience'), M = require('./crm2OutreachMail'), Mail = require('./crm2LeadFormMail'), { deps } = require('./crm2DocApprovalMail'), S = require('./staffGuard'), ping = require('../controllers/pingwhatsappsendctlrds');
const { text, fail, plural } = S, low = A.low, ME = crypto.randomUUID(), LEASE = 120000, TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g, WAFIELDS = Object.fromEntries(Object.entries(M.FIELDS).filter(([k]) => k !== 'applicationlink'));
const HEADERS = ['', 'text', 'image', 'video', 'document'];
// The WhatsApp screen's own functions, called inside the server so credits and its log stay correct.
const call = (fn, colid, body = {}, user = '') => new Promise((done, stop) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(d) { done({ code: this.code, ...d }); return this; } }; Promise.resolve(fn({ user: { colid }, body: { ...body, user }, query: {} }, res)).catch(stop); });
const wa = { options: colid => call(ping.options, colid), send: (colid, body, user) => call(ping.sendDirect, colid, body, user) };
const oneCampaign = async (colid, id) => { const c = await Campaign.findOne({ _id: S.oid(text(id)), colid }).lean(); if (!c) throw fail('Campaign not found', 404); return c; };

async function cleanWhatsapp(colid, v) {
  const errors = {}, o = await wa.options(colid), w = { configid: text(v?.configid), templateid: text(v?.templateid), language: text(v?.language) || 'en', values: (Array.isArray(v?.values) ? v.values : []).map(x => text(x).slice(0, 500)), headertype: text(v?.headertype), headervalue: text(v?.headervalue) };
  if (!(o.configs || []).some(c => String(c._id) === w.configid)) errors.configid = 'Choose the Ping WhatsApp number'; const t = (o.templates || []).find(x => String(x._id) === w.templateid); if (!t) errors.templateid = 'Choose the WhatsApp template'; else w.template = text(t.templatename) || t.templatecode;
  if (!/^[a-z]{2,3}(?:_[A-Za-z]{2,4})?$/.test(w.language)) errors.language = 'Enter a code such as en or en_US'; const n = Number(t?.noofvariables || 0); if (t) { w.values = Array.from({ length: n }, (_, i) => w.values[i] || ''); w.values.forEach((x, i) => { const bad = [...x.matchAll(TOKEN)].find(m => !Object.hasOwn(WAFIELDS, m[1].toLowerCase())); if (!x) errors[`values.${i}`] = 'Fill this value'; else if (bad) errors[`values.${i}`] = `{{${bad[1]}}} cannot be used here`; }); }
  if (!HEADERS.includes(w.headertype)) errors.headertype = 'Choose the header from the list'; else if (w.headertype && !w.headervalue) errors.headervalue = 'Fill the header'; else if (w.headertype && w.headertype !== 'text' && !/^https?:\/\/[^\s]+$/i.test(w.headervalue)) errors.headervalue = 'Paste a link that starts with https://';
  return { whatsapp: w, errors };
}
// The title says which box was chosen too: “Open day leads, never opened”.
async function titleOf(colid, a) {
  const more = [...(a.parts || []).map(A.partText), ...(a.type !== 'leads' && a.leadids?.length && a.condition !== 'chosen' ? [plural(a.leadids.length, 'chosen lead')] : [])].join(', '), base = await baseTitle(colid, a); return (!more || base.endsWith(`: ${more}`) ? base : `${base}: ${more}`).slice(0, 240);
}
async function baseTitle(colid, a) {
  if (a.type === 'campaigns') return `Campaigns of the last ${a.days} days`; if (a.type === 'group') return (await Group.findOne({ _id: a.groupid, colid }).select('name').lean())?.name || 'Group'; if (a.type === 'leads') return text(a.title).slice(0, 80) || 'Chosen leads'; if (a.type === 'rules') return text(a.title).slice(0, 240) || 'Filtered leads';
  return `${A.CONDITIONS[a.condition]}: ${(await Campaign.findOne({ _id: a.parentid, colid }).select('name').lean())?.name || ''}`;
}
async function check(colid, b, id) {
  const errors = {}, name = text(b?.name), channel = b?.channel === 'WhatsApp' ? 'WhatsApp' : 'Email', cost = text(b?.cost) === '' ? 0 : Number(b.cost), a = { type: text(b?.audience?.type), groupid: text(b?.audience?.groupid), parentid: text(b?.audience?.parentid), condition: text(b?.audience?.condition) };
  if (!name) errors.name = 'Enter the campaign name'; else if (name.length > 100) errors.name = 'Use at most 100 letters'; else if (await Campaign.exists({ colid, namekey: low(name), ...(id ? { _id: { $ne: id } } : {}) })) errors.name = 'Another campaign has this name';
  if (!Number.isFinite(cost) || cost < 0 || cost > 1e9) errors.cost = 'Enter the cost as a number, 0 or more'; if (text(b?.goal).length > 200) errors.goal = 'Use at most 200 letters';
  const audience = { type: a.type }; try { const parts = A.cleanParts(b?.audience?.parts), few = a.type !== 'leads' && Array.isArray(b?.audience?.leadids) ? [...new Set(b.audience.leadids.map(text))] : []; if (parts.length) audience.parts = parts; if (few.length) audience.leadids = few; if (a.type === 'campaigns') audience.days = Number(b.audience.days); if (a.type === 'group') audience.groupid = a.groupid; if (a.type === 'rules') { audience.rules = A.cleanRules(b.audience.rules); if (!audience.rules.length) throw fail('Add at least one filter', 400, { audience: 'Add at least one filter' }); } if (a.type === 'leads') audience.leadids = [...new Set((b.audience.leadids || []).map(text))]; if (a.type === 'repeat') Object.assign(audience, { parentid: a.parentid, condition: a.condition }); if (a.type === 'leads' && !audience.leadids.length) throw fail('Choose at least one lead', 400, { audience: 'Choose at least one lead' }); await A.audienceQuery(colid, audience); audience.title = await titleOf(colid, { ...audience, title: b.audience.title }); } catch (e) { if (!e.status) throw e; errors.audience = e.errors?.audience || e.message; }
  let email, whatsapp; if (channel === 'Email') { const x = await M.clean(colid, b?.email); email = x.email; if (Object.keys(x.errors).length) errors.email = x.errors; } else { const x = await cleanWhatsapp(colid, b?.whatsapp); whatsapp = x.whatsapp; if (Object.keys(x.errors).length) errors.whatsapp = x.errors; }
  return { set: { name, namekey: low(name), channel, goal: text(b?.goal), cost, audience, email, whatsapp }, errors };
}
const say = errors => { const v = Object.values(errors)[0]; return typeof v === 'string' ? v : Object.values(v)[0]; };
async function save(actor, b, apiurl) {
  const colid = actor.colid, id = text(b?.id), old = id ? await oneCampaign(colid, id) : null; if (old && old.status !== 'Draft') throw fail('Only a draft can be changed. Cancel the schedule first, or repeat the campaign.', 409);
  const { set, errors } = await check(colid, b, id || null); if (Object.keys(errors).length) throw fail(say(errors), 400, errors); let rootid = null; if (set.audience.type === 'repeat') { const p = await oneCampaign(colid, set.audience.parentid); rootid = p.rootid || String(p._id); }
  Object.assign(set, { rootid, appurl: M.site(b?.appurl), apiurl: M.origin(apiurl), updatedby: actor.email });
  const row = old ? await Campaign.findOneAndUpdate({ _id: id, colid, status: 'Draft' }, { $set: set }, { new: true }).lean() : (await Campaign.create({ ...set, colid, createdby: actor.email, createdbyname: actor.name })).toObject(); if (!row) throw fail('This campaign was just started by someone else', 409);
  return { id: String(row._id), message: 'Campaign saved' };
}
// Every person becomes one saved record. Safe to run again after a restart.
async function prepare(c) {
  const [leads, no] = await Promise.all([Lead.find(await A.audienceQuery(c.colid, c.audience)).select(A.SELECT).sort({ createdAt: 1, _id: 1 }).limit(A.MAX + 1).lean(), A.stops(c.colid)]); if (leads.length > A.MAX) throw fail('More than 10,000 leads match. Make the group smaller.');
  const seen = new Set(), rows = leads.map(l => { const why = A.blocked(l, c.channel, no), to = c.channel === 'Email' ? low(l.email) : A.mobile(l.phone), twin = !why && seen.has(to), p = A.first(l); if (!why) seen.add(to); return { colid: c.colid, kind: 'Campaign', campaignid: String(c._id), channel: c.channel, key: why || twin ? `lead:${l._id}` : to, leadid: String(l._id), name: text(l.name), to: c.channel === 'Email' ? text(l.email) : text(l.phone), phone: text(l.phone), source: text(l.source), program: text(p.program), programcode: text(p.programcode), status: why || twin ? 'Skipped' : 'Pending', error: why || (twin ? 'Another lead in this campaign has the same address' : '') }; });
  if (!rows.some(r => r.status === 'Pending')) throw fail(rows.length ? `Nobody can be written to: ${low(rows[0].error)}` : 'No lead matches now');
  await Delivery.init(); for (let i = 0; i < rows.length; i += 1000) await Delivery.insertMany(rows.slice(i, i + 1000), { ordered: false }).catch(e => { if (e.code !== 11000 && !e.writeErrors?.every?.(w => (w.code || w.err?.code) === 11000)) throw e; });
  return rows.filter(r => r.status === 'Pending').length;
}
async function start(c) {
  let n; try { n = await prepare(c); } catch (e) { await Delivery.deleteMany({ campaignid: String(c._id) }); await Campaign.updateOne({ _id: c._id, status: 'Preparing' }, { $set: { status: 'Draft', scheduledat: null, reason: text(e.message).slice(0, 300) } }); throw e; }
  await Campaign.updateOne({ _id: c._id, status: 'Preparing' }, { $set: { status: 'Sending', startedat: new Date(), reason: '', lease: null } }); setImmediate(() => { module.exports.run(c._id).catch(e => console.error('Campaign', e.message)); }); return n;
}
async function launch(actor, b) {
  const colid = actor.colid, c = await oneCampaign(colid, b?.id); if (c.status !== 'Draft') throw fail('This campaign was already started', 409); const { errors } = await check(colid, { ...c, ...(c.whatsapp ? { whatsapp: c.whatsapp } : {}) }, c._id); if (Object.keys(errors).length) throw fail(say(errors), 400, errors);
  if (c.channel === 'Email') await Mail.senderOf(c.email, colid);
  if (text(b?.at)) {
    const at = new Date(b.at); if (Number.isNaN(+at)) throw fail('Choose the date and time', 400, { at: 'Choose the date and time' }); if (+at < Date.now() + 60000) throw fail('Choose a time in the future', 400, { at: 'Choose a time in the future' }); if (+at > Date.now() + 180 * 864e5) throw fail('Choose a date within 6 months', 400, { at: 'Choose a date within 6 months' });
    const r = await Campaign.updateOne({ _id: c._id, status: 'Draft' }, { $set: { status: 'Scheduled', scheduledat: at, reason: '', updatedby: actor.email } }); if (!r.modifiedCount) throw fail('This campaign was already started', 409); return { message: 'Campaign scheduled' };
  }
  const own = await Campaign.findOneAndUpdate({ _id: c._id, status: 'Draft' }, { $set: { status: 'Preparing', scheduledat: null, updatedby: actor.email } }, { new: true }).lean(); if (!own) throw fail('This campaign was already started', 409);
  return { message: `Sending to ${plural(await start(own), 'lead')}` };
}
async function change(actor, b) {
  const c = await oneCampaign(actor.colid, b?.id), at = { _id: c._id, colid: actor.colid }, go = async (from, set, message) => { const r = await Campaign.updateOne({ ...at, status: { $in: from } }, { $set: { ...set, updatedby: actor.email } }); if (!r.modifiedCount) throw fail('The campaign has changed. Open it again.', 409); return { message }; };
  if (b.action === 'cancel') return go(['Scheduled'], { status: 'Draft', scheduledat: null }, 'Schedule cancelled. The campaign is a draft again.'); if (b.action === 'pause') return go(['Sending'], { status: 'Paused', reason: 'Paused by staff' }, 'Campaign paused');
  if (b.action === 'resume') { const r = await go(['Paused'], { status: 'Sending', reason: '' }, 'Sending continues'); setImmediate(() => { module.exports.run(c._id).catch(() => {}); }); return r; }
  if (b.action === 'cost') { const cost = text(b.cost) === '' ? 0 : Number(b.cost); if (!Number.isFinite(cost) || cost < 0 || cost > 1e9) throw fail('Enter the cost as a number, 0 or more', 400, { cost: 'Enter the cost as a number, 0 or more' }); await Campaign.updateOne(at, { $set: { cost, updatedby: actor.email } }); return { message: 'Cost saved' }; }
  if (b.action === 'delete') { if (c.status !== 'Draft') throw fail('Only a draft can be deleted, so that results are never lost', 409); const kid = await Campaign.findOne({ colid: actor.colid, 'audience.parentid': String(c._id) }).lean(); if (kid) throw fail('A repeat campaign uses this one', 409); await Campaign.deleteOne({ ...at, status: 'Draft' }); return { message: 'Draft deleted' }; }
  throw fail('Unknown action');
}

/* ---------- sending ---------- */
// The sender itself has a problem (login, daily limit, no connection): stop instead of failing everybody.
const blocksAll = e => e?.code === 'EAUTH' || e?.responseCode === 535 || e?.command === 'CONN' || ['ECONNECTION', 'ECONNREFUSED', 'EDNS', 'ENOTFOUND'].includes(e?.code) || e?.responseCode === 421 || /daily.*limit|sending limit|quota|too many (messages|emails|login)|rate limit/i.test(text(e?.message));
const unsure = e => ['ETIMEDOUT', 'ESOCKET', 'ECONNRESET'].includes(e?.code) && e?.command !== 'CONN';
async function run(id) {
  const holds = { _id: id, status: 'Sending', worker: ME }, c = await Campaign.findOneAndUpdate({ _id: id, status: 'Sending', $or: [{ lease: null }, { lease: { $lt: new Date() } }] }, { $set: { lease: new Date(Date.now() + LEASE), worker: ME } }, { new: true }).lean(); if (!c) return null;
  const mine = { campaignid: String(c._id) }, beat = setInterval(() => { Campaign.updateOne(holds, { $set: { lease: new Date(Date.now() + LEASE) } }).catch(() => {}); }, 30000), pause = reason => Campaign.updateOne(holds, { $set: { status: 'Paused', reason: text(reason).slice(0, 300) } }); beat.unref?.();
  const take = () => Delivery.findOneAndUpdate({ ...mine, status: 'Pending' }, { $set: { status: 'Sending' } }, { new: true, sort: { _id: 1 } }).lean(), put = (r, set) => Delivery.updateOne({ _id: r._id }, { $set: set });
  try {
    // Left over from a server that stopped while sending.
    await Delivery.updateMany({ ...mine, status: 'Sending' }, { $set: { status: 'Unknown', error: 'The server stopped while sending. It may have arrived.' } });
    let halt = ''; const alive = async () => !halt && !!await Campaign.exists(holds);
    const leadOf = async r => { const l = await Lead.findOne({ _id: r.leadid, colid: c.colid, active: { $ne: 'No' } }).select(A.SELECT).lean(); if (!l) { await put(r, { status: 'Skipped', error: 'The lead was deleted or made inactive' }); return null; } if (await Stop.exists({ colid: c.colid, channel: c.channel, key: r.key })) { await put(r, { status: 'Skipped', error: 'Asked not to get campaigns' }); return null; } return l; };
    if (c.channel === 'Email') {
      const [config, k, base] = await Promise.all([Mail.senderOf(c.email, c.colid), M.kit(c.colid, c.email, c.appurl), M.trackBase(c.colid, c.apiurl)]);
      const worker = async () => { while (await alive()) { const r = await take(); if (!r) return; const l = await leadOf(r); if (!l) continue; const token = M.token(), { mail, links } = M.pack(k, l, { base, token }); await put(r, { token, links, tracked: !!base, from: config.username, subject: mail.subject });
        try { await deps.send(config, { to: r.key, ...mail }); await put(r, { status: 'Sent', sentAt: new Date(), error: '' }); }
        catch (e) { const why = text(e.message).slice(0, 300); if (blocksAll(e)) { halt = halt || why; await put(r, { status: 'Pending', tracked: false }); } else await put(r, { status: unsure(e) ? 'Unknown' : 'Failed', error: why, tracked: false }); } } };
      await Promise.all([worker(), worker(), worker()]); if (halt) await pause(`The email sender stopped: ${halt}`);
    } else {
      const w = c.whatsapp, own = w.values.some(v => /\{\{/.test(v)) || /\{\{/.test(w.headervalue || ''), k = await M.kit(c.colid, {}, c.appurl);
      while (await alive()) {
        const batch = []; while (batch.length < (own ? 1 : 10)) { const r = await take(); if (!r) break; const l = await leadOf(r); if (l) batch.push([r, l]); } if (!batch.length) break;
        let empty = ''; const v = own ? M.valuesOf(batch[0][1], k) : {}, fill = s => String(s || '').replace(TOKEN, (_, x) => { const y = text(v[x.toLowerCase()]); if (!y) empty = M.FIELDS[x.toLowerCase()]; return y; }), values = w.values.map(fill), header = w.headertype ? { type: w.headertype, value: fill(w.headervalue) } : undefined;
        if (empty) { await put(batch[0][0], { status: 'Skipped', error: `${empty} is not filled for this lead` }); continue; }
        const res = await wa.send(c.colid, { configid: w.configid, templateid: w.templateid, language: w.language, values, header, mobileNumbers: batch.map(([r]) => r.key).join(',') }, c.createdby).catch(e => ({ code: 500, error: e.message })), all = set => Promise.all(batch.map(([r]) => put(r, set)));
        if (res.code === 402) { await all({ status: 'Pending' }); await pause(`WhatsApp credits are finished. ${text(res.error)}`); break; }
        if (!res.recipients) { const sure = /Select configuration|Active Ping|Fill all|header|language code|No valid/i.test(text(res.error)); await all(sure ? { status: 'Pending' } : { status: 'Unknown', error: text(res.error).slice(0, 300) || 'Ping did not answer' }); await pause(`WhatsApp stopped: ${text(res.error) || 'Ping did not answer'}`); break; }
        await Promise.all(batch.map(([r]) => { const x = res.recipients.find(y => y.phone === r.key); return put(r, x?.status === 'Accepted' ? { status: 'Sent', sentAt: new Date(), messageid: x.messageid, error: '' } : { status: x?.status === 'Unknown' || !x ? 'Unknown' : 'Failed', error: text(x?.error).slice(0, 300) }); }));
      }
    }
    if (!await Delivery.exists({ ...mine, status: { $in: ['Pending', 'Sending'] } })) await Campaign.updateOne(holds, { $set: { status: 'Done', finishedat: new Date() } });
  } catch (e) { await pause(e.message); if (!e.status) console.error('Campaign', String(c._id), e.message); }
  finally { clearInterval(beat); await Campaign.updateOne({ _id: id, worker: ME }, { $set: { lease: null } }).catch(() => {}); }
  // Continue pressed while the last messages were still going out.
  const left = await Campaign.exists({ _id: id, status: 'Sending', lease: null }); if (left && await Delivery.exists({ ...mine, status: 'Pending' })) return module.exports.run(id);
  return Campaign.findById(id).lean();
}
async function tick(now = new Date()) {
  for (let i = 0; i < 20; i++) { const c = await Campaign.findOneAndUpdate({ $or: [{ status: 'Scheduled', scheduledat: { $lte: now } }, { status: 'Preparing', updatedAt: { $lt: new Date(+now - 600000) } }] }, { $set: { status: 'Preparing', updatedAt: now } }, { new: true }).lean(); if (!c) break; await start(c).catch(e => console.warn('Campaign not started:', e.message)); }
  for (const c of await Campaign.find({ status: 'Sending', $or: [{ lease: null }, { lease: { $lt: now } }] }).select('_id').lean()) run(c._id).catch(e => console.error('Campaign', e.message));
}
let timer = null; const startScheduler = () => { if (timer) return; timer = setInterval(() => { if (Campaign.db.readyState === 1) tick().catch(e => console.error('Campaigns:', e.message)); }, 60000); timer.unref?.(); };

/* ---------- asked to stop ---------- */
async function stopList(colid) { return { rows: (await Stop.find({ colid }).sort({ createdAt: -1 }).limit(5000).lean()).map(r => ({ ...r, _id: String(r._id) })) }; }
async function addStop(actor, b) { const channel = b?.channel === 'WhatsApp' ? 'WhatsApp' : 'Email', key = channel === 'Email' ? low(b?.value) : A.mobile(b?.value); if (channel === 'Email' ? !A.validEmail(key) : !key) throw fail(channel === 'Email' ? 'Enter a valid email' : 'Enter a valid mobile number', 400, { value: channel === 'Email' ? 'Enter a valid email' : 'Enter a valid mobile number' }); if (await Stop.exists({ colid: actor.colid, channel, key })) throw fail('Already in the list', 409, { value: 'Already in the list' }); await Stop.create({ colid: actor.colid, channel, key, name: text(b?.name).slice(0, 100), via: 'Staff', createdby: actor.email }); return { message: 'Added. No campaign goes to this person now.' }; }
async function removeStop(colid, id) { const r = await Stop.deleteOne({ _id: S.oid(text(id)), colid }); if (!r.deletedCount) throw fail('Already removed', 404); return { message: 'Removed. Campaigns can go to this person again.' }; }

async function options(colid) {
  const [senders, automatic, p, forms, base] = await Promise.all([Mail.senders(colid), deps.config(colid), wa.options(colid), Form.find({ colid, isactive: { $not: /^no$/i } }).select('formid title').sort({ title: 1 }).lean(), M.trackBase(colid)]);
  return { fields: A.FIELDS, ops: A.OPS, conditions: A.CONDITIONS, behaviour: Object.fromEntries(Object.entries(A.BEHAVIOUR).map(([k, [l]]) => [k, l])), channels: A.CHANNEL, details: M.FIELDS, wadetails: WAFIELDS, senders, automatic: automatic?.username || '', ping: { configs: (p.configs || []).map(c => ({ id: String(c._id), phoneid: c.phoneid })), templates: (p.templates || []).map(t => ({ id: String(t._id), name: text(t.templatename) || t.templatecode, code: t.templatecode, variables: Number(t.noofvariables || 0), names: t.variablenames })), balance: p.balance || 0 }, forms: forms.map(f => ({ formid: f.formid, title: text(f.title) || f.formid })), trackingurl: base.replace(/\/api\/.*$/, '') };
}
module.exports = { save, launch, change, run, tick, startScheduler, options, stopList, addStop, removeStop, oneCampaign, wa, prepare, WAFIELDS };
