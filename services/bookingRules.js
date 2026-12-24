// Checks of vehicle requisitions and room bookings. Times are India time as text (YYYY-MM-DDTHH:mm).
const { text, key } = require('./staffGuard'), { isDate, dateOf } = require('./universityRecordRules'), F = require('./facultyDashboardRules');
const DAYS = 31, ROOMS = ['Classroom', 'Meeting room'], TRIPS = ['Round trip', 'One way'], HELD = ['Pending', 'Approved'];
const nowIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const overlaps = (a, b) => a.startat < b.endat && b.startat < a.endat;
// Excel gives 9:30, 09:30, 9:30 AM or a part of a day.
function timeOf(v) { const s = text(v); if (/^0?\.\d+$/.test(s) || s === '0') return F.clockOf(Math.round(Number(s) * 1440) % 1440); const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(s); if (!m) return s; let h = Number(m[1]); if (/pm/i.test(m[3] || '') && h < 12) h += 12; if (/am/i.test(m[3] || '') && h === 12) h = 0; return `${String(h).padStart(2, '0')}:${m[2]}`; }
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v), yes = v => v === true || /^(yes|true|whole day)$/i.test(text(v));
// from and to of a request; a whole day booking ends when the last day ends.
function period(b, now = nowIndia()) {
  const errors = {}, wholeday = yes(b.wholeday), fromdate = dateOf(b.fromdate), todate = dateOf(b.todate) || fromdate, fromtime = wholeday ? '00:00' : timeOf(b.fromtime), totime = wholeday ? '00:00' : timeOf(b.totime);
  if (!isDate(fromdate)) errors.fromdate = 'Choose the from date'; if (!isDate(todate)) errors.todate = 'Choose the to date';
  if (!wholeday) { if (!isTime(fromtime)) errors.fromtime = 'Choose the from time'; if (!isTime(totime)) errors.totime = 'Choose the to time'; }
  if (Object.keys(errors).length) return { errors, wholeday, startat: '', endat: '' };
  const startat = `${fromdate}T${fromtime}`, endat = `${wholeday ? addDays(todate, 1) : todate}T${totime}`;
  if (todate < fromdate) errors.todate = 'The to date is before the from date'; else if (endat <= startat) errors.totime = 'The to time must be after the from time';
  else if (wholeday ? fromdate < now.slice(0, 10) : startat < now) errors[wholeday || fromdate < now.slice(0, 10) ? 'fromdate' : 'fromtime'] = 'This time has already passed';
  else if (addDays(fromdate, DAYS) <= todate) errors.todate = `Book at most ${DAYS} days at a time`; else if (addDays(now.slice(0, 10), 366) < fromdate) errors.fromdate = 'Book at most one year ahead';
  return { errors, wholeday, startat, endat };
}
function clean(kind, b = {}, resource = null, now) {
  const p = period(b, now), errors = { ...p.errors }, value = { wholeday: p.wholeday, startat: p.startat, endat: p.endat, reason: text(b.reason), participants: Number(text(b.participants)), specialrequests: text(b.specialrequests), remarks: text(b.remarks), phone: text(b.phone) };
  if (!resource) errors.resourceid = kind === 'vehicle' ? 'Choose the vehicle' : 'Choose the room';
  if (value.reason.length < 3) errors.reason = 'Enter the reason'; else if (value.reason.length > 300) errors.reason = 'Use at most 300 letters';
  for (const f of ['specialrequests', 'remarks']) if (value[f].length > 500) errors[f] = 'Use at most 500 letters';
  if (value.phone && !/^\+?[\d\s()-]{6,20}$/.test(value.phone)) errors.phone = 'Enter a valid phone number';
  if (!Number.isInteger(value.participants) || value.participants < 1 || value.participants > 100000) errors.participants = 'Enter the number of people'; else if (resource?.capacity > 0 && value.participants > resource.capacity) errors.participants = `${resource.name} has only ${resource.capacity} seats`;
  if (kind === 'vehicle') { Object.assign(value, { pickup: text(b.pickup), destination: text(b.destination), triptype: TRIPS.find(t => key(t) === key(b.triptype)) || (text(b.triptype) ? '' : TRIPS[0]) }); for (const [f, l] of [['pickup', 'Enter where the trip starts'], ['destination', 'Enter the destination']]) if (!value[f]) errors[f] = l; else if (value[f].length > 200) errors[f] = 'Use at most 200 letters'; if (!value.triptype) errors.triptype = 'Choose Round trip or One way'; }
  return { value, errors };
}
const say = v => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}${v.slice(11) === '00:00' ? '' : ` ${v.slice(11)}`}`;
const span = r => (r.wholeday ? (addDays(r.endat.slice(0, 10), -1) === r.startat.slice(0, 10) ? `${say(r.startat)}, whole day` : `${say(r.startat)} to ${say(`${addDays(r.endat.slice(0, 10), -1)}T00:00`)}, whole days`) : r.startat.slice(0, 10) === r.endat.slice(0, 10) ? `${say(`${r.startat.slice(0, 10)}T00:00`)}, ${r.startat.slice(11)} to ${r.endat.slice(11)}` : `${say(r.startat)} to ${say(r.endat)}`);
function cleanLevel(kind, b = {}, others = [], person = null) {
  const list = kind === 'room' ? ['All', ...ROOMS] : ['All'], value = { applies: list.find(x => key(x) === key(b.applies || 'All')) || '', level: Number(text(b.level)), approvername: text(person?.name), approveremail: text(person?.email).toLowerCase(), active: /^no$/i.test(text(b.active)) ? 'No' : 'Yes' }, errors = {};
  if (!value.applies) errors.applies = `Choose ${list.join(', ')}`; if (!Number.isInteger(value.level) || value.level < 1 || value.level > 10) errors.level = 'Enter a level from 1 to 10'; if (!person) errors.approveremail = text(b.approveremail) ? 'This is not a staff user of this institution' : 'Choose the approver';
  else { const twin = others.find(o => o.applies === value.applies && key(o.approveremail) === value.approveremail); if (twin) errors.approveremail = `${value.approvername} is already an approver at level ${twin.level}`; }
  return { value, errors };
}
// The levels of one request: those of its room type when there are any, otherwise the ones for all.
function stepsFor(levels, type) { const live = levels.filter(l => l.active !== 'No'), own = live.filter(l => l.applies === type), use = own.length ? own : live.filter(l => l.applies === 'All'), by = new Map(); for (const l of use) by.set(l.level, [...(by.get(l.level) || []), { name: l.approvername, email: l.approveremail }]); return [...by].sort((a, b) => a[0] - b[0]).map(([level, approvers]) => ({ level, approvers, status: 'Pending' })); }
module.exports = { DAYS, ROOMS, TRIPS, HELD, nowIndia, addDays, overlaps, period, clean, span, say, cleanLevel, stepsFor };
