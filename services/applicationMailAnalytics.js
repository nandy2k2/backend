// How many applicant emails were sent, delivered to the mail server, opened and clicked, and when.
// Opens are counted by a small image in the email, so they are an estimate: some mail programs hide images or load them early.
const { Log } = require('../Models/admissionformmailds'), Form = require('../Models/admissiondynamicform');
const text = v => String(v ?? '').trim(), fail = m => Object.assign(Error(m), { status: 400 }), TZ = 'Asia/Kolkata', PAGE = 50, MAX = 5000;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), start = d => new Date(`${d}T00:00:00+05:30`);
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(+start(d)) && new Date(+start(d) + 330 * 60000).toISOString().slice(0, 10) === d;
function range(q) {
  const to = text(q.to) || today(), from = text(q.from) || new Date(+start(isDay(to) ? to : today()) - 29 * 864e5 + 330 * 60000).toISOString().slice(0, 10);
  if (!isDay(from) || !isDay(to)) throw fail('Choose valid dates'); if (from > to) throw fail('The from date is after the to date'); if (+start(to) - +start(from) > 366 * 864e5) throw fail('Choose at most one year');
  return { from, to };
}
const sum = c => ({ $sum: { $cond: [c, 1, 0] } }), is = (f, v) => ({ $eq: [f, v] }), has = f => ({ $gt: [f, null] }), SENT = is('$status', 'Sent'), LIVE = { $and: [SENT, is('$tracked', true)] };
const COUNTS = { sent: sum(SENT), failed: sum(is('$status', 'Failed')), tracked: sum(LIVE), opened: sum({ $and: [LIVE, has('$openedat')] }), clicked: sum({ $and: [LIVE, has('$clickedat')] }) };
const STATES = { opened: { status: 'Sent', tracked: true, openedat: { $ne: null } }, notopened: { status: 'Sent', tracked: true, openedat: null }, clicked: { status: 'Sent', clickedat: { $ne: null } }, failed: { status: 'Failed' }, untracked: { status: 'Sent', tracked: { $ne: true } } };
const rowOf = titles => r => ({ _id: String(r._id), event: r.event, title: titles[r.event] || r.event, formid: r.formid, applicationno: r.applicationno, name: r.name, to: r.to, status: r.status, error: r.error || '', sentAt: r.sentAt || null, createdAt: r.createdAt, tracked: !!r.tracked, openedat: r.openedat || null, lastopenedat: r.lastopenedat || null, opens: r.opens || 0, clickedat: r.clickedat || null, clicks: r.clicks || 0, attachments: r.attachments || [], attachnote: r.attachnote || '' });
async function analytics(colid, q, titles) {
  const { from, to } = range(q), match = { colid, createdAt: { $gte: start(from), $lt: new Date(+start(to) + 864e5) } }; if (text(q.formid)) match.formid = text(q.formid); if (Object.hasOwn(titles, text(q.event))) match.event = text(q.event);
  const list = { ...match, ...(Object.hasOwn(STATES, text(q.state)) ? STATES[text(q.state)] : {}) }, s = text(q.q).slice(0, 80); if (s) { const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); list.$or = ['name', 'to', 'applicationno'].map(k => ({ [k]: rx })); }
  const all = q.all === '1', page = Math.max(0, Math.floor(Number(q.page) || 0)), find = Log.find(list).select('-token -links -key').sort({ createdAt: -1, _id: -1 });
  const [facet, total, rows, forms] = await Promise.all([
    all ? [{}] : Log.aggregate([{ $match: match }, { $facet: {
      totals: [{ $group: { _id: null, ...COUNTS, opens: { $sum: '$opens' } } }], events: [{ $group: { _id: '$event', ...COUNTS } }], forms: [{ $group: { _id: '$formid', ...COUNTS } }, { $sort: { sent: -1 } }, { $limit: 100 }],
      days: [{ $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: TZ } }, ...COUNTS } }],
      hours: [{ $match: { status: 'Sent', tracked: true, openedat: { $ne: null } } }, { $group: { _id: { $hour: { date: '$openedat', timezone: TZ } }, n: { $sum: 1 } } }],
      speed: [{ $match: { status: 'Sent', tracked: true, openedat: { $ne: null } } }, { $project: { h: { $divide: [{ $subtract: ['$openedat', '$sentAt'] }, 36e5] } } }, { $group: { _id: { $switch: { branches: [{ case: { $lt: ['$h', 1] }, then: 0 }, { case: { $lt: ['$h', 24] }, then: 1 }, { case: { $lt: ['$h', 72] }, then: 2 }], default: 3 } }, n: { $sum: 1 } } }]
    } }]),
    Log.countDocuments(list), all ? find.limit(MAX).lean() : find.skip(page * PAGE).limit(PAGE).lean(), Form.find({ colid }).select('formid title').sort({ title: 1 }).lean()]);
  const f = facet[0], none = { sent: 0, failed: 0, tracked: 0, opened: 0, clicked: 0 }, strip = ({ _id, ...x }) => x, name = id => text(forms.find(x => x.formid === id)?.title) || id, out = { from, to, total, page, size: PAGE, rows: rows.map(rowOf(titles)).map(r => ({ ...r, form: name(r.formid) })), cut: all && total > MAX };
  if (all) return out; const days = []; for (let t = +start(from); t <= +start(to); t += 864e5) { const day = new Date(t + 330 * 60000).toISOString().slice(0, 10); days.push({ day, ...none, ...strip(f.days.find(x => x._id === day) || {}) }); }
  return { ...out, totals: { ...none, opens: 0, ...strip(f.totals[0] || {}) }, events: Object.entries(titles).map(([id, title]) => ({ id, title, ...none, ...strip(f.events.find(x => x._id === id) || {}) })), byform: f.forms.map(x => ({ formid: x._id, title: name(x._id), ...strip(x) })), days, hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, n: f.hours.find(x => x._id === h)?.n || 0 })), speed: ['Within 1 hour', '1 to 24 hours', '1 to 3 days', 'After 3 days'].map((label, i) => ({ label, n: f.speed.find(x => x._id === i)?.n || 0 })), forms: forms.map(x => ({ formid: x.formid, title: x.title })) };
}
module.exports = { analytics, rowOf };
