// CRM 2 Admin Dashboard 2 > Campaigns and Application not started, and the email composer of the lead details screen
// (/api/v2/crm2-outreach). The institution and the person always come from the login token.
const express = require('express'), crypto = require('node:crypto'), multer = require('multer');
const S = require('../services/staffGuard'), A = require('../services/crm2OutreachAudience'), M = require('../services/crm2OutreachMail'), O = require('../services/crm2Outreach'), R = require('../services/crm2OutreachReport'), Ready = require('../services/crm2ReadyForms'), { addImage } = require('../services/applicationFormMail'), Mail = require('../services/crm2LeadFormMail'), { deps } = require('../services/crm2DocApprovalMail');
const { Delivery, Stop } = require('../Models/crm2outreachds'), { TrackingSettings } = require('../Models/crm2campaignds'), { trackingOrigin } = require('../utils/crm2Campaign'), Institution = require('../Models/institutions');
const { run, guard, fail, text } = S, router = express.Router(), DASH = '/crm2-admin-dashboard-2', MY = '/crm2-counselor-dashboard-2';
const host = req => `${/https/i.test(req.get('x-forwarded-proto') || req.protocol) ? 'https' : 'http'}://${req.get('host')}`;
const take = (req, field, size, limit) => new Promise((done, stop) => { multer({ storage: multer.memoryStorage(), limits: { fileSize: size, files: 1 } }).single(field)(req, {}, e => (e ? stop(fail(e.code === 'LIMIT_FILE_SIZE' ? `Choose a file of at most ${limit}` : 'The file could not be read')) : done(req.file))); });
const noAgents = (req, res, next) => (/^(agent|publisher)$/i.test(req.actor.role) ? res.status(403).json({ message: 'This page is for staff only' }) : next());
// WhatsApp reports (delivered, read) come to an address that only this server can make for the institution.
const pingKey = colid => crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update(`crm2-outreach-ping:${colid}`).digest('hex').slice(0, 40);

/* ---------- one lead: also for the counselor of that lead ---------- */
const both = [guard(() => [DASH, MY]), noAgents, async (req, res, next) => { try { req.own = await S.canOpen(req.actor, [DASH]) ? '' : req.actor.email; next(); } catch (e) { next(e); } }];
const lead = fn => run(async (req, a) => fn(req, a, await M.ownLead(a.colid, req.params.id, req.own)));
router.get('/lead/:id/emails', both, lead(async (req, a, l) => ({ ...await M.history(a.colid, l), lead: A.card(l) })));
router.get('/lead/:id/emails/:mail', both, lead((req, a, l) => M.show(a.colid, l, req.params.mail)));
router.get('/lead/:id/setup', both, lead(async (req, a, l) => { const [senders, automatic, forms, base] = await Promise.all([Mail.senders(a.colid), deps.config(a.colid), require('../Models/admissiondynamicform').find({ colid: a.colid, isactive: { $not: /^no$/i } }).select('formid title -_id').sort({ title: 1 }).lean(), M.trackBase(a.colid, host(req))]); return { lead: A.card(l), senders, automatic: automatic?.username || '', forms, details: M.FIELDS, tracking: !!base, stopped: !!await Stop.exists({ colid: a.colid, channel: 'Email', key: A.low(l.email) }) }; }));
router.post('/lead/:id/preview', both, lead((req, a, l) => M.preview(a.colid, req.body, l)));
router.post('/lead/:id/test', both, lead((req, a, l) => M.test(a, req.body, l)));
router.post('/lead/:id/send', both, lead((req, a, l) => M.sendLead(a, l, req.body, host(req))));
router.post('/images', both, run(async (req, a) => addImage(a, await take(req, 'image', 1048576, '1 MB'))));
router.post('/files', both, run(async (req, a) => Ready.addFile(a, await take(req, 'file', Ready.FILEBYTES, '5 MB'))));

/* ---------- campaigns ---------- */
router.use(guard(() => [DASH]), noAgents);
const get = (p, fn) => router.get(p, run(fn)), post = (p, fn) => router.post(p, run(fn));
get('/summary', (req, a) => R.summary(a.colid));
get('/overview', (req, a) => R.overview(a.colid, req.query.days));
get('/options', (req, a) => O.options(a.colid));
get('/values', (req, a) => A.values(a.colid, req.query.field));
post('/audience', (req, a) => A.preview(a.colid, req.body?.audience, { q: req.body?.q, page: req.body?.page, all: req.body?.all === true }));
get('/groups', (req, a) => A.groups(a.colid));
get('/groups/:id', (req, a) => A.oneGroup(a.colid, req.params.id));
post('/groups/save', (req, a) => A.saveGroup(a, req.body));
post('/groups/delete', (req, a) => A.removeGroup(a.colid, req.body?.id));
post('/groups/match', async (req, a) => ({ rows: await A.matchRows(a.colid, S.rowsOf(req.body?.rows)) }));
get('/campaigns/:id', (req, a) => R.report(a.colid, req.params.id));
get('/campaigns/:id/edit', async (req, a) => { const c = await O.oneCampaign(a.colid, req.params.id), files = c.email?.files?.length ? await require('../Models/crm2readyformds').File.find({ colid: a.colid, token: { $in: c.email.files } }).select('token name size -_id').lean() : []; return { campaign: { ...c, _id: String(c._id), ...(c.email ? { email: { ...c.email, files } } : {}) } }; });
get('/campaigns/:id/recipients', (req, a) => R.recipients(a.colid, req.params.id, req.query));
post('/campaigns/save', (req, a) => O.save(a, req.body, host(req)));
post('/campaigns/launch', (req, a) => O.launch(a, req.body));
post('/campaigns/change', (req, a) => O.change(a, req.body || {}));
post('/preview', (req, a) => M.preview(a.colid, req.body));
post('/test', (req, a) => M.test(a, req.body));
get('/stops', (req, a) => O.stopList(a.colid));
post('/stops/add', (req, a) => O.addStop(a, req.body));
post('/stops/remove', (req, a) => O.removeStop(a.colid, req.body?.id));
get('/tracking', async (req, a) => { const row = await TrackingSettings.findById(a.colid).select('publicUrl').lean(), here = M.origin(host(req)), base = row?.publicUrl || here; return { url: row?.publicUrl || '', here, whatsapp: base ? `${base}/api/v2/public/crm2-outreach/ping/${a.colid}/${pingKey(a.colid)}` : '' }; });
post('/tracking', async (req, a) => { let publicUrl; try { publicUrl = trackingOrigin(text(req.body?.url)); } catch (e) { throw fail(e.message, 400, { url: e.message }); } await TrackingSettings.updateOne({ _id: a.colid }, { $set: { publicUrl, updatedby: a.email } }, { upsert: true }); return { message: publicUrl ? 'Address saved' : 'Address removed' }; });

/* ---------- public: opened, clicked, stop, WhatsApp reports ---------- */
const open = express.Router(), PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'), TOKEN = /^[a-f\d]{48}$/, quiet = { timestamps: false };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
open.get('/open/:token', async (req, res) => {
  const now = new Date(); // the same opening often asks twice, so a repeat within 30 seconds is not counted
  if (TOKEN.test(req.params.token)) await Delivery.updateOne({ token: req.params.token, $or: [{ lastopenedat: null }, { lastopenedat: { $lt: new Date(+now - 30000) } }] }, { $set: { lastopenedat: now }, $min: { openedat: now }, $inc: { opens: 1 } }, quiet).catch(() => {});
  res.set({ 'Cache-Control': 'no-store, max-age=0', 'Cross-Origin-Resource-Policy': 'cross-origin' }).type('gif').send(PIXEL);
});
open.get('/link/:token/:index', async (req, res) => {
  const now = new Date(), i = Number(req.params.index), row = TOKEN.test(req.params.token) && /^\d{1,3}$/.test(req.params.index) ? await Delivery.findOne({ token: req.params.token }).select('links hits').lean().catch(() => null) : null, url = row?.links?.[i]; if (!/^https?:\/\//i.test(url || '')) return res.status(404).type('text').send('This link is not available.');
  const base = row.hits?.length ? {} : { hits: row.links.map(() => 0) }; if (base.hits) await Delivery.updateOne({ _id: row._id, 'hits.0': { $exists: false } }, { $set: base }, quiet).catch(() => {});
  await Delivery.updateOne({ _id: row._id }, { $min: { clickedat: now, openedat: now }, $max: { lastopenedat: now }, $inc: { clicks: 1, [`hits.${i}`]: 1 } }, quiet).catch(() => {}); await Delivery.updateOne({ _id: row._id, opens: { $in: [null, 0] } }, { $set: { opens: 1 } }, quiet).catch(() => {});
  return res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(302, url);
});
const page = (res, title, body, code = 200) => res.status(code).set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a"><main style="background:#fff;border-radius:20px;padding:36px;max-width:420px;margin:16px;text-align:center;box-shadow:0 18px 44px rgba(15,23,42,.12)"><h1 style="font-size:22px;margin:0 0 12px">${esc(title)}</h1>${body}</main></body></html>`);
const whose = async token => { const d = TOKEN.test(token) ? await Delivery.findOne({ token, kind: 'Campaign' }).select('colid key name').lean() : null; return d && { ...d, institution: text((await Institution.findOne({ colid: d.colid }).select('institutionname').lean())?.institutionname) || 'this institution' }; };
// Opening the link only asks. Mail programs open links by themselves, and that must not stop anybody's emails.
open.get('/stop/:token', async (req, res) => { const d = await whose(req.params.token).catch(() => null); if (!d) return page(res, 'This link is not available', '', 404); if (await Stop.exists({ colid: d.colid, channel: 'Email', key: d.key })) return page(res, 'Emails are stopped', `<p>You will not get campaign emails from ${esc(d.institution)}.</p>`); return page(res, 'Stop these emails?', `<p style="line-height:1.6">You will not get campaign emails from ${esc(d.institution)}. Emails about your own application still come.</p><form method="post"><button style="border:0;border-radius:12px;padding:14px 28px;background:#4f46e5;color:#fff;font-size:16px;font-weight:700;cursor:pointer">Stop emails</button></form>`); });
open.post('/stop/:token', async (req, res) => { const d = await whose(req.params.token).catch(() => null); if (!d) return page(res, 'This link is not available', '', 404); await Stop.updateOne({ colid: d.colid, channel: 'Email', key: d.key }, { $setOnInsert: { name: d.name, via: 'Link' } }, { upsert: true }).catch(() => {}); return page(res, 'Emails are stopped', `<p>You will not get campaign emails from ${esc(d.institution)}.</p>`); });
const known = req => /^\d{1,12}$/.test(req.params.colid) && /^[a-f\d]{40}$/.test(req.params.key) && crypto.timingSafeEqual(Buffer.from(req.params.key), Buffer.from(pingKey(Number(req.params.colid))));
open.get('/ping/:colid/:key', (req, res) => (known(req) ? res.type('text').send(/^\w{1,200}$/.test(String(req.query['hub.challenge'] || '')) ? String(req.query['hub.challenge']) : 'ok') : res.status(404).end()));
open.post('/ping/:colid/:key', async (req, res) => {
  if (!known(req)) return res.status(404).end(); const colid = Number(req.params.colid), list = v => (Array.isArray(v) ? v : []), all = [...list(req.body?.statuses), ...list(req.body?.entry).flatMap(e => list(e?.changes).flatMap(c => list(c?.value?.statuses)))].slice(0, 1000);
  for (const s of all) {
    const id = typeof s?.id === 'string' ? s.id : '', at = Number(s?.timestamp) > 0 ? new Date(Number(s.timestamp) * 1000) : new Date(), q = { colid, messageid: id, channel: 'WhatsApp' }; if (!id || Number.isNaN(+at)) continue;
    if (s.status === 'delivered') await Delivery.updateOne(q, { $min: { deliveredat: at } }, quiet).catch(() => {});
    else if (s.status === 'read') await Delivery.updateOne(q, { $min: { deliveredat: at, openedat: at }, $max: { lastopenedat: at, opens: 1 } }, quiet).catch(() => {});
    else if (s.status === 'failed') await Delivery.updateOne({ ...q, deliveredat: null }, { $set: { status: 'Failed', error: text(s.errors?.[0]?.title || s.errors?.[0]?.message || 'WhatsApp could not deliver it').slice(0, 300) } }, quiet).catch(() => {});
  }
  return res.json({ ok: true });
});
module.exports = { router, publicRouter: open, pingKey };
