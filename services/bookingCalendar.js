// Everything that keeps a vehicle or a room busy: requests that are waiting or approved, timetable classes, and meetings
// booked in the older Estate > meeting room booking.
const M = n => require(`../Models/${n}`), { Request, Lock } = M('bookingrequestds'), Vehicles = M('transportnewds').TransportVehicle, Schedules = M('transportnewds').TransportSchedule, Rooms = M('roomresourceds'), { EstateMeetingRoom, EstateMeetingRoomBooking } = M('estatemanagementds'), Timetable = M('neplmstimetableds');
const { text, key, natural, fail, oid } = require('./staffGuard'), B = require('./bookingRules'), F = require('./facultyDashboardRules');
const LIVE = { status: { $not: /^(inactive|cancelled|deleted)$/i } }, note = (...v) => v.map(text).filter(Boolean).join(' · ');
const vehicle = v => ({ id: String(v._id), type: 'Vehicle', name: text(v.vehiclename) || text(v.registrationnumber) || text(v.type) || 'Vehicle', note: note(v.registrationnumber, v.type, v.vehicletype), capacity: Number(v.seatingcapacity) || 0 });
const room = r => ({ id: String(r._id), type: 'Classroom', name: text(r.roomno), note: note(r.type, r.building, r.floor && `Floor ${r.floor}`, r.campus), campus: text(r.campus), building: text(r.building), capacity: Number(r.capacity) || 0 });
const meeting = r => ({ id: String(r._id), type: 'Meeting room', name: text(r.roomname), code: text(r.roomcode), note: note(r.roomcode, r.building, r.location), campus: '', building: text(r.building), features: (r.features || []).filter(Boolean), capacity: Number(r.capacity) || 0 });
async function resources(colid, kind) {
  if (kind === 'vehicle') { const [list, routes] = await Promise.all([Vehicles.find({ colid, ...LIVE }).lean(), Schedules.find({ colid, ...LIVE }).select('vehicleid routename').lean()]); return list.map(v => ({ ...vehicle(v), route: routes.filter(r => r.vehicleid === String(v._id)).map(r => text(r.routename)).filter(Boolean).join(', ') })).sort((a, b) => natural(a.name, b.name)); }
  const [a, b] = await Promise.all([Rooms.find({ colid }).lean(), EstateMeetingRoom.find({ colid, ...LIVE }).lean()]); return [...a.map(room), ...b.map(meeting)].sort((x, y) => natural(x.name, y.name));
}
async function resourceOf(colid, kind, id) {
  if (!text(id)) return null; const q = { colid, _id: oid(id) }; if (kind === 'vehicle') { const v = await Vehicles.findOne({ ...q, ...LIVE }).lean(); return v && vehicle(v); }
  const r = await Rooms.findOne(q).lean(); if (r) return room(r); const m = await EstateMeetingRoom.findOne({ ...q, ...LIVE }).lean(); return m && meeting(m);
}
const clock = v => { const m = /^(\d{1,2}):(\d{2})/.exec(text(v)); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
// list: the resources to look at; { startat, endat } the period; except: a request that is left out.
async function busy(colid, kind, list, { startat, endat }, except) {
  const ids = list.map(r => r.id), out = (await Request.find({ colid, kind, resourceid: { $in: ids }, status: { $in: B.HELD }, startat: { $lt: endat }, endat: { $gt: startat }, ...(except ? { _id: { $ne: except } } : {}) }).lean()).map(r => ({ resourceid: r.resourceid, startat: r.startat, endat: r.endat, wholeday: r.wholeday, title: r.reason, by: r.requestername, status: r.status, source: 'Booking', requestid: String(r._id) }));
  if (kind !== 'room') return out; const from = startat.slice(0, 10), to = endat.slice(0, 10), days = { $gte: from, $lte: to }, add = (r, day, f, t, title, by, source) => { const e = { startat: `${day}T${f}`, endat: t === '24:00' ? `${B.addDays(day, 1)}T00:00` : `${day}T${t}` }; if (B.overlaps(e, { startat, endat })) out.push({ resourceid: r.id, ...e, title, by, status: 'Approved', source }); };
  const rooms = list.filter(r => r.type === 'Classroom'), meetings = list.filter(r => r.type === 'Meeting room');
  if (rooms.length) { const one = rooms.length < 50 ? { $and: [{ $or: [{ roomid: { $in: rooms.map(r => r.id) } }, { roomno: { $in: rooms.map(r => r.name) } }] }] } : {};
    const classes = await Timetable.find({ colid, ...LIVE, $or: [{ localclassdate: days }, { classdate: days }], ...one }).select('roomid roomno building campus classdate classtime localclassdate localclasstime durationminutes course coursecode faculty').limit(20000).lean();
    const byName = new Map(); for (const r of rooms) byName.set(key(r.name), [...(byName.get(key(r.name)) || []), r]); const byId = new Map(rooms.map(r => [r.id, r]));
    for (const c of classes) { const s = F.span(c), day = F.dateOf(c).slice(0, 10); if (!s) continue; const at = byId.has(text(c.roomid)) ? [byId.get(text(c.roomid))] : (byName.get(key(c.roomno)) || []).filter(r => ['building', 'campus'].every(f => !text(c[f]) || !r[f] || key(c[f]) === key(r[f]))); for (const r of at) add(r, day, F.clockOf(s.from), s.to >= 1440 ? '24:00' : F.clockOf(s.to), `Class: ${text(c.course) || text(c.coursecode)}`, text(c.faculty), 'Timetable'); } }
  if (meetings.length) for (const m of await EstateMeetingRoomBooking.find({ colid, roomid: { $in: meetings.map(r => r.id) }, bookingdate: days, status: { $nin: ['Cancelled', 'Inactive'] } }).lean()) { const f = clock(m.fromtime), t = clock(m.totime); if (f && t) add(meetings.find(r => r.id === m.roomid), m.bookingdate, f, t, text(m.meetingtitle), text(m.bookedbyname), 'Meeting room booking'); }
  return out;
}
const conflictText = (r, c) => `${r.name} is ${c.status === 'Pending' ? 'held for a request' : 'booked'} on ${B.span(c)}${c.title ? ` (${c.title})` : ''}`;
// Only one save at a time for one vehicle or room. A lock left by a stopped server ends after 20 seconds.
async function locked(name, fn) {
  const owner = `${process.pid}-${Math.random()}`; let got = false;
  for (let i = 0; i < 60 && !got; i++) { try { await Lock.findOneAndUpdate({ _id: name, until: { $lt: new Date() } }, { $set: { owner, until: new Date(Date.now() + 20000) } }, { upsert: true }); got = true; } catch (e) { if (e.code !== 11000) throw e; await new Promise(r => setTimeout(r, 100)); } }
  if (!got) throw fail('Someone else is booking this now. Try again in a moment.', 409); try { return await fn(); } finally { await Lock.deleteOne({ _id: name, owner }).catch(() => {}); }
}
// Used by the older meeting room booking, so it also respects the bookings made here.
async function heldRoom(colid, roomid, day, fromtime, totime) { const f = clock(fromtime), t = clock(totime); if (!day || !f || !t) return null; const r = await Request.findOne({ colid, kind: 'room', resourceid: String(roomid), status: { $in: B.HELD }, startat: { $lt: `${day}T${t}` }, endat: { $gt: `${day}T${f}` } }).lean(); return r && B.span(r); }
module.exports = { resources, resourceOf, busy, conflictText, locked, heldRoom };
