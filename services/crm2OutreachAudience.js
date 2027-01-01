// Who gets a campaign: filters on leads, saved groups, and people of an earlier campaign (opened, not opened ...).
// Inactive leads are never included.
const { Group, Campaign, Delivery, Stop } = require('../Models/crm2outreachds'), { Lead } = require('../Models/crm2ds'), Application = require('../Models/admissionapplicationdynamic');
const { DONE } = require('./admissionFees'), S = require('./staffGuard');
const { text, exact, fail, natural } = S, low = v => text(v).toLowerCase(), DAY = 864e5, MAX = 10000;
const PATH = { program: 'programcode' };
const list = [
  ['application', 'Application', 'choice', [['notstarted', 'Not started'], ['started', 'Started'], ['draft', 'Started, not submitted'], ['submitted', 'Submitted'], ['applicationfee', 'Application fee paid'], ['provisional', 'Provisional fee paid']]],
  ['academicyear', 'Academic year', 'list'], ['program', 'Program', 'list'], ['pipeline', 'Stage', 'list'], ['source', 'Source', 'list'], ['utmsource', 'UTM source', 'list'], ['counsellorname', 'Counselor', 'list'],
  ['leadrating', 'Lead rating', 'list'], ['crmcategory', 'Lead category', 'list'], ['leadgroup', 'Lead group', 'list'], ['type', 'Lead type', 'list'], ['publisher', 'Publisher', 'list'], ['agentname', 'Agent', 'list'], ['telecallername', 'Telecaller', 'list'],
  ['country', 'Country', 'list'], ['state', 'State', 'list'], ['district', 'District', 'list'], ['city', 'City', 'list'], ['pincode', 'PIN code', 'list'], ['gender', 'Gender', 'list'], ['category', 'Category', 'list'], ['quota', 'Quota', 'list'],
  ['dateadded', 'Date added', 'date'], ['followupdate', 'Follow-up date', 'date'], ['campusvisitdate', 'Campus visit date', 'date'], ['12thmarks', '12th marks', 'number'], ['10thmarks', '10th marks', 'number'],
  ['login', 'Lead login', 'choice', [['yes', 'Has a login'], ['no', 'No login yet']]], ['admitted', 'Admitted', 'choice', [['yes', 'Admitted'], ['no', 'Not admitted']]],
  ['engagement', 'Campaign opens', 'choice', [['opened', 'Opened a campaign'], ['neveropened', 'Got campaigns, never opened'], ['clicked', 'Clicked a link'], ['neverclicked', 'Opened, never clicked'], ['neversent', 'Never got a campaign']]], ['lastemail', 'Last campaign message', 'contact'], ['name', 'Name', 'text'], ['email', 'Email', 'text'], ['phone', 'Mobile', 'text']
];
const OWN = new Set(['application', 'program', 'login', 'engagement', 'lastemail']);
const FIELDS = list.filter(([f]) => OWN.has(f) || Lead.schema.path(f)).map(([field, label, type, options]) => ({ field, label, type, options: options?.map(([value, name]) => ({ value, label: name })) }));
const OPS = { choice: ['is'], list: ['is', 'isnot', 'contains', 'empty', 'filled'], text: ['contains', 'is', 'empty', 'filled'], date: ['from', 'to', 'lastdays', 'empty', 'filled'], number: ['min', 'max', 'empty', 'filled'], contact: ['never', 'within', 'notwithin'] };
const rx = v => new RegExp(text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), NONE = ['empty', 'filled', 'never'];
// A date typed by staff is a day in India.
const day = v => { const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+05:30`) : null; return d && !Number.isNaN(+d) ? d : null; };

function cleanRules(rules) {
  if (rules === undefined || rules === null) return []; if (!Array.isArray(rules) || rules.length > 20) throw fail('Use at most 20 filters');
  const errors = {}, out = rules.map((r, i) => {
    const f = FIELDS.find(x => x.field === text(r?.field)), op = text(r?.op), values = [...new Set((Array.isArray(r?.values) ? r.values : []).map(v => text(v).slice(0, 120)).filter(Boolean))], bad = m => { errors[`rules.${i}`] = m; };
    if (!f) { bad('Choose what to filter by'); return null; } if (!OPS[f.type].includes(op)) { bad(`Choose how to compare ${f.label}`); return null; }
    if (NONE.includes(op)) return { field: f.field, op, values: [] };
    if (!values.length) bad(`Choose a value for ${f.label}`); else if (values.length > 100) bad(`Choose at most 100 values for ${f.label}`);
    else if (f.type === 'choice' && values.some(v => !f.options.some(o => o.value === v))) bad(`Choose ${f.label} from the list`);
    else if (['from', 'to'].includes(op) && !day(values[0])) bad(`Enter a valid date for ${f.label}`);
    else if (['lastdays', 'within', 'notwithin'].includes(op) && !(Number.isInteger(Number(values[0])) && Number(values[0]) >= 1 && Number(values[0]) <= 3650)) bad(`Enter 1 to 3,650 days for ${f.label}`);
    else if (['min', 'max'].includes(op) && !Number.isFinite(Number(values[0]))) bad(`Enter a number for ${f.label}`);
    return { field: f.field, op, values: ['is', 'isnot'].includes(op) ? values : values.slice(0, 1) };
  });
  for (const [i, r] of out.entries()) {
    if (!r || errors[`rules.${i}`]) continue; const twin = (op) => out.find((x, n) => n !== i && x?.field === r.field && x.op === op);
    if (out.some((x, n) => n < i && x && x.field === r.field && x.op === r.op)) errors[`rules.${i}`] = 'This filter is already used above';
    else if (r.op === 'from' && twin('to') && r.values[0] > twin('to').values[0]) errors[`rules.${i}`] = 'The from date is after the to date';
    else if (r.op === 'min' && twin('max') && Number(r.values[0]) > Number(twin('max').values[0])) errors[`rules.${i}`] = 'The lowest value is more than the highest';
  }
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors); return out;
}
const SUBMITTED = /^(applied|submitted|admitted|approved|accepted|enrolled)$/i;
async function applied(colid, state, years) {
  const rows = await Application.find({ colid, ...(years?.length ? { academicyear: { $in: years.map(exact) } } : {}) }).select('crmleadid email applicationstatus paymentstatus provisionalpaymentstatus').lean();
  const ok = a => (state === 'started' ? true : state === 'applicationfee' ? DONE.includes(text(a.paymentstatus)) : state === 'provisional' ? DONE.includes(text(a.provisionalpaymentstatus)) : SUBMITTED.test(text(a.applicationstatus)) || DONE.includes(text(a.paymentstatus)));
  const own = rows.filter(ok), ids = [...new Set(own.map(a => a.crmleadid && String(a.crmleadid)).filter(Boolean))], emails = [...new Set(own.filter(a => !a.crmleadid).map(a => low(a.email)).filter(Boolean))];
  return { $or: [{ _id: { $in: ids } }, { emailkey: { $in: emails } }] };
}
async function query(colid, rules) {
  const and = [], years = rules.find(r => r.field === 'academicyear' && r.op === 'is')?.values, codes = rules.find(r => r.field === 'program' && r.op === 'is')?.values, any = l => ({ $in: l.map(exact) });
  // Year and program of the same choice, not a program of one year and another year.
  if (years || codes) and.push({ $or: [{ programsinterested: { $elemMatch: { ...(years ? { academicyear: any(years) } : {}), ...(codes ? { programcode: any(codes) } : {}) } } }, { ...(years ? { academicyear: any(years) } : {}), ...(codes ? { programcode: any(codes) } : {}) }] });
  for (const r of rules) {
    const { field, op, values } = r, v = values[0], f = PATH[field] || field, inner = { academicyear: 'programsinterested.academicyear', program: 'programsinterested.programcode' }[field];
    if (op === 'is' && inner) continue;
    if (field === 'application') { const parts = await Promise.all(values.map(async s => (s === 'notstarted' ? { $nor: [await applied(colid, 'started', years)] } : s === 'draft' ? { $and: [await applied(colid, 'started', years), { $nor: [await applied(colid, 'submitted', years)] }] } : applied(colid, s, years)))); and.push({ $or: parts }); }
    else if (field === 'login') { if (values.length === 1) and.push({ password: v === 'yes' ? { $nin: [null, ''] } : { $in: [null, ''] } }); }
    else if (field === 'admitted') { if (values.length === 1) and.push(v === 'yes' ? { admitted: 'Yes' } : { admitted: { $ne: 'Yes' } }); }
    else if (field === 'engagement') { const m = await behaviour(colid), sent = [...m].filter(([, x]) => x.sent).map(([k]) => k); and.push({ $or: values.map(s => ({ _id: s === 'neversent' ? { $nin: sent } : { $in: [...m].filter(([, x]) => BEHAVIOUR[s][1](x)).map(([k]) => k) } })) }); }
    else if (field === 'lastemail') { const ids = await Delivery.distinct('leadid', { colid, kind: 'Campaign', status: { $in: ['Sent', 'Unknown'] }, ...(op === 'never' ? {} : { sentAt: { $gte: new Date(Date.now() - v * DAY) } }) }); and.push({ _id: { [op === 'within' ? '$in' : '$nin']: ids.filter(Boolean) } }); }
    else if (op === 'empty') and.push(inner ? { [f]: { $in: [null, ''] }, [inner]: { $exists: false } } : { [f]: { $in: ['date', 'number'].includes(FIELDS.find(x => x.field === field).type) ? [null] : [null, ''] } });
    else if (op === 'filled') and.push(inner ? { $or: [{ [f]: { $nin: [null, ''] } }, { [inner]: { $exists: true } }] } : { [f]: { $nin: ['date', 'number'].includes(FIELDS.find(x => x.field === field).type) ? [null] : [null, ''] } });
    else if (op === 'is') and.push({ [f]: any(values) }); else if (op === 'isnot') and.push({ $nor: [{ [f]: any(values) }, ...(inner ? [{ [inner]: any(values) }] : [])] });
    else if (op === 'contains') and.push(inner ? { $or: [{ [f]: rx(v) }, { [inner]: rx(v) }] } : { [f]: rx(v) });
    else if (op === 'min' || op === 'max') and.push({ [f]: { [op === 'min' ? '$gte' : '$lte']: Number(v) } });
    else { const w = op === 'from' ? { $gte: day(v) } : op === 'to' ? { $lt: new Date(+day(v) + DAY) } : { $gte: new Date(Date.now() - v * DAY) }; and.push(f === 'dateadded' ? { $or: [{ dateadded: w }, { dateadded: null, createdAt: w }] } : { [f]: w }); }
  }
  return { colid, active: { $ne: 'No' }, ...(and.length ? { $and: and } : {}) };
}
const ids = v => { const l = [...new Set((Array.isArray(v) ? v : []).map(text))]; if (l.some(x => !/^[a-f\d]{24}$/i.test(x))) throw fail('A chosen lead is not valid'); if (l.length > MAX) throw fail('Choose at most 10,000 leads'); return l; };
// What each lead did with the campaigns sent to them (only some campaigns when ids are given).
const has = (...c) => ({ $sum: { $cond: [{ $and: c }, 1, 0] } }), SENT = { $eq: ['$status', 'Sent'] };
async function behaviour(colid, only, leads) {
  const rows = await Delivery.aggregate([{ $match: { colid, kind: 'Campaign', ...(only ? { campaignid: { $in: only } } : {}), ...(leads ? { leadid: { $in: leads } } : {}) } }, { $group: { _id: '$leadid', sent: has(SENT), tracked: has(SENT, { $or: ['$tracked', { $gt: ['$deliveredat', null] }] }), opened: has(SENT, { $gt: ['$openedat', null] }), clicked: has(SENT, { $gt: ['$clickedat', null] }), failed: has({ $eq: ['$status', 'Failed'] }), last: { $max: '$lastopenedat' } } }]);
  return new Map(rows.filter(r => r._id).map(({ _id, ...x }) => [_id, x]));
}
// Never opened only counts people whose messages could be followed.
const BEHAVIOUR = { opened: ['Opened', x => x.opened > 0], neveropened: ['Never opened', x => x.tracked > 0 && !x.opened], clicked: ['Clicked a link', x => x.clicked > 0], neverclicked: ['Opened, never clicked', x => x.opened > 0 && !x.clicked], sent: ['Got a message', x => x.sent > 0], neversent: ['Nothing sent yet', x => !x.sent], failed: ['Could not be sent', x => x.failed > 0 && !x.sent] };
const NOTHING = { sent: 0, tracked: 0, opened: 0, clicked: 0, failed: 0 };
// The campaigns of a group are those sent to it, and every follow-up of them.
async function groupCampaigns(colid, id) { const own = (await Campaign.find({ colid, 'audience.type': 'group', 'audience.groupid': String(id) }).select('_id').lean()).map(c => String(c._id)), more = (await Campaign.find({ colid, rootid: { $in: own } }).select('_id').lean()).map(c => String(c._id)); return [...new Set([...own, ...more])]; }
const since = days => new Date(+new Date(`${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)}T00:00:00+05:30`) - (days - 1) * DAY);
const campaignsOf = async (colid, a) => (a.type === 'repeat' ? [text(a.parentid)] : a.type === 'group' ? groupCampaigns(colid, a.groupid) : a.type === 'campaigns' ? (await Campaign.find({ colid, startedat: { $gte: since(a.days) } }).select('_id').lean()).map(c => String(c._id)) : null);
const groupQuery = async (colid, g) => { const q = g.kind === 'Fixed' ? { colid, active: { $ne: 'No' }, _id: { $in: g.leadids } } : await query(colid, g.rules); return g.kind === 'Live' && g.without?.length ? { $and: [q, { _id: { $nin: g.without } }] } : q; };
const CONDITIONS = { all: 'Everyone who got it', opened: 'Opened', notopened: 'Did not open', clicked: 'Clicked a link', notclicked: 'Opened, did not click', notstarted: 'Application still not started', failed: 'Not sent the first time', chosen: 'Chosen people' };
const CHANNEL = { Email: Object.keys(CONDITIONS).filter(k => k !== 'chosen'), WhatsApp: ['all', 'opened', 'notopened', 'notstarted', 'failed'] };
// People of an earlier campaign. Opened and not opened only count messages that could be followed.
async function repeatIds(parent, condition) {
  const sent = { campaignid: String(parent._id), status: 'Sent' }, follow = parent.channel === 'Email' ? { tracked: true } : { deliveredat: { $ne: null } };
  const q = { all: sent, notstarted: sent, opened: { ...sent, openedat: { $ne: null } }, notopened: { ...sent, ...follow, openedat: null }, clicked: { ...sent, clickedat: { $ne: null } }, notclicked: { ...sent, openedat: { $ne: null }, clickedat: null }, failed: { campaignid: String(parent._id), status: 'Failed' } }[condition];
  return Delivery.distinct('leadid', q);
}
const SPEED = [['Within 1 hour', 1], ['1 to 6 hours', 6], ['6 to 24 hours', 24], ['1 to 3 days', 72], ['Later', Infinity]], speedOf = d => { const h = (d.openedat - d.sentAt) / 36e5; return SPEED.find(([, max]) => h <= max)[0]; };
const OUTCOME = { started: 'Application started', paid: 'Paid a fee', enrolled: 'Enrolled' }, REACH = { email: 'Can get email', whatsapp: 'Can get WhatsApp', stopped: 'Asked to stop' }, KINDS = ['program', 'source', 'stage', 'reach', 'behaviour', 'outcome', 'speed', 'day', 'sentday', 'sentopened', 'hour', 'link'];
const ist = d => new Date(+d + 330 * 60000).toISOString(), named = v => text(v) || 'Not filled', programName = l => { const p = first(l); return p.programcode ? `${text(p.program)} (${text(p.programcode)})` : 'Not filled'; };
function cleanParts(list) {
  if (!list) return []; if (!Array.isArray(list) || list.length > 6) throw fail('Choose the people again');
  return list.map(x => { const kind = text(x?.kind), value = text(x?.value).slice(0, 2000), known = { behaviour: BEHAVIOUR, outcome: OUTCOME, reach: REACH }[kind]; if (!KINDS.includes(kind) || !value || (known && !Object.hasOwn(known, value)) || (kind === 'hour' && !/^(\d|1\d|2[0-3])$/.test(value)) || (['day', 'sentday', 'sentopened'].includes(kind) && !/^\d{4}-\d{2}(-\d{2})?$/.test(value))) throw fail('Choose the people again'); return { kind, value }; });
}
const partText = ({ kind, value }) => ({ behaviour: BEHAVIOUR[value]?.[0], outcome: OUTCOME[value], reach: REACH[value], day: `opened on ${value}`, sentday: `sent on ${value}`, sentopened: `sent on ${value} and opened`, hour: `opened from ${value}:00`, speed: `opened ${low(value)}`, link: `clicked ${value.slice(0, 60)}` }[kind] || value);
// The leads behind one box. Each box is counted with the same rules, so its number and its list agree.
async function partIds(colid, a, q, { kind, value }) {
  const campaigns = await campaignsOf(colid, a), need = () => { if (!campaigns) throw fail('Choose the people again'); return campaigns; };
  if (kind === 'behaviour') { const m = await behaviour(colid, campaigns), test = BEHAVIOUR[value][1]; return value === 'neversent' ? { $nin: [...m].filter(([, x]) => x.sent).map(([k]) => k) } : { $in: [...m].filter(([, x]) => test(x)).map(([k]) => k) }; }
  if (kind === 'outcome') { const o = await require('./crm2OutreachReport').outcomes(colid, need()); return { $in: [...new Set([...o.values()].flatMap(x => [...x[value]]))] }; }
  if (['speed', 'day', 'sentday', 'sentopened', 'hour', 'link'].includes(kind) || (a.type === 'repeat' && ['program', 'source'].includes(kind))) {
    const rows = await Delivery.find({ campaignid: { $in: need() }, ...(['speed', 'day', 'hour', 'sentopened'].includes(kind) ? { openedat: { $ne: null }, status: 'Sent' } : kind === 'sentday' ? { status: 'Sent' } : kind === 'link' ? { clicks: { $gt: 0 }, links: value } : {}) }).select('leadid sentAt openedat links hits program source -_id').lean();
    const test = { speed: d => speedOf(d) === value, day: d => ist(d.openedat).startsWith(value), sentday: d => ist(d.sentAt).startsWith(value), sentopened: d => ist(d.sentAt).startsWith(value), hour: d => new Date(+d.openedat + 330 * 60000).getUTCHours() === Number(value), link: d => d.links.some((u, i) => u === value && d.hits?.[i] > 0), program: d => named(d.program) === value, source: d => named(d.source) === value }[kind]; return { $in: [...new Set(rows.filter(test).map(d => d.leadid))] };
  }
  const [rows, no] = await Promise.all([Lead.find(q).select('email phone source pipeline program programcode academicyear programsinterested').lean(), kind === 'reach' ? stops(colid) : null]);
  const test = { program: l => programName(l) === value, source: l => named(l.source) === value, stage: l => named(l.pipeline) === value, reach: l => (value === 'email' ? !blocked(l, 'Email', no) : value === 'whatsapp' ? !blocked(l, 'WhatsApp', no) : asked(l, no)) }[kind]; return { $in: rows.filter(test).map(l => l._id) };
}
async function audienceQuery(colid, a) {
  const parts = cleanParts(a?.parts), q = await baseQuery(colid, a), and = []; if (a.type !== 'leads' && a.leadids?.length) and.push({ _id: { $in: ids(a.leadids) } });
  for (const p of parts) and.push({ _id: await partIds(colid, a, q, p) }); return and.length ? { $and: [q, ...and] } : q;
}
async function baseQuery(colid, a) {
  if (a?.type === 'campaigns') { if (!Number.isInteger(a.days) || a.days < 1 || a.days > 366) throw fail('Choose the days again'); return { colid, active: { $ne: 'No' }, _id: { $in: await Delivery.distinct('leadid', { campaignid: { $in: await campaignsOf(colid, a) }, status: 'Sent' }) } }; }
  if (a?.type === 'group') { const g = /^[a-f\d]{24}$/i.test(text(a.groupid)) && await Group.findOne({ _id: a.groupid, colid }).lean(); if (!g) throw fail('Choose a group', 400, { audience: 'This group no longer exists. Choose another one.' }); return groupQuery(colid, g); }
  if (a?.type === 'rules') return query(colid, cleanRules(a.rules)); if (a?.type === 'leads') return { colid, active: { $ne: 'No' }, _id: { $in: ids(a.leadids) } };
  if (a?.type === 'repeat') {
    const p = /^[a-f\d]{24}$/i.test(text(a.parentid)) && await Campaign.findOne({ _id: a.parentid, colid }).lean(); if (!p) throw fail('The first campaign no longer exists', 400, { audience: 'The first campaign no longer exists' });
    if (a.condition === 'chosen') { if (!a.leadids?.length) throw fail('Choose at least one lead', 400, { audience: 'Choose at least one lead' }); return { colid, active: { $ne: 'No' }, _id: { $in: await Delivery.distinct('leadid', { campaignid: String(p._id) }) } }; }
    if (!CHANNEL[p.channel].includes(a.condition)) throw fail('Choose who gets the repeat', 400, { audience: 'Choose who gets the repeat' });
    const q = { colid, active: { $ne: 'No' }, _id: { $in: await repeatIds(p, a.condition) } }; return a.condition === 'notstarted' ? { $and: [q, await query(colid, [{ field: 'application', op: 'is', values: ['notstarted'] }])] } : q;
  }
  throw fail('Choose who gets this campaign', 400, { audience: 'Choose who gets this campaign' });
}
const SELECT = 'name email phone photo pipeline source city state academicyear program programcode programsinterested counsellorname counselloremail leadrating dateadded createdAt admitted username';
const first = l => [...(l.programsinterested || [])].sort((a, b) => (a.priority || 99) - (b.priority || 99))[0] || { program: l.program, programcode: l.programcode, academicyear: l.academicyear };
const validEmail = v => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(text(v)), mobile = v => { const d = text(v).replace(/\D/g, '').replace(/^0+(?=\d{10}$)/, ''), n = d.length === 10 ? `91${d}` : d; return /^[1-9]\d{10,14}$/.test(n) ? n : ''; };
const stops = async colid => { const rows = await Stop.find({ colid }).select('channel key').lean(); return { Email: new Set(rows.filter(r => r.channel === 'Email').map(r => r.key)), WhatsApp: new Set(rows.filter(r => r.channel === 'WhatsApp').map(r => r.key)) }; };
// Why someone cannot be written to; '' when they can.
const blocked = (l, channel, no) => (channel === 'Email' ? (!validEmail(l.email) ? 'No valid email' : no.Email.has(low(l.email)) ? 'Asked not to get campaign emails' : '') : !mobile(l.phone) ? 'No valid mobile number' : no.WhatsApp.has(mobile(l.phone)) ? 'Asked not to get WhatsApp campaigns' : '');
const asked = (l, no) => no.Email.has(low(l.email)) || no.WhatsApp.has(mobile(l.phone));
const top = (rows, get, value = get) => [...rows.reduce((m, r) => { const k = named(get(r)), x = m.get(k) || { name: k, value: text(value(r)), n: 0 }; x.n += 1; return m.set(k, x); }, new Map()).values()].sort((a, b) => b.n - a.n || natural(a.name, b.name)).slice(0, 60);
const card = l => { const p = first(l); return { _id: String(l._id), name: text(l.name), email: text(l.email), phone: text(l.phone), pipeline: text(l.pipeline), source: text(l.source), city: text(l.city), counselor: text(l.counsellorname), program: text(p.program), programcode: text(p.programcode), academicyear: text(p.academicyear), added: l.dateadded || l.createdAt }; };
// How many people, who can be reached, what they are like, and one page of them.
async function preview(colid, a, { q = '', page = 1, all = false } = {}) {
  const base = await audienceQuery(colid, a), total = await Lead.countDocuments(base); if (total > MAX && all) throw fail('More than 10,000 leads match. Add a filter.');
  const [light, no] = await Promise.all([Lead.find(base).select('email phone source pipeline program programcode academicyear programsinterested').limit(MAX).lean(), stops(colid)]), s = text(q).slice(0, 80), shown = s ? { $and: [base, { $or: ['name', 'email', 'phone', 'city'].map(f => ({ [f]: rx(s) })) }] } : base, size = all ? MAX : 20, p = Math.max(1, Math.min(10000, Number(page) || 1));
  const [found, rows] = await Promise.all([s ? Lead.countDocuments(shown) : total, Lead.find(shown).select(SELECT).sort({ createdAt: -1, _id: 1 }).skip(all ? 0 : (p - 1) * size).limit(size).lean()]);
  // For groups and campaigns: what each person on this page did with them.
  const followed = ['group', 'campaigns', 'repeat'].includes(a?.type) && rows.length ? await behaviour(colid, await campaignsOf(colid, a), rows.map(l => String(l._id))) : null;
  return { total, tooMany: total > MAX, email: light.filter(l => !blocked(l, 'Email', no)).length, whatsapp: light.filter(l => !blocked(l, 'WhatsApp', no)).length, stopped: light.filter(l => asked(l, no)).length, sources: top(light, l => l.source), stages: top(light, l => l.pipeline), programs: top(light, programName, l => first(l).programcode), found, page: p, pages: Math.max(1, Math.ceil(found / size)), rows: rows.map(l => ({ ...card(l), ...(followed ? { seen: followed.get(String(l._id)) || NOTHING } : {}) })) };
}
async function values(colid, field) {
  const f = FIELDS.find(x => x.field === text(field)); if (f?.type !== 'list') throw fail('This filter has no list');
  if (field === 'program' || field === 'academicyear') {
    const Program = require('../Models/mprograms'), [own, chosen] = await Promise.all([Program.find({ colid }).select('program programcode year').lean(), Lead.aggregate([{ $match: { colid } }, { $unwind: '$programsinterested' }, { $group: { _id: field === 'program' ? '$programsinterested.programcode' : '$programsinterested.academicyear', name: { $first: '$programsinterested.program' } } }])]), m = new Map();
    for (const c of chosen) if (text(c._id)) m.set(low(c._id), { value: text(c._id), label: field === 'program' ? `${text(c.name)} (${text(c._id)})` : text(c._id) }); for (const p of own) { const v = text(field === 'program' ? p.programcode : p.year); if (v) m.set(low(v), { value: v, label: field === 'program' ? `${text(p.program)} (${v})` : v }); }
    if (field === 'academicyear') for (const v of await Lead.distinct('academicyear', { colid })) if (text(v) && !m.has(low(v))) m.set(low(v), { value: text(v), label: text(v) });
    return { values: [...m.values()].sort((a, b) => (field === 'academicyear' ? natural(b.label, a.label) : natural(a.label, b.label))).slice(0, 2000) };
  }
  return { values: S.uniq(await Lead.distinct(field, { colid })).slice(0, 2000).map(v => ({ value: v, label: v })) };
}

/* ---------- groups ---------- */
async function saveGroup(actor, b) {
  const colid = actor.colid, id = text(b?.id), name = text(b?.name), errors = {}, kind = b?.kind === 'Fixed' ? 'Fixed' : 'Live', old = id ? await Group.findOne({ _id: S.oid(id), colid }).lean() : null; if (id && !old) throw fail('Group not found', 404);
  if (!name) errors.name = 'Enter the group name'; else if (name.length > 80) errors.name = 'Use at most 80 letters'; else if (await Group.exists({ colid, namekey: low(name), ...(id ? { _id: { $ne: id } } : {}) })) errors.name = 'Another group has this name'; if (text(b?.note).length > 300) errors.note = 'Use at most 300 letters';
  let rules = []; try { rules = cleanRules(b?.rules); } catch (e) { Object.assign(errors, e.errors || { rules: e.message }); }
  let leadids = [], without = []; if (!Object.keys(errors).length) { if (kind === 'Fixed') { leadids = ids(b?.leadids); if (!leadids.length) errors.leadids = 'Tick at least one lead'; else { const found = (await Lead.find({ colid, _id: { $in: leadids } }).select('_id').lean()).map(l => String(l._id)); if (!found.length) errors.leadids = 'These leads no longer exist'; leadids = found; } } else { without = ids(b?.without); if (!rules.length) errors.rules = 'Add at least one filter, or save the ticked leads as a fixed group'; } }
  S.invalid(errors); const set = { name, namekey: low(name), note: text(b?.note), kind, rules, leadids, without, updatedby: actor.email };
  const g = id ? await Group.findOneAndUpdate({ _id: id, colid }, { $set: set }, { new: true }).lean() : (await Group.create({ ...set, colid, createdby: actor.email, createdbyname: actor.name })).toObject();
  return { group: { _id: String(g._id), name: g.name }, message: `Group ${id ? 'saved' : 'created'} with ${S.plural(await Lead.countDocuments(await groupQuery(colid, g)), 'lead')}` };
}
async function groups(colid) {
  const [rows, used, no] = await Promise.all([Group.find({ colid }).sort({ updatedAt: -1 }).limit(300).lean(), Campaign.aggregate([{ $match: { colid, 'audience.type': 'group' } }, { $group: { _id: '$audience.groupid', n: { $sum: 1 }, last: { $max: '$startedat' } } }]), stops(colid)]);
  const out = []; for (let i = 0; i < rows.length; i += 10) out.push(...await Promise.all(rows.slice(i, i + 10).map(async g => { let problem = '', people = []; try { people = await Lead.find(await groupQuery(colid, g)).select('email phone').limit(MAX + 1).lean(); } catch (e) { problem = e.message; } const u = used.find(x => x._id === String(g._id)); return { ...g, _id: String(g._id), leadids: g.kind === 'Fixed' ? g.leadids : [], total: people.length, email: people.filter(l => !blocked(l, 'Email', no)).length, whatsapp: people.filter(l => !blocked(l, 'WhatsApp', no)).length, campaigns: u?.n || 0, last: u?.last || null, problem }; })));
  return { rows: out };
}
// One group: who is in it, what its people did, and its campaigns with their follow-ups.
async function oneGroup(colid, id) {
  const g = await Group.findOne({ _id: S.oid(text(id)), colid }).lean(); if (!g) throw fail('This group no longer exists', 404); const R = require('./crm2OutreachReport'), cids = await groupCampaigns(colid, g._id);
  const [people, m, no, rows] = await Promise.all([Lead.find(await groupQuery(colid, g)).select('email phone').limit(MAX + 1).lean(), behaviour(colid, cids), stops(colid), R.campaigns(colid, cids)]), acts = people.map(l => m.get(String(l._id)) || NOTHING), add = k => rows.reduce((t, c) => t + c[k], 0), cost = add('cost'), money = add('money');
  return { group: { ...g, _id: String(g._id), leadids: g.kind === 'Fixed' ? g.leadids : [] }, total: people.length, email: people.filter(l => !blocked(l, 'Email', no)).length, whatsapp: people.filter(l => !blocked(l, 'WhatsApp', no)).length, stopped: people.filter(l => asked(l, no)).length, window: R.WINDOW, behaviour: tally(acts), campaigns: rows, totals: { ...Object.fromEntries(['sent', 'tracked', 'opened', 'clicked', 'failed', 'started', 'paid', 'enrolled'].map(k => [k, add(k)])), money, cost, roi: R.roi(money, cost) } };
}
const tally = acts => Object.fromEntries(Object.entries(BEHAVIOUR).map(([k, [, test]]) => [k, acts.filter(test).length]));
async function removeGroup(colid, id) { const open = await Campaign.findOne({ colid, 'audience.groupid': S.oid(id), status: { $in: ['Draft', 'Scheduled', 'Preparing'] } }).select('name').lean(); if (open) throw fail(`The campaign “${open.name}” still uses this group. Change or delete it first.`, 409); const r = await Group.deleteOne({ _id: id, colid }); if (!r.deletedCount) throw fail('Group not found', 404); return { message: 'Group deleted' }; }
// Excel rows (email or mobile) matched with leads. Nothing is saved here.
async function matchRows(colid, rows) {
  const { phoneKeys } = require('./crm2ApplicationLead'), clean = rows.map(r => ({ rowNumber: r.rowNumber, email: low(r.email), phone: text(r.phone) })), emails = clean.map(r => r.email).filter(Boolean), phones = [...new Set(clean.flatMap(r => (r.phone ? phoneKeys(r.phone) : [])))];
  const leads = await Lead.find({ colid, $or: [{ emailkey: { $in: emails } }, { phonekey: { $in: phones } }] }).select('+emailkey +phonekey name email phone active').lean(), byEmail = new Map(leads.map(l => [l.emailkey, l])), byPhone = new Map(leads.map(l => [l.phonekey, l])), seen = new Map();
  return clean.map(r => { const a = r.email && byEmail.get(r.email), b = r.phone && phoneKeys(r.phone).map(k => byPhone.get(k)).find(Boolean), l = a || b, id = l && String(l._id); let error = !r.email && !r.phone ? 'Enter the email or the mobile' : !l ? 'No lead has this email or mobile' : a && b && String(a._id) !== String(b._id) ? 'The email and the mobile belong to two different leads' : l.active === 'No' ? 'This lead is inactive' : seen.has(id) ? `Same lead as row ${seen.get(id)}` : ''; if (id && !seen.has(id)) seen.set(id, r.rowNumber); return { ...r, name: text(l?.name), leadid: error ? '' : id, error }; });
}
module.exports = { BEHAVIOUR, SPEED, speedOf, behaviour, tally, since, cleanParts, partText, oneGroup, FIELDS, OPS, CONDITIONS, CHANNEL, MAX, SELECT, cleanRules, query, audienceQuery, preview, values, saveGroup, groups, removeGroup, matchRows, stops, blocked, mobile, validEmail, first, card, repeatIds, low };
