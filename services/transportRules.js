// Transport dashboard: the checks of every form and the small calculations. No database here. The screen repeats the
// checks while typing (ep3-main/src/pages/transportModel.js).
const { text, key } = require('./staffGuard');
const TYPES = ['Bus', 'Mini bus', 'Traveller', 'Van', 'LMV', 'Car'], CLIMATE = ['AC', 'Non AC'], LAYOUTS = ['2+2', '2+1', '3+2', '1+1'], FUELS = ['Diesel', 'Petrol', 'CNG', 'Electric', 'Hybrid'];
const RUNNING = ['Fuel', 'Driver salary', 'Helper salary', 'Toll and parking', 'Insurance', 'Road tax', 'Permit and fitness', 'Hire charges', 'Other'], WORK = ['General service', 'Engine oil change', 'Tyres', 'Brakes', 'Battery', 'Air conditioner', 'Body work', 'Wheel alignment', 'Other repair'];
const PAPERS = [['insurance', 'Insurance', 'insurancevalidtilldate'], ['tax', 'Road tax', 'taxpaidtilldate'], ['fitness', 'Fitness certificate', 'fitnesstill'], ['permit', 'Permit', 'permittill'], ['puc', 'Pollution certificate', 'puctill']];
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), pad = n => String(n).padStart(2, '0');
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10), daysTo = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
// 2027-01-05, 05/01/2027, an Excel day number or a saved Date. '' when it cannot be read.
function day(v) {
  if (v instanceof Date) return Number.isNaN(+v) ? '' : new Date(+v + 330 * 60000).toISOString().slice(0, 10); const s = text(v); let m, d = '';
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/.exec(s))) d = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) d = `${m[3]}-${pad(m[2])}-${pad(m[1])}`; else if (/^\d{5}(\.\d+)?$/.test(s)) d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 864e5).toISOString().slice(0, 10);
  return d && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d ? d : '';
}
function clock(v) { const s = text(v); let m = /^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(s); if (m) { let h = Number(m[1]); if (m[3]) { if (h < 1 || h > 12) return ''; h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0); } return h < 24 && Number(m[2]) < 60 ? `${pad(h)}:${m[2]}` : ''; } if (/^0?\.\d+$/.test(s)) { const n = Math.round(Number(s) * 1440); return n < 1440 ? `${pad(Math.floor(n / 60))}:${pad(n % 60)}` : ''; } return ''; }
const plate = v => text(v).toUpperCase().replace(/[^A-Z0-9]/g, ''), money = v => { const s = text(v).replace(/,/g, ''); return s === '' ? 0 : Number(s); }, r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;
const badMoney = (n, max = 1e8) => !Number.isFinite(n) || n < 0 || n > max || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6, whole = (v, max) => { const n = money(v); return Number.isInteger(n) && n >= 0 && n <= max; };
const pick = (list, v) => list.find(x => key(x) === key(v)) || '', PHONE = /^\+?[\d\s()-]{6,20}$/;

/* ---------- vehicles ---------- */
function cleanVehicle(b, others = [], types = TYPES) {
  const e = {}, v = { vehiclename: text(b.vehiclename).slice(0, 80), registrationnumber: text(b.registrationnumber).toUpperCase().slice(0, 20), type: pick([...types, ...TYPES], b.type) || text(b.type).slice(0, 40), vehicletype: pick(CLIMATE, text(b.vehicletype).replace(/[-\s]+/g, ' ')), seatingcapacity: money(b.seatingcapacity), costperseat: money(b.costperseat), seatlayout: pick(LAYOUTS, text(b.seatlayout).replace(/\s/g, '')) || (text(b.seatlayout) ? '' : '2+2'), fueltype: pick(FUELS, b.fueltype), makemodel: text(b.makemodel).slice(0, 80), drivername: text(b.drivername).slice(0, 80), driverphone: text(b.driverphone).slice(0, 20), odometer: money(b.odometer), status: pick(['Active', 'Inactive'], b.status || 'Active') };
  if (!v.vehiclename) e.vehiclename = 'Enter the vehicle name'; const p = plate(v.registrationnumber);
  if (p.length < 4) e.registrationnumber = 'Enter the registration number'; else if (others.some(o => plate(o.registrationnumber) === p)) e.registrationnumber = 'This registration number is already added';
  if (!e.vehiclename && others.some(o => key(o.vehiclename) === key(v.vehiclename))) e.vehiclename = 'Another vehicle has this name';
  if (!v.type) e.type = 'Choose the type'; if (!v.vehicletype) e.vehicletype = 'Choose AC or Non AC'; if (!v.seatlayout) e.seatlayout = `Use ${LAYOUTS.join(', ')}`; if (!v.status) e.status = 'Use Active or Inactive';
  if (!Number.isInteger(v.seatingcapacity) || v.seatingcapacity < 1 || v.seatingcapacity > 100) e.seatingcapacity = 'Enter 1 to 100 seats'; if (text(b.costperseat) === '') e.costperseat = 'Enter the cost per seat (0 if free)'; else if (badMoney(v.costperseat, 1e6)) e.costperseat = 'Enter a valid amount';
  if (v.driverphone && !PHONE.test(v.driverphone)) e.driverphone = 'Enter a valid phone number'; if (!whole(b.odometer, 5e6)) e.odometer = 'Enter whole kilometres'; if (text(b.fueltype) && !v.fueltype) e.fueltype = `Use ${FUELS.join(', ')}`;
  for (const [, label, f] of PAPERS) { v[f] = day(b[f]); if (text(b[f] instanceof Date ? 'x' : b[f]) && !v[f]) e[f] = `Enter a valid date for ${label.toLowerCase()}`; } return { value: v, errors: e };
}
// The fee of one seat: from the vehicle; an older trip amount is used only while the vehicle has none.
const seatFee = (vehicle, trip) => r2(vehicle?.costperseat > 0 ? vehicle.costperseat : trip?.amountperseat || 0);

/* ---------- routes and trips ---------- */
function cleanRoute(b, others = []) {
  const e = {}, stops = [], seen = new Set(), routename = text(b.routename).slice(0, 100); if (!routename) e.routename = 'Enter the route name'; else if (others.some(o => key(o.routename) === key(routename))) e.routename = 'Another route has this name';
  for (const s of Array.isArray(b.stops) ? b.stops : []) { const n = text(s?.waypoint ?? s).slice(0, 100); if (!n) continue; if (seen.has(key(n))) e.stops = `${n} is added twice`; seen.add(key(n)); stops.push(n); }
  if (stops.length < 2) e.stops = 'Add at least two stops'; else if (stops.length > 60) e.stops = 'Use at most 60 stops'; return { value: { routename, description: text(b.description).slice(0, 300), stops, status: pick(['Active', 'Inactive'], b.status || 'Active') || 'Active' }, errors: e };
}
const span = t => { const l = (t.timings || []).map(x => clock(x.time)).filter(Boolean).sort(); return l.length ? { from: l[0], to: l[l.length - 1] } : null; };
const meets = (a, b) => { const x = span(a), y = span(b); return !!x && !!y && x.from <= y.to && y.from <= x.to; };
// route: the saved route with stops; others: the other active trips.
function cleanTrip(b, route, vehicle, others = []) {
  const e = {}; if (!route) e.routeid = 'Choose the route'; if (!vehicle) e.vehicleid = 'Choose the vehicle'; const given = Array.isArray(b.timings) ? b.timings : [], timings = (route?.waypoints || []).map((w, i) => ({ waypointid: String(w._id || ''), waypoint: text(w.waypoint), order: i + 1, time: clock(given.find(t => key(t?.waypoint) === key(w.waypoint))?.time) }));
  if (route) { const none = timings.find(t => !t.time); if (none) e.timings = `Enter the time at ${none.waypoint}`; else for (let i = 1; i < timings.length; i++) if (timings[i].time <= timings[i - 1].time) { e.timings = `The time at ${timings[i].waypoint} must be after ${timings[i - 1].waypoint}`; break; } }
  const v = { timings, status: pick(['Active', 'Inactive'], b.status || 'Active') || 'Active' };
  if (vehicle && !e.timings && v.status === 'Active') { const c = others.find(o => o.vehicleid === String(vehicle._id) && meets(o, v)); if (c) e.vehicleid = `${text(vehicle.vehiclename) || vehicle.registrationnumber} already runs ${c.routename} from ${span(c).from} to ${span(c).to}`; }
  return { value: v, errors: e };
}
// Trips that take someone from one stop to another, in the order the vehicle runs. Same words, any capital letters.
function legOf(trip, pickup, drop) { const l = trip.timings || [], i = l.findIndex(t => key(t.waypoint) === key(pickup)), j = l.findIndex(t => key(t.waypoint) === key(drop)); return i < 0 || j < 0 || i === j ? null : { reverse: i > j, board: clock(l[i].time), arrive: clock(l[j].time), stops: Math.abs(j - i) }; }

/* ---------- maintenance and costs ---------- */
function cleanPlan(b, vehicle, others = []) {
  const e = {}, v = { work: text(b.work).slice(0, 80), duedate: day(b.duedate), everydays: money(b.everydays), duekm: money(b.duekm), everykm: money(b.everykm), remindbefore: text(b.remindbefore) === '' ? 7 : money(b.remindbefore), servicecentre: text(b.servicecentre).slice(0, 100), estimate: money(b.estimate), notes: text(b.notes).slice(0, 300), status: pick(['Active', 'Stopped'], b.status || 'Active') || 'Active' };
  if (!vehicle) e.vehicleid = 'Choose the vehicle'; if (!v.work) e.work = 'Enter the maintenance work'; if (text(b.duedate) && !v.duedate) e.duedate = 'Enter a valid date'; else if (!v.duedate && !(v.duekm > 0)) e.duedate = 'Enter a due date or due kilometres';
  if (!whole(b.everydays, 3650)) e.everydays = 'Enter 0 to 3,650 days'; if (!whole(b.duekm, 5e6)) e.duekm = 'Enter whole kilometres'; if (!whole(b.everykm, 1e6)) e.everykm = 'Enter whole kilometres'; if (!whole(v.remindbefore, 180)) e.remindbefore = 'Enter 0 to 180 days'; if (badMoney(v.estimate)) e.estimate = 'Enter a valid amount';
  if (vehicle && v.work && v.status === 'Active' && others.some(o => o.status === 'Active' && o.vehicleid === String(vehicle._id) && key(o.work) === key(v.work))) e.work = 'This vehicle already has a plan for this work'; return { value: v, errors: e };
}
function cleanCost(b, vehicle, others = [], now = today()) {
  const kind = pick(['Maintenance', 'Running'], b.kind || 'Maintenance'), e = {}, v = { kind, date: day(b.date), item: text(b.item).slice(0, 80), servicecentre: text(b.servicecentre).slice(0, 100), servicephone: text(b.servicephone).slice(0, 20), serviceaddress: text(b.serviceaddress).slice(0, 250), invoiceno: text(b.invoiceno).slice(0, 40), odometer: money(b.odometer), parts: money(b.parts), labour: money(b.labour), other: money(b.other), tax: money(b.tax), amount: money(b.amount), remarks: text(b.remarks).slice(0, 300) };
  if (!kind) e.kind = 'Use Maintenance or Running'; if (!vehicle) e.vehicleid = 'Choose the vehicle'; if (!v.date) e.date = 'Enter a valid date'; else if (v.date > now) e.date = 'The date cannot be in the future'; if (!v.item) e.item = kind === 'Running' ? 'Choose the cost' : 'Enter the work done'; if (!whole(b.odometer, 5e6)) e.odometer = 'Enter whole kilometres';
  if (kind === 'Maintenance') { if (!v.servicecentre) e.servicecentre = 'Enter the service centre'; if (v.servicephone && !PHONE.test(v.servicephone)) e.servicephone = 'Enter a valid phone number'; for (const f of ['parts', 'labour', 'other', 'tax']) if (badMoney(v[f])) e[f] = 'Enter a valid amount'; const sum = r2(v.parts + v.labour + v.other + v.tax); if (sum > 0) v.amount = sum; } else Object.assign(v, { servicecentre: '', servicephone: '', serviceaddress: '', parts: 0, labour: 0, other: 0, tax: 0 });
  if (badMoney(v.amount) || !(v.amount > 0)) e.amount = 'Enter the amount';
  if (vehicle && !Object.keys(e).length) { if (v.invoiceno && others.some(o => key(o.invoiceno) === key(v.invoiceno) && key(o.servicecentre) === key(v.servicecentre))) e.invoiceno = 'This invoice is already entered'; else if (others.some(o => o.vehicleid === String(vehicle._id) && o.date === v.date && key(o.item) === key(v.item) && o.amount === v.amount && key(o.invoiceno) === key(v.invoiceno))) e.item = 'The same cost is already entered for this vehicle and date'; }
  return { value: v, errors: e };
}
// When a plan is next due after the work is done.
function nextPlan(plan, date, km) { const set = { lastdone: date, duedate: plan.everydays > 0 ? addDays(date, plan.everydays) : '', duekm: plan.everykm > 0 && km > 0 ? km + plan.everykm : 0, remindedat: null }; if (plan.everykm > 0 && !(km > 0)) set.duekm = plan.duekm + plan.everykm; if (!set.duedate && !set.duekm) set.status = 'Done'; return set; }
function dueOf(plan, vehicle, now = today()) {
  const days = plan.duedate ? daysTo(now, plan.duedate) : null, km = plan.duekm > 0 && vehicle?.odometer > 0 ? plan.duekm - vehicle.odometer : null, before = plan.remindbefore ?? 7; const late = (days !== null && days < 0) || (km !== null && km < 0), soon = (days !== null && days <= before) || (km !== null && km <= 500);
  return { days, km, state: plan.status !== 'Active' ? plan.status : late ? 'Overdue' : soon ? 'Due soon' : 'Planned' };
}
const paperState = (v, now = today(), before = 30) => PAPERS.map(([id, label, f]) => { const date = day(v[f]), days = date ? daysTo(now, date) : null; return { id, label, date, days, state: !date ? 'Not entered' : days < 0 ? 'Expired' : days <= before ? 'Expiring' : 'Valid' }; });
module.exports = { PHONE, TYPES, CLIMATE, LAYOUTS, FUELS, RUNNING, WORK, PAPERS, today, addDays, daysTo, day, clock, plate, money, r2, pick, cleanVehicle, seatFee, cleanRoute, span, meets, cleanTrip, legOf, cleanPlan, cleanCost, nextPlan, dueOf, paperState };
