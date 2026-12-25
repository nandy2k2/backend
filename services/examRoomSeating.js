// Exam conduct dashboard > Seating allotment: room layouts and the rules for placing students. Pure functions, no database.
const { text, key, natural, plural } = require('./staffGuard'), { toDate } = require('./examConductRules'), { parseSlot, together } = require('./examConductSeating');
const SIDE = 40, MOST = 1000, BAD = 'Use at most 60 characters';

/* ---------- room layout: one line of letters for each row, front row first. S seat, X seat not in use, G empty floor ---------- */
const letter = n => (n < 26 ? String.fromCharCode(65 + n) : letter(Math.floor(n / 26) - 1) + letter(n % 26));
// Seats are named A1, A2, B1 ... A seat not in use keeps its name, so the others do not change.
function seatsOf(layout) { const out = []; layout.cells.forEach((line, r) => { let n = 0; [...line].forEach((t, c) => { if (t === 'G') return; n++; if (t === 'S') out.push({ seat: `${letter(r)}${n}`, r, c, n }); }); }); return out; }
function layoutFor(count) {
  const n = Math.max(1, Math.min(MOST, Math.floor(Number(count) || 0))), wide = Math.max(n <= 24 ? 4 : n <= 60 ? 6 : 8, 2 * Math.ceil(n / 76)), cells = []; let left = n;
  while (left > 0) { let line = '', used = 0; for (let i = 0; i < wide; i++) { if (i && i % (wide > 20 ? 4 : 2) === 0) line += 'G'; line += used < left ? 'S' : 'G'; if (used < left) used++; } left -= used; cells.push(line); }
  return { rows: cells.length, columns: cells[0].length, cells, door: 'right' };
}
function cleanLayout(l) {
  const errors = {}, cells = Array.isArray(l?.cells) ? l.cells.map(x => text(x).toUpperCase()) : [], columns = cells[0]?.length || 0;
  if (!cells.length || cells.length > SIDE) errors.layout = `Use 1 to ${SIDE} rows`; else if (!columns || columns > SIDE) errors.layout = `Use 1 to ${SIDE} places in a row`; else if (cells.some(x => x.length !== columns || !/^[SXG]+$/.test(x))) errors.layout = 'Draw the room again';
  const value = { rows: cells.length, columns, cells, door: l?.door === 'left' ? 'left' : 'right' }; if (!errors.layout) { const n = seatsOf(value).length; if (!n) errors.layout = 'The room needs at least one seat'; else if (n > MOST) errors.layout = `A room can have at most ${MOST} seats`; } return { value, errors };
}
// Rooms made in the Exam rooms page have only a number of seats. They get a simple layout until someone draws one.
function layoutOf(room) { const l = cleanLayout(room.layout), n = Number(room.noofseats) || 0; return !Object.keys(l.errors).length && seatsOf(l.value).length === n ? { ...l.value, drawn: true } : { ...layoutFor(n), drawn: false }; }
const roomKey = r => [r.campus, r.building, r.examroom ?? r.room].map(key).join('|');
// "101, 102, 201 to 210" makes many rooms with one layout.
function roomNames(v) {
  const out = []; for (const part of text(v).split(',').map(text).filter(Boolean)) { const m = /^(.*?)(\d+)\s+to\s+(?:\1)?(\d+)$/i.exec(part); if (!m) { out.push(part); continue; } const a = Number(m[2]), b = Number(m[3]); if (b < a || b - a > 99) return { error: `Check "${part}": use for example 101 to 110` }; for (let i = a; i <= b; i++) out.push(`${m[1]}${String(i).padStart(m[2].length, '0')}`); }
  const seen = new Set(), twice = out.find(x => seen.has(key(x)) || !seen.add(key(x))); return !out.length ? { error: 'Enter the room number' } : out.length > 100 ? { error: 'Add at most 100 rooms at a time' } : out.some(x => x.length > 60) ? { error: BAD } : twice ? { error: `${twice} is entered twice` } : { list: out };
}
function cleanBuilding(b) {
  const e = {}, v = { campus: text(b.campus), building: text(b.building), floors: [] }; for (const [f, l] of [['campus', 'campus'], ['building', 'building']]) if (!v[f]) e[f] = `Enter the ${l}`; else if (v[f].length > 60) e[f] = BAD;
  for (const f of Array.isArray(b.floors) ? b.floors.map(text).filter(Boolean) : []) if (v.floors.some(x => key(x) === key(f))) e.floors = `${f} is entered twice`; else v.floors.push(f); if (!v.floors.length) e.floors = 'Add at least one floor'; else if (v.floors.length > 60) e.floors = 'Add at most 60 floors'; else if (v.floors.some(f => f.length > 40)) e.floors = 'Use at most 40 characters for a floor'; return { value: v, errors: e };
}
// One row of the Excel file.
function cleanRoomRow(x) {
  const e = {}, v = { campus: text(x.campus), building: text(x.building), floor: text(x.floor), room: text(x.room), blockno: text(x.blockno) }, n = f => { const t = text(x[f]); return /^\d+$/.test(t) ? Number(t) : 0; }, rows = n('rows'), width = n('seatsinrow');
  for (const [f, l] of [['campus', 'Campus'], ['building', 'Building'], ['floor', 'Floor'], ['room', 'Room']]) if (!v[f]) e[f] = `${l} is required`; else if (v[f].length > 60) e[f] = BAD; if (rows < 1 || rows > SIDE) e.rows = `Rows must be 1 to ${SIDE}`; if (width < 1 || width > SIDE) e.seatsinrow = `Seats In Row must be 1 to ${SIDE}`; if (v.blockno.length > 60) e.blockno = BAD;
  const after = text(x.aisleafter).split(/[,;/ ]+/).filter(Boolean).map(Number); if (after.some(a => !Number.isInteger(a) || a < 1 || a >= width) || new Set(after).size !== after.length) e.aisleafter = 'Aisle After must be seat numbers inside the row, such as 2, 4'; if (text(x.door) && !/^(left|right)$/i.test(text(x.door))) e.door = 'Door must be Left or Right';
  if (!Object.keys(e).length) { let line = ''; for (let i = 1; i <= width; i++) line += after.includes(i) ? 'SG' : 'S'; const l = cleanLayout({ cells: Array(rows).fill(line), door: key(x.door) }); if (l.errors.layout) e.rows = l.errors.layout; v.layout = l.value; } return { value: v, errors: e };
}

/* ---------- sittings ---------- */
// Students write together when date and time are the same. Different times that overlap share the rooms.
const sittingOf = (examdate, examslot) => { const date = toDate(examdate), slot = text(examslot), p = parseSlot(slot); return { key: date && slot ? `${date}|${p ? `${p.start}-${p.end}` : key(slot)}` : '', date, slot, start: p?.start || '', end: p?.end || '' }; };
const overlaps = (a, b) => a.key === b.key || together(a, b);
// The seat of an exam roll entry. The older seat allocation wrote "Seat 5" in the seat number: the fifth seat of the room.
const OLD = /^seat\s*(\d+)$/i, seatIn = (e, seats) => { const own = text(e.roomseat).toUpperCase(); if (own) return seats.some(s => s.seat === own) ? own : ''; const m = OLD.exec(text(e.seatno)); return (m && seats[Number(m[1]) - 1]?.seat) || ''; };

/* ---------- placing students ---------- */
const ORDER = { regno: s => [s.regno], name: s => [s.student, s.regno], section: s => [s.section, s.regno], seatno: s => [s.seatno, s.regno] };
function cleanRule(b) { return { order: ORDER[b.order] ? b.order : 'regno', mix: b.mix === 'together' ? 'together' : 'mixed', every: Number(b.every) === 2 ? 2 : 1, share: b.share === 'even' ? 'even' : 'fill' }; }
const sorted = (list, order) => [...list].sort((a, b) => { const x = ORDER[order](a), y = ORDER[order](b); for (let i = 0; i < x.length; i++) { const n = natural(x[i], y[i]); if (n) return n; } return 0; });
const poolsOf = (students, order, by = s => key(s.coursecode)) => { const m = new Map(); for (const s of sorted(students, order)) { const k = by(s); if (!m.has(k)) m.set(k, { key: k, course: key(s.coursecode), list: [] }); m.get(k).list.push(s); } return [...m.values()].sort((a, b) => natural(a.key, b.key)); };
// taken: Map of room id to Map of seat to course. plan: what AI wants in each room, [{ room, group, count }].
function place(students, rooms, taken, rule, plan) {
  const out = [], pools = poolsOf(students, rule.order, plan ? groupOf : undefined); let near = 0, left = students.length;
  const hall = rooms.map(r => { const all = seatsOf(r.layout), used = taken.get(r.id) || new Map(), at = new Map(all.filter(s => used.has(s.seat)).map(s => [`${s.r},${s.c}`, used.get(s.seat)])), free = all.filter(s => !used.has(s.seat) && (rule.every === 1 || (s.r + s.n) % 2 === 1)); return { r, at, free: rule.mix === 'together' ? free.sort((a, b) => a.c - b.c || a.r - b.r) : free }; }), seats = hall.reduce((n, h) => n + h.free.length, 0);
  let spare = Math.max(0, seats - students.length), rest = seats;
  const fill = (h, use, quota, ownSpare) => {
    for (const s of h.free) {
      if (!quota || !use.some(p => p.list.length)) break; const beside = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([r, c]) => h.at.get(`${s.r + r},${s.c + c}`)).filter(x => x !== undefined), full = use.filter(p => p.list.length), big = (a, b) => b.list.length - a.list.length || natural(a.key, b.key); let p;
      if (rule.mix === 'together') p = full[0]; else { p = full.filter(x => !beside.includes(x.course)).sort(big)[0]; if (!p) { if (ownSpare.n > 0) { ownSpare.n--; continue; } p = [...full].sort((a, b) => beside.filter(x => x === a.course).length - beside.filter(x => x === b.course).length || big(a, b))[0]; near++; } }
      const st = p.list.shift(); h.at.set(`${s.r},${s.c}`, p.course); h.used = (h.used || new Set()).add(s.seat); out.push({ id: st.id, room: h.r.id, seat: s.seat }); quota--; left--;
    }
  };
  if (plan) { for (const h of hall) { const use = plan.filter(p => p.room === h.r.id).map(p => { const from = pools.find(x => x.key === p.group); return { key: p.group, course: from.course, list: from.list.splice(0, p.count) }; }), n = use.reduce((x, p) => x + p.list.length, 0); if (n) fill(h, use, n, { n: h.free.length - n }); h.free = h.free.filter(s => !h.used?.has(s.seat)); for (const p of use) if (p.list.length) pools.find(x => x.key === p.key).list.unshift(...p.list); } spare = 0; }
  if (rule.share === 'even' && !plan) { let todo = Math.min(left, seats); for (const h of hall) { const quota = rest ? Math.min(h.free.length, Math.ceil((todo * h.free.length) / rest)) : 0; rest -= h.free.length; todo -= quota; fill(h, pools, quota, { n: h.free.length - quota }); } }
  else { const o = { n: spare }; for (const h of hall) fill(h, pools, Infinity, o); }
  return { set: out, near, left };
}

/* ---------- AI: decides how many students of each course go to each room; names are never sent ---------- */
const groupOf = s => [key(s.coursecode), key(s.programcode), s.semkey || key(s.semester)].join('|');
function seatingPrompt(students, rooms, rule, note) {
  const groups = [...poolsOf(students, 'regno', groupOf)].map(p => ({ key: p.key, count: p.list.length, s: p.list[0] }));
  return { groups, system: 'You plan seating for an examination hall. Decide how many students of each course sit in each room. Never put more students in a room than its free seats, and place every student exactly once. Where possible put two or more courses in a room, so that neighbours have different question papers. Follow the wishes of the examination office when they are about seating. Reply with one JSON array and nothing else: [{"room":1,"course":1,"count":20,"note":"short reason"}]. Use the numbers given in the lists.',
    message: `Rooms:\n${rooms.map((r, i) => `${i + 1}. ${r.building}, ${r.floor || 'no floor'}, room ${r.room}: ${r.free} free seats`).join('\n')}\n\nCourses:\n${groups.map((g, i) => `${i + 1}. ${g.s.course} (${g.s.coursecode}), ${g.s.programcode} semester ${g.s.semester}: ${g.count} students`).join('\n')}\n\n${rule.every === 2 ? 'Every second seat stays empty. The free seats above already allow for that.\n' : ''}Wishes: ${text(note).slice(0, 2000) || 'none'}` };
}
// Keeps only what fits. Anyone the AI left out is placed by the system afterwards.
function readSeating(raw, groups, rooms) {
  const room = rooms.map(r => r.free), have = groups.map(g => g.count), m = new Map(), notes = [];
  for (const x of raw) { const r = Number(x.room) - 1, g = Number(x.course) - 1, want = Math.floor(Number(x.count)); if (!rooms[r] || !groups[g] || !(want > 0)) continue; const n = Math.min(want, room[r], have[g]); if (!n) continue; room[r] -= n; have[g] -= n; const k = `${r}|${g}`; m.set(k, { room: rooms[r].id, group: groups[g].key, count: (m.get(k)?.count || 0) + n }); if (text(x.note)) notes.push(`${rooms[r].room}: ${text(x.note).slice(0, 160)}`); }
  return { plan: [...m.values()], left: have.reduce((a, b) => a + b, 0), notes: [...new Set(notes)].slice(0, 12) };
}

/* ---------- checks before saving ---------- */
// people: every entry of the chosen courses with the place it will have; others: seats of other students at that time.
function checkSeats(people, changed, rooms, others) {
  const errors = {}, by = new Map(rooms.map(r => [r.id, { ...r, seats: new Set(seatsOf(r.layout).map(s => s.seat)) }])), held = [];
  for (const p of people) {
    if (!p.room) continue; const r = by.get(p.room), mine = changed.has(p.id); if (mine && (!r || !r.ready)) { errors[p.id] = 'This room is not ready for exams'; continue; } if (mine && !r.seats.has(p.seat)) { errors[p.id] = `Room ${r.room} has no seat ${p.seat || '(empty)'}`; continue; }
    const hit = others.find(o => o.room === p.room && o.seat === p.seat && overlaps(o.sitting, p.sitting)) || held.find(o => o.room === p.room && o.seat === p.seat && overlaps(o.sitting, p.sitting));
    if (hit) { const who = mine ? p : changed.has(hit.id) ? hit : null; if (who) errors[who.id] = `Seat ${p.seat} in ${r?.room || 'this room'} is already given${hit.regno ? ` to ${who === p ? hit.regno : p.regno}` : ''}`; } held.push(p);
  }
  return errors;
}
module.exports = { seatsOf, layoutFor, layoutOf, cleanLayout, roomKey, roomNames, cleanBuilding, cleanRoomRow, sittingOf, overlaps, seatIn, OLD, cleanRule, place, groupOf, seatingPrompt, readSeating, checkSeats, plural };
