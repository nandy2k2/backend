// Seats of Transport dashboard: requests, approval, direct allocation, changing and releasing. Approval gives the seat and
// adds the transport fee (due today) in one transaction: students in the student ledger, employees in the payroll employee ledger.
const { TransportVehicle: Vehicle, TransportSchedule: Trip, TransportApplication: Application, TransportAssignment: Seat, TransportRoute: Route } = require('../Models/transportnewds'), { Demand } = require('../Models/transportdashboardds');
const Ledger = require('../Models/ledgerstud'), { Ledger: Payroll } = require('../Models/payrolldashboardds'), Qr = require('../Models/counterqrpaymentds'), User = require('../Models/user');
const { text, key, exact, natural, fail, oid, plural } = require('./staffGuard'), { locked } = require('./bookingCalendar'), { tx } = require('./creditLedger'), R = require('./transportRules');
const LIVE = { status: { $not: /^(inactive|cancelled|deleted)$/i } }, sid = v => String(v), nameOf = v => text(v?.vehiclename) || text(v?.registrationnumber) || 'Vehicle';
const who = r => ({ id: sid(r._id), seatno: r.seatno || null, name: text(r.studentname), regno: r.passengertype === 'Employee' ? '' : text(r.regno), email: text(r.studentemail), type: r.passengertype === 'Employee' ? 'Employee' : 'Student', program: text(r.program), semester: text(r.semester), department: text(r.department), phone: text(r.phone), pickup: text(r.pickup), drop: text(r.drop), personid: text(r.personid) });

// Every active trip with its vehicle, fee and seats. Waiting requests hold their seat too.
async function trips(colid, { ids, session } = {}) {
  const q = f => (session ? f.session(session) : f).lean(), list = await q(Trip.find({ colid, ...(ids ? { _id: { $in: ids } } : LIVE) })), tid = list.map(t => sid(t._id));
  const [vehicles, seats, waiting] = [await q(Vehicle.find({ colid, _id: { $in: [...new Set(list.map(t => t.vehicleid).filter(v => /^[a-f\d]{24}$/i.test(v)))] } })), await q(Seat.find({ colid, scheduleid: { $in: tid }, status: 'Active' })), await q(Application.find({ colid, scheduleid: { $in: tid }, approvalstatus: 'Pending' }))], vby = new Map(vehicles.map(v => [sid(v._id), v]));
  const group = rows => { const m = new Map(); for (const r of rows) m.set(r.scheduleid, [...(m.get(r.scheduleid) || []), r]); return m; }, sby = group(seats), wby = group(waiting);
  return list.map(t => { const v = vby.get(t.vehicleid), id = sid(t._id), on = !!v && !/^inactive$/i.test(v.status || ''), taken = (sby.get(id) || []).map(who), hold = (wby.get(id) || []).map(who), capacity = Number(v?.seatingcapacity) || 0;
    return { id, active: on && !/^(inactive|cancelled|deleted)$/i.test(t.status || ''), routeid: text(t.routeid), routename: text(t.routename), vehicleid: text(t.vehicleid), vehicle: v ? nameOf(v) : text(t.vehicle), registrationnumber: text(v?.registrationnumber || t.registrationnumber), type: text(v?.type), climate: text(v?.vehicletype), layout: v?.seatlayout || '2+2', drivername: text(v?.drivername), driverphone: text(v?.driverphone), capacity, fee: R.seatFee(v, t), timings: (t.timings || []).map(x => ({ waypoint: text(x.waypoint), time: R.clock(x.time) })), span: R.span(t), seated: taken, waiting: hold, free: Math.max(0, capacity - taken.length - hold.length) }; }).sort((a, b) => natural(a.routename, b.routename) || (a.span?.from || '').localeCompare(b.span?.from || ''));
}
const tripOf = async (colid, id, session) => { const [t] = await trips(colid, { ids: [oid(id)], session }); if (!t) throw fail('This trip was not found. Refresh the page.', 404); return t; };
async function personOf(colid, id) {
  const u = await User.findOne({ _id: oid(id), colid }).select('name email phone regno role department academicyear admissionyear regulation program programcode semester').lean(); if (!u) throw fail('This person was not found', 404, { personid: 'This person was not found' });
  const student = /^student$/i.test(u.role); if (student && !text(u.regno)) throw fail(`${u.name} has no registration number, so a fee cannot be added`, 409); if (student && !text(u.academicyear)) throw fail(`${u.name} has no academic year, so a fee cannot be added`, 409); if (!text(u.email) && !student) throw fail(`${u.name} has no email, so a fee cannot be added`, 409); return { ...u, student };
}
const mine = p => ({ $or: [{ personid: sid(p._id) }, ...(p.student ? [{ regno: exact(p.regno), passengertype: { $ne: 'Employee' } }] : [{ regno: exact(p.email), passengertype: 'Employee' }])] });
const personDoc = p => ({ studentname: text(p.name), studentemail: text(p.email), regno: p.student ? text(p.regno) : key(p.email), passengertype: p.student ? 'Student' : 'Employee', personid: sid(p._id), department: text(p.department), phone: text(p.phone), ...(p.student ? Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester'].map(f => [f, text(p[f])])) : {}) });
const tripDoc = t => ({ scheduleid: t.id, routeid: t.routeid, routename: t.routename, vehicleid: t.vehicleid, registrationnumber: t.registrationnumber, amountperseat: t.fee });

// The seat must exist and be free; own: the request that already holds one place.
function checkSeat(t, seatno, own) {
  const n = Number(text(seatno)); if (!t.active) throw fail('This trip or its vehicle is not running now', 409); if (!Number.isInteger(n) || n < 1 || n > t.capacity) throw fail('Choose a seat on the seat map', 400, { seatno: 'Choose a seat on the seat map' });
  const by = [...t.seated, ...t.waiting.filter(w => w.id !== own)].find(s => s.seatno === n); if (by) throw fail(`Seat ${n} is already ${t.seated.includes(by) ? 'taken' : 'requested'}. Choose another seat.`, 409, { seatno: `Seat ${n} is not free` });
  if (t.seated.length + t.waiting.filter(w => w.id !== own).length >= t.capacity) throw fail('No seat is free in this vehicle', 409); return n;
}
function checkStops(t, b) { const pickup = t.timings.find(x => key(x.waypoint) === key(b.pickup))?.waypoint, drop = t.timings.find(x => key(x.waypoint) === key(b.drop))?.waypoint, errors = {}; if (!pickup) errors.pickup = 'Choose the pick up point'; if (!drop) errors.drop = 'Choose the drop point'; else if (pickup === drop) errors.drop = 'Choose a different drop point'; if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors); if (R.legOf(t, pickup, drop).reverse) throw fail(`This vehicle reaches ${drop} before ${pickup}. Choose another trip.`, 409, { drop: 'The vehicle runs the other way' }); return { pickup, drop }; }
async function noOther(colid, p, except) {
  const s = await Seat.findOne({ colid, status: 'Active', ...mine(p) }).lean(); if (s) throw fail(`${p.name} already has ${s.seatno ? `seat ${s.seatno}` : 'a seat'} on ${s.routename}. Release it first.`, 409);
  const a = await Application.findOne({ colid, approvalstatus: 'Pending', ...mine(p), ...(except ? { _id: { $ne: except } } : {}) }).lean(); if (a) throw fail(`${p.name} already has a request waiting for ${a.routename}`, 409);
}
const lockTrip = (colid, id, fn) => locked(`${colid}|transport-trip|${id}`, fn), lockPerson = (colid, id, fn) => locked(`${colid}|transport-person|${id}`, fn);
const taken = e => { if (e.code === 11000) throw fail('This seat has just been taken. Choose another seat.', 409, { seatno: 'This seat has just been taken' }); throw e; };

async function request(colid, personid, b) {
  const p = await personOf(colid, personid); oid(b.scheduleid);
  return lockPerson(colid, sid(p._id), () => lockTrip(colid, b.scheduleid, async () => { const t = await tripOf(colid, b.scheduleid), stops = checkStops(t, b); await noOther(colid, p); const seatno = checkSeat(t, b.seatno);
    const a = await Application.create({ colid, user: text(p.email), name: text(p.name), ...personDoc(p), ...tripDoc(t), ...stops, seatno, source: 'Seat request', approvalstatus: 'Pending' }).catch(taken); return { id: sid(a._id), message: `Seat ${seatno} on ${t.routename} is requested. It is held for you until the transport office decides.` }; }));
}
async function addFee(colid, actor, p, t, seatno, session) {
  if (!(t.fee > 0)) return ''; const now = new Date(), date = R.today(), note = `${t.vehicle} ${t.registrationnumber}, seat ${seatno}`;
  if (p.student) { const [l] = await Ledger.create([{ colid, name: text(p.name), user: text(p.email) || text(p.regno), student: text(p.name), regno: text(p.regno), feegroup: 'Transport', feeitem: `Transport Fee - ${t.routename}`, feecategory: 'Transport', feetype: 'Transport', amount: t.fee, paid: 0, concession: 0, balance: t.fee, Latefinedue: 0, Latefinepaid: 0, ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester'].map(f => [f, text(p[f])])), classdate: now, duedate: now, status: 'Due', comments: note, approvalhistory: [{ action: 'Transport seat approved', user: actor.email, date: now, remarks: note }] }], { session }); return sid(l._id); }
  const [l] = await Payroll.create([{ colid, empid: key(p.email), employee: text(p.name) || p.email, department: text(p.department), date, duedate: date, item: `Transport Fee - ${t.routename}`, group: 'Recoveries', type: 'Deduction', amount: -t.fee, balance: -t.fee, source: 'Manual', remarks: note, user: actor.email }], { session }); return sid(l._id);
}
async function give(colid, actor, p, t, seatno, stops, app) {
  let seat; await tx(async session => {
    const now = new Date(); if (app) { const u = await Application.updateOne({ _id: app._id, colid, approvalstatus: 'Pending' }, { $set: { approvalstatus: 'Approved', approvedby: actor.email, approveddate: now, comments: text(app.comments), seatno, amountperseat: t.fee, ...stops } }, { session }); if (!u.modifiedCount) throw fail('Someone else has just decided this request. Refresh the page.', 409); }
    const ledgerid = await addFee(colid, actor, p, t, seatno, session); if (app) await Application.updateOne({ _id: app._id }, { $set: { ledgerid } }, { session });
    [seat] = await Seat.create([{ colid, user: actor.email, name: text(actor.name), ...personDoc(p), ...tripDoc(t), ...stops, seatno, ledgerid, applicationid: app ? sid(app._id) : '', assignedby: actor.email, assigneddate: now, source: app ? 'Seat request' : 'Direct', status: 'Active' }], { session });
    await Demand.updateMany({ colid, personid: sid(p._id), status: 'Open' }, { $set: { status: 'Closed', closedwhy: 'Seat given' } }, { session });
  }).catch(taken); return seat;
}
const feeText = (t, p) => (t.fee > 0 ? `₹${t.fee.toLocaleString('en-IN')} is added to the ${p.student ? 'student' : 'employee'} ledger, due today.` : 'No fee is added, because the vehicle has no cost per seat.');
async function findPerson(colid, a) { const u = a.personid && /^[a-f\d]{24}$/i.test(a.personid) ? { _id: a.personid } : await User.findOne({ colid, regno: exact(a.regno), role: /^student$/i }).select('_id').lean(); if (!u) throw fail(`${a.studentname || a.regno} was not found in the user list`, 404); return personOf(colid, sid(u._id)); }
async function decide(colid, actor, b) {
  const a = await Application.findOne({ _id: oid(b.id), colid }).lean(), remarks = text(b.remarks).slice(0, 300), done = () => fail(`This request is already ${String(a.approvalstatus).toLowerCase()}`, 409); if (!a) throw fail('This request was not found', 404); if (a.approvalstatus !== 'Pending') throw done();
  if (b.decision === 'Reject') { if (remarks.length < 3) throw fail('Enter the reason for rejecting', 400, { remarks: 'Enter the reason for rejecting' }); const u = await Application.updateOne({ _id: a._id, colid, approvalstatus: 'Pending' }, { $set: { approvalstatus: 'Rejected', comments: remarks, approvedby: actor.email, approveddate: new Date() } }); if (!u.modifiedCount) throw fail('Someone else has just decided this request. Refresh the page.', 409); return { message: `Request of ${a.studentname} rejected. The seat is free again.` }; }
  if (b.decision !== 'Approve') throw fail('Choose Approve or Reject'); const p = await findPerson(colid, a), scheduleid = text(b.scheduleid) || a.scheduleid;
  return lockPerson(colid, sid(p._id), () => lockTrip(colid, oid(scheduleid), async () => { const t = await tripOf(colid, scheduleid), first = t.timings[0]?.waypoint, last = t.timings[t.timings.length - 1]?.waypoint; await noOther(colid, p, a._id);
    // Requests from the older page have no stops or seat; the office chooses them here.
    const stops = checkStops(t, { pickup: b.pickup || a.pickup || first, drop: b.drop || a.drop || last }), seatno = checkSeat(t, b.seatno || a.seatno, sid(a._id)); await give(colid, actor, p, t, seatno, stops, { ...a, comments: remarks }); return { message: `Seat ${seatno} given to ${p.name}. ${feeText(t, p)}`, fee: t.fee }; }));
}
async function allocate(colid, actor, b) {
  const p = await personOf(colid, b.personid); oid(b.scheduleid);
  return lockPerson(colid, sid(p._id), () => lockTrip(colid, b.scheduleid, async () => { const t = await tripOf(colid, b.scheduleid), stops = checkStops(t, b); await noOther(colid, p); const seatno = checkSeat(t, b.seatno); await give(colid, actor, p, t, seatno, stops); return { message: `Seat ${seatno} given to ${p.name}. ${feeText(t, p)}`, fee: t.fee }; }));
}
// Another seat in the same vehicle, or the first seat number of someone seated on the older page. The fee does not change.
async function change(colid, actor, b) {
  const s = await Seat.findOne({ _id: oid(b.id), colid, status: 'Active' }).lean(); if (!s) throw fail('This seat was not found. Refresh the page.', 404);
  return lockTrip(colid, s.scheduleid, async () => { const t = await tripOf(colid, s.scheduleid), n = Number(text(b.seatno)); if (!Number.isInteger(n) || n < 1 || n > t.capacity) throw fail('Choose a seat on the seat map', 400, { seatno: 'Choose a seat on the seat map' }); const by = [...t.seated, ...t.waiting].find(x => x.seatno === n); if (by) throw fail(`Seat ${n} is not free`, 409, { seatno: `Seat ${n} is not free` }); await Seat.updateOne({ _id: s._id, status: 'Active' }, { $set: { seatno: n, user: actor.email } }).catch(taken); return { message: `${s.studentname} is now on seat ${n}` }; });
}
async function release(colid, actor, b) {
  const reason = text(b.reason).slice(0, 300); if (reason.length < 3) throw fail('Enter the reason', 400, { reason: 'Enter the reason' }); const s = await Seat.findOne({ _id: oid(b.id), colid, status: 'Active' }).lean(); if (!s) throw fail('This seat is already released. Refresh the page.', 404);
  const remove = b.removefee === true && /^[a-f\d]{24}$/i.test(s.ledgerid || ''); if (remove && s.passengertype !== 'Employee' && await Qr.exists({ colid, status: { $in: ['Waiting', 'Paid', 'Review'] }, 'items.ledgerid': s.ledgerid })) throw fail('A QR code payment for this fee is open. Cancel it first, or release the seat without removing the fee.', 409);
  await tx(async session => {
    if (remove) { const unpaid = { _id: s.ledgerid, colid, paid: { $in: [0, null] } }, d = s.passengertype === 'Employee' ? await Payroll.deleteOne({ ...unpaid, 'payments.0': { $exists: false } }, { session }) : await Ledger.deleteOne({ ...unpaid, feegroup: 'Transport', concession: { $in: [0, null] }, feetransferretired: { $ne: true } }, { session }); if (!d.deletedCount) throw fail('This fee has a payment or concession, so it cannot be removed. Release the seat without removing the fee, and use the fees refund if money must go back.', 409); }
    const u = await Seat.updateOne({ _id: s._id, status: 'Active' }, { $set: { status: 'Released', releasedat: new Date(), releasedby: actor.email, releasereason: reason, feeremoved: remove } }, { session }); if (!u.modifiedCount) throw fail('This seat is already released. Refresh the page.', 409);
  }); return { message: `Seat of ${s.studentname} released. ${remove ? 'The unpaid fee is removed from the ledger.' : s.ledgerid ? 'The fee stays in the ledger.' : ''}`.trim() };
}
async function people(colid, search, type) { const s = text(search).slice(0, 80); if (s.length < 2) return []; const m = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); return (await User.find({ colid, role: type === 'Employee' ? { $not: /^student$/i } : /^student$/i, $or: [{ name: m }, { email: m }, { regno: m }, { phone: m }] }).select('name email phone regno department program semester academicyear').sort({ name: 1 }).limit(25).lean()).map(u => ({ ...u, id: sid(u._id), _id: undefined })); }
module.exports = { LIVE, nameOf, who, trips, tripOf, personOf, mine, request, decide, allocate, change, release, people, Route, Vehicle, Trip, Application, Seat };
