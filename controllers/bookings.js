// Vehicle requisition (Transport new) at /api/v2/vehicle-requisition and classroom or meeting room booking (Estate
// management) at /api/v2/room-booking: booking, calendar, approval levels and approvals. Faculty dashboard 3 books here too.
const express = require('express'), { Request, Level, Counter } = require('../Models/bookingrequestds'), Drivers = require('../Models/transportdriverds');
const { text, key, fail, oid, plural, invalid, rowsOf, idsOf, run, guard, staff, staffBy, canOpen } = require('../services/staffGuard');
const B = require('../services/bookingRules'), C = require('../services/bookingCalendar'), mail = require('../services/bookingMail');
const FACULTY = '/faculty-dashboard-3', TRANSPORT = '/transport-new-dashboard', PAGES = { vehicle: { book: '/transport-new-vehicle-requisition', approve: '/transport-new-requisition-approvals', workflow: '/transport-new-requisition-workflow' }, room: { book: '/estate-room-booking', approve: '/estate-room-booking-approvals', workflow: '/estate-room-booking-workflow' } };

function build(kind) {
  const router = express.Router(), desk = kind === 'vehicle' ? [TRANSPORT] : [], P = PAGES[kind], what = kind === 'vehicle' ? 'vehicle' : 'room';
  const isApprover = async a => !!(await Level.exists({ colid: a.colid, kind, active: 'Yes', approveremail: key(a.email) }) || await Request.exists({ colid: a.colid, kind, status: 'Pending', 'steps.approvers.email': key(a.email) }));
  const area = req => (/^\/workflow/.test(req.path) ? 'workflow' : /^\/(approvals|decide|drivers)/.test(req.path) ? 'approve' : 'book');
  router.use(guard(req => (/^\/staff/.test(req.path) ? [P.workflow, ...desk] : area(req) === 'book' ? [P.book, FACULTY, ...desk] : [P[area(req)], ...desk]), (a, req) => (area(req) === 'approve' ? isApprover(a) : false)));
  const levelsOf = colid => Level.find({ colid, kind }).sort({ applies: 1, level: 1, approvername: 1 }).lean();
  // Who may decide now: the approvers saved with the request, and those of the same level in the workflow today.
  const turn = (r, levels, email) => { const s = r.steps[r.step], e = key(email); if (r.status !== 'Pending' || !s) return false; return s.approvers.some(p => key(p.email) === e) || B.stepsFor(levels, r.resourcetype).some(x => x.level === s.level && x.approvers.some(p => key(p.email) === e)); };
  const view = r => ({ ...r, _id: String(r._id), when: B.span(r), past: r.endat <= B.nowIndia(), started: r.startat <= B.nowIndia() });

  /* ---------- booking ---------- */
  router.get('/home', run(async (req, a) => {
    const [resources, mine, levels] = await Promise.all([C.resources(a.colid, kind), Request.find({ colid: a.colid, kind, requesteremail: key(a.email) }).sort({ startat: -1 }).limit(500).lean(), levelsOf(a.colid)]);
    return { resources, mine: mine.map(view), ready: (kind === 'room' ? B.ROOMS : ['Vehicle']).filter(t => B.stepsFor(levels, t).length), now: B.nowIndia(), phone: text(a.phone) };
  }));
  // The bookings of one vehicle or room for the calendar.
  router.get('/calendar', run(async (req, a) => { const r = await C.resourceOf(a.colid, kind, req.query.resourceid), from = text(req.query.from), to = text(req.query.to); if (!r) throw fail(`This ${what} was not found`, 404); if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || B.addDays(from, 62) < to) throw fail('Choose a valid month'); return { rows: (await C.busy(a.colid, kind, [r], { startat: `${from}T00:00`, endat: `${B.addDays(to, 1)}T00:00` })).sort((x, y) => x.startat.localeCompare(y.startat)).map(e => ({ ...e, when: B.span(e) })) }; }));
  // Every vehicle or room that is not free in a period, with the reason.
  router.post('/free', run(async (req, a) => { const p = B.period(req.body || {}); invalid(p.errors); const list = await C.resources(a.colid, kind), by = new Map(list.map(r => [r.id, r])), out = {}; for (const e of await C.busy(a.colid, kind, list, p)) out[e.resourceid] = out[e.resourceid] || C.conflictText(by.get(e.resourceid), e); return { busy: out }; }));
  const conflict = async (a, r, p, except) => { const list = await C.busy(a.colid, kind, [r], p, except); return list.length ? C.conflictText(r, list.sort((x, y) => x.startat.localeCompare(y.startat))[0]) : ''; };
  async function create(a, input, levels) {
    const r = text(input.resourceid) ? await C.resourceOf(a.colid, kind, input.resourceid) : null, { value, errors } = B.clean(kind, input, r); invalid(errors);
    const steps = B.stepsFor(levels, r.type); if (!steps.length) throw fail(`No approver is set for ${r.type === 'Vehicle' ? 'vehicle requisitions' : `${r.type.toLowerCase()} bookings`} yet. Ask the ${kind === 'vehicle' ? 'transport' : 'estate'} office to add one in the approval workflow.`, 409);
    const doc = await C.locked(`${a.colid}|${r.id}`, async () => {
      const clash = await conflict(a, r, value); if (clash) throw fail(clash, 409, { conflict: clash });
      const n = (await Counter.findOneAndUpdate({ _id: `${a.colid}|${kind}` }, { $inc: { n: 1 } }, { upsert: true, new: true })).n;
      return Request.create({ ...value, colid: a.colid, kind, requestno: `${kind === 'vehicle' ? 'VR' : 'RB'}-${String(n).padStart(5, '0')}`, resourcetype: r.type, resourceid: r.id, resourcename: r.name, resourcenote: r.note, capacity: r.capacity, requestername: text(a.name) || a.email, requesteremail: a.email, department: text(a.department), steps });
    });
    mail.send(doc, steps[0].approvers.map(p => p.email), 'waiting for your approval', `${doc.requestername} has sent a request for your approval.`); return doc;
  }
  router.post('/save', run(async (req, a) => { const d = await create(a, req.body || {}, await levelsOf(a.colid)); return { message: `${d.requestno} sent for approval. ${d.resourcename} is held for you.` }; }));
  router.post('/cancel', run(async (req, a) => {
    const q = { _id: oid(req.body.id), colid: a.colid, kind, requesteremail: key(a.email) }, r = await Request.findOne(q).lean(); if (!r) throw fail('This request was not found', 404); if (!B.HELD.includes(r.status)) throw fail(`This request is already ${r.status.toLowerCase()}`, 409); if (r.endat <= B.nowIndia()) throw fail('This booking is over', 409); if (r.allocationid) throw fail('This vehicle is given to an event. Release it in Transport dashboard > Event vehicles.', 409);
    const u = await Request.findOneAndUpdate({ ...q, status: r.status }, { $set: { status: 'Cancelled', closedby: text(a.name) || a.email, closedat: new Date(), closeremarks: text(req.body.remarks).slice(0, 500) } }, { new: true }).lean(); if (!u) throw fail('This request has just changed. Refresh the page.', 409);
    mail.send(u, u.steps.filter((s, i) => i <= u.step).flatMap(s => (s.byemail ? [s.byemail] : s.approvers.map(p => p.email))), 'cancelled', `${u.requestername} has cancelled this request.`); return { message: `${u.requestno} cancelled` };
  }));
  // Excel: the vehicle or room is given by its name, number or code.
  async function checkRows(a, raw) {
    if (rowsOf(raw).length > 300) throw fail('Upload at most 300 bookings at a time');
    const [list, levels] = await Promise.all([C.resources(a.colid, kind), levelsOf(a.colid)]), taken = [], out = [];
    for (const [i, x] of rowsOf(raw).entries()) {
      const name = text(x.resource), hits = list.filter(r => [r.name, r.code, ...(kind === 'vehicle' ? [r.note.split(' · ')[0]] : [])].some(n => n && key(n) === key(name)) && (!text(x.building) || key(r.building) === key(x.building)) && (!text(x.resourcetype) || key(r.type) === key(x.resourcetype))), r = hits.length === 1 ? hits[0] : null, { value, errors } = B.clean(kind, x, r);
      if (/^sample/i.test(value.reason)) errors.reason = 'This is a sample row. Enter the real data'; if (!r) errors.resourceid = !name ? errors.resourceid : hits.length ? `${name} is found ${hits.length} times. Enter the building` : `${name} was not found`;
      if (!Object.keys(errors).length) { if (!B.stepsFor(levels, r.type).length) errors.resourceid = 'No approver is set in the approval workflow'; else { const own = taken.find(t => t.id === r.id && B.overlaps(t, value)), clash = own ? `Same time as row ${own.row}` : await conflict(a, r, value); if (clash) errors.conflict = clash; else taken.push({ id: r.id, row: Number(x.rowNumber) || i + 2, ...value }); } }
      out.push({ rowNumber: Number(x.rowNumber) || i + 2, resource: r?.name || name, when: value.startat ? B.span(value) : '', reason: value.reason, participants: text(x.participants), error: [...new Set(Object.values(errors))].join('. '), input: { ...x, resourceid: r?.id } });
    }
    return { out, levels };
  }
  router.post('/upload/check', run(async (req, a) => ({ rows: (await checkRows(a, req.body.rows)).out.map(({ input, ...r }) => r) })));
  router.post('/upload', run(async (req, a) => { const { out, levels } = await checkRows(a, req.body.rows), results = []; for (const { input, error, ...r } of out) { let e = error; if (!e) try { await create(a, input, levels); } catch (x) { e = x.status ? x.message : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, name: r.resource, item: r.when, status: e ? 'Failed' : 'Saved', error: e }); } return { results }; }));

  /* ---------- approvals ---------- */
  router.get('/approvals', run(async (req, a) => {
    const seesAll = await canOpen(a, [P.approve, ...desk]), levels = await levelsOf(a.colid), rows = await Request.find({ colid: a.colid, kind }).sort({ startat: -1 }).limit(3000).lean(), me = key(a.email);
    const mine = r => turn(r, levels, a.email) || r.steps.some(s => key(s.byemail) === me || s.approvers.some(p => key(p.email) === me));
    return { rows: rows.filter(r => seesAll || mine(r)).map(r => ({ ...view(r), turn: turn(r, levels, a.email), decided: r.steps.some(s => key(s.byemail) === me) })), resources: kind === 'vehicle' ? await C.resources(a.colid, kind) : [] };
  }));
  const driverOf = async (a, id, r) => {
    const d = await Drivers.findOne({ _id: oid(id), colid: a.colid, status: { $not: /^inactive$/i } }).lean(); if (!d) throw fail('This driver was not found', 404, { driverid: 'This driver was not found' });
    if (d.licenseexpiry && new Date(d.licenseexpiry).toISOString().slice(0, 10) < r.endat.slice(0, 10)) { const m = `The licence of ${d.name} ends before this trip`; throw fail(m, 409, { driverid: m }); }
    const other = await Request.findOne({ colid: a.colid, kind, driverid: String(d._id), _id: { $ne: r._id }, status: { $in: B.HELD }, startat: { $lt: r.endat }, endat: { $gt: r.startat } }).lean(); if (other) { const m = `${d.name} already drives on ${B.span(other)} (${other.requestno})`; throw fail(m, 409, { driverid: m }); } return d;
  };
  if (kind === 'vehicle') router.get('/drivers', run(async (req, a) => ({ rows: (await Drivers.find({ colid: a.colid, status: { $not: /^inactive$/i } }).select('name phone').sort({ name: 1 }).lean()).map(d => ({ id: String(d._id), name: text(d.name), phone: text(d.phone) })) })));
  router.post('/decide', run(async (req, a) => {
    const b = req.body || {}, r = await Request.findOne({ _id: oid(b.id), colid: a.colid, kind }).lean(), levels = await levelsOf(a.colid), remarks = text(b.remarks).slice(0, 500), yes = b.decision === 'Approve'; if (!r) throw fail('This request was not found', 404); if (!yes && b.decision !== 'Reject') throw fail('Choose Approve or Reject');
    if (r.status !== 'Pending') throw fail(`This request is already ${r.status.toLowerCase()}`, 409); if (!turn(r, levels, a.email)) throw fail(`This request is waiting for ${r.steps[r.step].approvers.map(p => p.name || p.email).join(' or ')}`, 403); if (!yes && remarks.length < 3) invalid({ remarks: 'Enter the reason for rejecting' }); if (yes && r.endat <= B.nowIndia()) throw fail('This time has already passed. Reject the request instead', 409);
    const set = {}, last = r.step === r.steps.length - 1;
    const save = async resource => {
      if (yes) { const clash = await conflict(a, resource, r, r._id); if (clash) throw fail(`${clash}. ${kind === 'vehicle' ? 'Choose another vehicle or reject' : 'Reject the request'}`, 409, { conflict: clash }); if (kind === 'vehicle' && resource.capacity > 0 && r.participants > resource.capacity) { const m = `${resource.name} has only ${resource.capacity} seats`; throw fail(m, 409, { resourceid: m }); } if (resource.id !== r.resourceid) Object.assign(set, { resourceid: resource.id, resourcename: resource.name, resourcenote: resource.note, capacity: resource.capacity }); }
      const s = `steps.${r.step}`; Object.assign(set, { [`${s}.status`]: yes ? 'Approved' : 'Rejected', [`${s}.byname`]: text(a.name) || a.email, [`${s}.byemail`]: key(a.email), [`${s}.at`]: new Date(), [`${s}.remarks`]: remarks, ...(yes ? (last ? { status: 'Approved' } : { step: r.step + 1 }) : { status: 'Rejected' }), ...(yes && !last ? {} : { closedby: text(a.name) || a.email, closedat: new Date(), closeremarks: remarks }) });
      const u = await Request.findOneAndUpdate({ _id: r._id, colid: a.colid, status: 'Pending', step: r.step }, { $set: set }, { new: true }).lean(); if (!u) throw fail('Someone else has just decided this request. Refresh the page.', 409); return u;
    };
    let u; if (!yes) u = await save(null); else {
      const resource = await C.resourceOf(a.colid, kind, kind === 'vehicle' && text(b.resourceid) ? b.resourceid : r.resourceid); if (!resource) throw fail(`This ${what} is no longer active. ${kind === 'vehicle' ? 'Choose another vehicle' : 'Reject the request'}`, 409);
      const withDriver = async () => { if (kind === 'vehicle' && text(b.driverid)) { const d = await driverOf(a, b.driverid, r); Object.assign(set, { driverid: String(d._id), drivername: text(d.name), driverphone: text(d.phone) }); } return save(resource); };
      u = await C.locked(`${a.colid}|${resource.id}`, () => (text(b.driverid) && kind === 'vehicle' ? C.locked(`${a.colid}|driver|${oid(b.driverid)}`, withDriver) : withDriver()));
    }
    if (u.status === 'Pending') mail.send(u, u.steps[u.step].approvers.map(p => p.email), 'waiting for your approval', `Level ${r.steps[r.step].level} is approved. This request now needs your approval.`); else mail.send(u, [u.requesteremail], u.status.toLowerCase(), u.status === 'Approved' ? 'Your request is approved.' : `Your request is rejected. Reason: ${remarks}`);
    return { message: u.status === 'Pending' ? `${u.requestno} approved. It now goes to level ${u.steps[u.step].level}` : `${u.requestno} ${u.status.toLowerCase()}` };
  }));

  /* ---------- approval workflow ---------- */
  router.get('/staff', run(async (req, a) => ({ rows: await staff(a, req.query.search) })));
  router.get('/workflow', run(async (req, a) => { const [rows, waiting] = await Promise.all([levelsOf(a.colid), Request.countDocuments({ colid: a.colid, kind, status: 'Pending' })]); return { rows: rows.map(r => ({ ...r, _id: String(r._id) })), waiting, applies: kind === 'room' ? ['All', ...B.ROOMS] : ['All'], ready: rows.some(r => r.active !== 'No') }; }));
  router.post('/workflow/save', run(async (req, a) => {
    const b = req.body || {}, rows = await levelsOf(a.colid), old = b.id ? rows.find(r => String(r._id) === oid(b.id)) : null; if (b.id && !old) throw fail('This approver was not found. Refresh the page.', 404);
    const { value, errors } = B.cleanLevel(kind, b, rows.filter(r => r !== old), await staffBy(a.colid, b.approveremail)); invalid(errors);
    if (old) await Level.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...value, user: a.email } }); else await Level.create({ ...value, colid: a.colid, kind, user: a.email }); return { message: `${value.approvername} is an approver at level ${value.level}` };
  }));
  router.post('/workflow/delete', run(async (req, a) => { const r = await Level.deleteMany({ _id: { $in: idsOf(req.body.ids) }, colid: a.colid, kind }); if (!r.deletedCount) throw fail('Nothing was found to delete. Refresh the page.', 404); return { message: `${plural(r.deletedCount, 'approver')} removed` }; }));
  async function checkLevels(a, raw) { const seen = await levelsOf(a.colid), out = []; for (const [i, r] of rowsOf(raw).entries()) { const { value, errors } = B.cleanLevel(kind, r, seen, await staffBy(a.colid, r.approveremail)); if (/^sample/i.test(text(r.approveremail))) errors.approveremail = 'This is a sample row. Enter the real data'; const error = [...new Set(Object.values(errors))].join('. '); if (!error) seen.push(value); out.push({ ...value, level: text(r.level), applies: value.applies || text(r.applies), approveremail: value.approveremail || text(r.approveremail), rowNumber: Number(r.rowNumber) || i + 2, error }); } return out; }
  router.post('/workflow/upload/check', run(async (req, a) => ({ rows: await checkLevels(a, req.body.rows) })));
  router.post('/workflow/upload', run(async (req, a) => { const results = []; for (const { rowNumber, error, ...v } of await checkLevels(a, req.body.rows)) { let e = error; if (!e) try { await Level.create({ ...v, level: Number(v.level), colid: a.colid, kind, user: a.email }); } catch (x) { e = 'Could not be saved. Try again.'; } results.push({ rowNumber, name: v.approvername || v.approveremail, item: `Level ${v.level}`, status: e ? 'Failed' : 'Saved', error: e }); } return { results }; }));
  return router;
}
module.exports = { vehicle: build('vehicle'), room: build('room'), PAGES };
