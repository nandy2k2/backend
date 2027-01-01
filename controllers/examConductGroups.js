// Exam conduct dashboard > Allot seats > Block no, exam section and batch. Added to the router of examConductDashboard.js.
// The three values are kept in the exam roll itself (blockno, examsection, batch), so the supervisor sheets, barcodes and roll reports use them.
const Roll = require('../Models/conductexamrollds'), Institution = require('../Models/insdetails'), { text, key, natural, fail, plural, rowsOf, run } = require('../services/staffGuard'), R = require('../services/examConductRules'), S = require('../services/examRoomSeating');
const FIELDS = { blockno: 'Block no', examsection: 'Exam section', batch: 'Batch' }, NAMES = Object.keys(FIELDS), LENGTH = 60, LIMIT = 8000, HAS = { $nin: ['', null] };
const SELECT = 'regno student section program programcode semester regulation exam examcode course coursecode seatno roomseat campus building examroom blockno examsection batch examdate examslot attended answerbooklink admitcardeligible';
// '' clears the value; undefined leaves it as it is.
const wrong = v => (typeof v !== 'string' && typeof v !== 'number' ? 'This value is not valid' : text(v).length > LENGTH ? `Use at most ${LENGTH} characters` : /[\u0000-\u001f<>]/.test(text(v)) ? 'Do not use < or >' : '');

module.exports = (router, { picked, entriesOf, write, roomsOf }) => {
  async function people(a, b) {
    const g = await picked(a, b), rows = g.list.filter(r => r.roll.count); if (!rows.length) throw fail('No student is on the exam roll of these courses yet. Post the students first.');
    const found = await entriesOf(a, g.s, rows, SELECT), able = found.filter(e => e.admitcardeligible !== 'No'); if (!able.length) throw fail('No student of these courses is eligible for an admit card. Check the Admit card eligible column.');
    if (able.length > LIMIT) throw fail(`These courses have ${able.length.toLocaleString('en-IN')} students. Choose at most ${LIMIT.toLocaleString('en-IN')} at a time, for example one program or one exam day.`);
    const row = new Map(rows.map(r => [R.rollKey({ ...r, examcode: r.exam.examcode }), r])), rooms = await roomsOf(a), by = new Map(rooms.map((r, i) => { const list = S.seatsOf(r.layout); return [S.roomKey(r), { r, i, list, at: new Map(list.map((x, n) => [x.seat, n])) }]; }));
    const list = able.map(e => {
      const t = row.get(R.rollKey(e)).timetable, s = S.sittingOf(e.examdate || t.date, e.examslot || t.slot), hit = text(e.examroom) ? by.get(S.roomKey(e)) : null, seat = hit ? S.seatIn(e, hit.list) : '';
      return { id: e.id, e, sitting: s, regno: text(e.regno), student: text(e.student), section: text(e.section), program: text(e.program), programcode: text(e.programcode), semester: text(e.semester), course: text(e.course), coursecode: text(e.coursecode), examcode: text(e.examcode), seatno: S.OLD.test(text(e.seatno)) ? '' : text(e.seatno), room: seat ? hit.r.room : '', building: seat ? hit.r.building : '', seat, place: seat ? hit.i * 10000 + hit.at.get(seat) : -1, blockno: text(e.blockno), examsection: text(e.examsection), batch: text(e.batch), marked: e.attended === 'Yes' || !!text(e.answerbooklink) };
    });
    return { ...g, list, left: found.length - able.length, sittings: [...new Map(list.filter(p => p.sitting.key).map(p => [p.sitting.key, p.sitting])).values()].sort((x, y) => x.key.localeCompare(y.key)) };
  }
  // Block numbers that students outside the chosen courses already have at the same time.
  async function taken(a, d) {
    const dates = new Set(d.sittings.map(s => s.date)); if (!dates.size) return []; const raw = (await Roll.distinct('examdate', { colid: a.colid, blockno: HAS })).filter(x => dates.has(R.toDate(x))); if (!raw.length) return [];
    const mine = new Set(d.list.map(p => p.id)), m = new Map(); for (const e of await Roll.find({ colid: a.colid, examdate: { $in: raw }, blockno: HAS, admitcardeligible: { $ne: 'No' } }).select('blockno examdate examslot').lean()) { if (mine.has(String(e._id))) continue; const at = S.sittingOf(e.examdate, e.examslot); for (const s of d.sittings) if (S.overlaps(s, at)) { const k = `${s.key}|${key(e.blockno)}`, o = m.get(k) || { sitting: s.key, blockno: text(e.blockno), n: 0 }; o.n++; m.set(k, o); } }
    return [...m.values()].sort((x, y) => natural(x.blockno, y.blockno));
  }
  router.post('/seating/groups/open', run(async (req, a) => { const d = await people(a, req.body || {}), i = await Institution.findOne({ colid: a.colid }).select('institutionname logolink address').lean(); return { institution: { institutionname: text(i?.institutionname), logolink: text(i?.logolink), address: text(i?.address) }, left: d.left, sittings: d.sittings, taken: await taken(a, d), students: d.list.map(({ e, sitting, ...p }) => ({ ...p, sitting: sitting.key })) }; }));
  const ops = (a, l) => l.map(x => ({ updateOne: { filter: { _id: x.p.e._id, colid: a.colid }, update: { $set: { ...x.set, user: a.email } } } }));
  const said = l => NAMES.map(f => [f, l.filter(x => f in x.set).length]).filter(x => x[1]).map(([f, n]) => `${FIELDS[f]} saved for ${plural(n, 'entry', 'entries')}`).join(', ');
  router.post('/seating/groups/save', run(async (req, a) => {
    const b = req.body || {}, rows = Array.isArray(b.rows) ? b.rows : []; if (!rows.length || rows.length > LIMIT) throw fail('Nothing has changed');
    const d = await people(a, b), by = new Map(d.list.map(p => [p.id, p])), errors = {}, work = [], seen = new Set();
    for (const x of rows) {
      const id = text(x?.id), p = by.get(id); if (!p || seen.has(id)) { errors[id || 'row'] = p ? 'This student is repeated' : 'This student is no longer in the list. Open the screen again.'; continue; } seen.add(id); const set = {};
      for (const f of NAMES) { if (x[f] === undefined) continue; const bad = wrong(x[f]); if (bad) { errors[id] = `${FIELDS[f]}: ${bad}`; break; } if (x.was && x.was[f] !== undefined && text(x.was[f]) !== p[f]) { errors[id] = `${FIELDS[f]} was changed by someone else. Open the screen again.`; break; } if (text(x[f]) !== p[f]) set[f] = text(x[f]); }
      if (Object.keys(set).length) work.push({ p, set });
    }
    const n = Object.keys(errors).length; if (n) throw Object.assign(fail(Object.values(errors)[0] + (n > 1 ? ` (and ${n - 1} more)` : '')), { errors }); if (!work.length) throw fail('Nothing has changed'); await write(Roll, ops(a, work)); return { message: said(work) };
  }));
  // Excel: one row for each student and course. An empty box leaves that value as it is.
  async function check(a, b) {
    const d = await people(a, b), by = new Map(), seen = new Set(); for (const p of d.list) { const k = `${key(p.regno)}|${key(p.coursecode)}`; by.set(k, [...(by.get(k) || []), p]); }
    return rowsOf(b.rows).map((x, i) => {
      const v = Object.fromEntries(['regno', 'coursecode', 'examcode', ...NAMES].map(f => [f, text(x[f])])), out = { rowNumber: Number(x.rowNumber) || i + 2, ...v, error: '', work: null }, bad = e => ({ ...out, error: e }); if (!v.regno) return bad('Reg no is required'); if (!v.coursecode) return bad('Course code is required'); if (/^sample/i.test(v.regno)) return bad('This is a sample row. Delete it.');
      const l = (by.get(`${key(v.regno)}|${key(v.coursecode)}`) || []).filter(p => !v.examcode || key(p.examcode) === key(v.examcode)); if (!l.length) return bad('Not on the exam roll of the chosen courses, or not eligible'); if (l.length > 1) return bad('This student has the course in more than one exam. Enter the exam code.'); const p = l[0]; out.student = p.student; const given = NAMES.filter(f => v[f]); if (!given.length) return bad('Enter a block no, exam section or batch'); if (seen.has(p.id)) return bad('This student and course are repeated in the file'); seen.add(p.id);
       for (const f of given) { const e = wrong(v[f]); if (e) return bad(`${FIELDS[f]}: ${e}`); } const set = Object.fromEntries(given.filter(f => v[f] !== p[f]).map(f => [f, v[f]])); if (!Object.keys(set).length) out.warning = 'Already saved like this'; else { const old = Object.keys(set).filter(f => p[f]); if (old.length) out.warning = old.map(f => `${FIELDS[f]} ${p[f]} is replaced`).join(', '); } return { ...out, work: { p, set } };
    });
  }
  router.post('/seating/groups/upload-check', run(async (req, a) => ({ rows: (await check(a, req.body || {})).map(({ work, ...r }) => r) })));
  router.post('/seating/groups/upload', run(async (req, a) => { const l = await check(a, req.body || {}), work = l.filter(r => !r.error && Object.keys(r.work.set).length).map(r => r.work); if (work.length) await write(Roll, ops(a, work)); return { results: l.map(r => ({ rowNumber: r.rowNumber, regno: r.regno, student: r.student, coursecode: r.coursecode, status: r.error ? 'Failed' : Object.keys(r.work.set).length ? 'Saved' : 'No change', error: r.error })) }; }));
};
