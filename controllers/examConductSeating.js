// Exam conduct dashboard: exam timetable, seat numbers and short codes. Added to the router of examConductDashboard.js.
// The timetable is kept in the exam courses and copied to the exam roll; seat numbers and short codes are kept in the exam roll.
const crypto = require('crypto'), Paper = require('../Models/conductexamcourseds'), Roll = require('../Models/conductexamrollds'), Calendar = require('../Models/macadcal'), Holiday = require('../Models/hrleaveholidaylistds'), Ollama = require('../Models/ollamaconfigurationds');
const { text, key, fail, plural, invalid, run } = require('../services/staffGuard'), R = require('../services/examConductRules'), S = require('../services/examConductSeating'), ai = require('../services/examAi'), { holidayTypes } = require('../services/programAdmission');
const FIELDS = 'regno student section program programcode semester regulation exam examcode course coursecode seatno shortbarcode blockno examdate examslot attended answerbooklink admitcardeligible', DAY = 864e5, MOST = 40000;
// Students who are not eligible for an admit card get no seat number and no short code. What they already have is kept, and their number is not given to anyone else.
const eligible = e => e.admitcardeligible !== 'No', NOBODY = 'No student of these courses is eligible for an admit card. Check the Admit card eligible column.';
const keyOf = r => R.rollKey({ ...r, examcode: r.exam.examcode }), codesOf = l => [...new Set(l.map(r => r.exam.examcode))];

module.exports = (router, { picked, adopt, chunks }) => {
  const year = (a, s) => ({ colid: a.colid, academicyear: s.academicyear });
  // The exam roll of these courses, found in the same way as the figures on the screen.
  async function entriesOf(a, s, rows, select = FIELDS, most = MOST) {
    const by = new Map(rows.map(r => [keyOf(r), r])), q = { ...year(a, s), examcode: { $in: codesOf(rows) } }; if (rows.length <= 400) q.coursecode = { $in: [...new Set(rows.map(r => r.coursecode))].map(c => new RegExp(`^${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) };
    const l = (await Roll.find(q).select(select).limit(most + 1).lean()); if (l.length > most) throw fail('There are too many students at once. Choose fewer programs.'); return l.filter(x => by.has(R.rollKey(x))).map(x => ({ ...x, id: String(x._id), semkey: R.semKey(x.semester), locked: x.attended === 'Yes' || !!text(x.answerbooklink) }));
  }
  const allowed = (list, step, name) => { const l = list.filter(r => r[step].state !== 'na'); if (!l.length) throw fail(`${name} is marked as not needed for these exams`); return l; };
  const write = async (model, ops) => { let n = 0; for (const part of chunks(ops, 1000)) { const r = await model.bulkWrite(part, { ordered: false }); n += r.modifiedCount || 0; } return n; };

  /* ---------- timetable ---------- */
  async function holidays(a, from, to) {
    if (!from || !to) return []; const range = { $gte: new Date(`${from}T00:00:00Z`), $lte: new Date(new Date(`${to}T00:00:00Z`).getTime() + DAY - 1) };
    const [c, h] = await Promise.all([holidayTypes(a.colid).then(t => Calendar.find({ colid: a.colid, type: { $in: t }, activitydate: range }).lean()), Holiday.find({ colid: a.colid, holidaydate: range, status: { $not: /^inactive$/i } }).lean()]);
    return [...c.map(x => ({ date: R.iso(x.activitydate), name: text(x.ativity || x.name), programcode: text(x.programcode), regulation: text(x.regulation), semester: text(x.semester), semkey: R.semKey(x.semester) })), ...h.map(x => ({ date: R.iso(x.holidaydate), name: text(x.description || x.holidaytype), programcode: '', regulation: '', semester: '', semkey: '' }))];
  }
  const card = (r, regnos) => { const t = r.timetable, p = S.parseSlot(t.slot); return { id: r.id, course: r.course, coursecode: r.coursecode, coursetype: r.coursetype, elective: r.elective, program: r.program, programcode: r.programcode, semester: r.semester, semkey: R.semKey(r.semester), regulation: r.regulation, examcode: r.exam.examcode, exam: r.exam.name, class: `${key(r.exam.examcode)}|${R.classKey(r)}`, count: regnos?.size || r.roll.class, onroll: r.roll.count, from: r.dates.start, to: r.dates.end, date: t.date, slot: t.slot, start: p?.start || '', end: p?.end || '', regnos }; };
  async function cardsOf(a, s, rows) { const m = new Map(), done = new Set(); for (const x of rows.length ? await entriesOf(a, s, rows, 'regno examcode programcode semester coursecode attended') : []) { const k = R.rollKey(x); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(key(x.regno)); if (x.attended === 'Yes') done.add(k); } return rows.map(r => ({ ...card(r, m.get(keyOf(r))), attended: done.has(keyOf(r)) })); }
  // Courses of the year outside the list that already have one of these dates, in any session and type.
  async function othersOn(a, g, ids, dates) {
    const seen = new Set(), rows = []; for (const examtype of R.EXAMTYPES) for (const session of R.SESSIONS) for (const type of R.TYPES) for (const r of R.buildRows(g.d, { session, type, examtype })) if (r.exam.examcode && !ids.has(r.id) && !seen.has(r.id) && dates(r.timetable.date)) { seen.add(r.id); rows.push(r); }
    return cardsOf(a, g.s, rows);
  }
  const open = c => { const { regnos, class: _, semkey, ...x } = c; return x; };
  router.post('/timetable/open', run(async (req, a) => {
    const g = await picked(a, req.body || {}, { max: 600 }), list = allowed(g.list, 'timetable', 'The timetable'), [cards, ollama] = await Promise.all([cardsOf(a, g.s, list), Ollama.find({ colid: a.colid, active: /^yes$/i }).select('name modelname').lean()]), start = cards.map(c => c.from).filter(Boolean).sort(), end = cards.map(c => c.to).filter(Boolean).sort();
    return { rows: cards.map(open), from: start[0] || '', to: end.at(-1) || '', holidays: await holidays(a, start[0], end.at(-1)), ollama: ollama.map(o => ({ _id: o._id, name: o.name, model: o.modelname })) };
  }));
  // A proposal for the screen. Nothing is saved here.
  router.post('/timetable/plan', run(async (req, a) => {
    const b = req.body || {}, { value: p, errors } = S.cleanPlan(b), useAi = b.mode === 'ai', c = useAi ? ai.choice(b) : null; Object.assign(errors, c?.errors); if (text(b.note).length > 2000) errors.note = 'Use at most 2,000 characters'; invalid(errors);
    const g = await picked(a, b, { max: useAi ? 150 : 600 }).catch(e => { throw useAi && /^Select 1 to/.test(e.message) ? fail('AI can plan at most 150 courses at a time. Select fewer, or use Automatic.') : e; }), cards = await cardsOf(a, g.s, allowed(g.list, 'timetable', 'The timetable')), replace = b.replace === true, set = x => x.date && x.start, keep = cards.filter(x => x.attended || (!replace && set(x))), todo = cards.filter(x => !keep.includes(x)); if (!todo.length) throw fail('All these courses already have a date. Turn on "Plan again" to change them.');
    const near = d => d && d >= R.iso(new Date(new Date(p.from) - p.gap * DAY)) && d <= R.iso(new Date(new Date(p.to).getTime() + p.gap * DAY)), [off, others] = await Promise.all([holidays(a, p.from, p.to), othersOn(a, g, new Set(cards.map(x => x.id)), near)]); let wishes;
    if (useAi) { const q = S.timetablePrompt(todo, off, p, b.note); if (!q.dates.length) throw fail('All the days in this period are holidays'); let raw; try { raw = ai.parse(await ai.ask(a.colid, b, q.system, q.message)); } catch (e) { throw Object.assign(e, { errors: e.errors || e.extra?.errors, status: e.status || 502 }); } wishes = S.readWishes(raw, todo, p); }
    const rows = S.makeTimetable(todo, [...keep.filter(x => x.date), ...others], off, p, wishes), n = rows.filter(r => r.date).length, fixed = useAi ? rows.filter(r => r.by === 'auto').length : 0;
    return { rows, holidays: off, message: [`${plural(n, 'course')} planned`, rows.length > n && `${rows.length - n} without a free date`, keep.length && `${keep.length} kept as ${keep.length === 1 ? 'it is' : 'they are'}`, fixed && `${fixed} of them placed by the system because the AI date did not fit or was missing`].filter(Boolean).join(', ') };
  }));
  router.post('/timetable/save', run(async (req, a) => {
    const b = req.body || {}, given = new Map((Array.isArray(b.rows) ? b.rows : []).filter(x => x && typeof x === 'object').map(x => [text(x.id), x])), g = await picked(a, { ...b, ids: [...given.keys()] }, { max: 600 }), list = allowed(g.list, 'timetable', 'The timetable'), errors = {}, cards = await cardsOf(a, g.s, list);
    for (const c of cards) { const v = S.cleanEntry(given.get(c.id)); for (const [f, m] of Object.entries(v.errors)) errors[`${c.id}.${f}`] = m; c.was = `${c.date}|${key(c.slot)}`; Object.assign(c, v.clear ? { date: '', slot: '', start: '', end: '' } : v); } invalid(errors);
    const dates = new Set(cards.map(c => c.date).filter(Boolean)), sorted = [...dates].sort(), [others, off] = await Promise.all([dates.size ? othersOn(a, g, new Set(cards.map(c => c.id)), d => dates.has(d)) : [], holidays(a, sorted[0], sorted.at(-1))]), check = S.checkTimetable(cards, others, off); invalid(check.errors);
    const changed = cards.filter(c => c.was !== `${c.date}|${key(c.slot)}`), late = changed.filter(c => c.attended); if (late.length) invalid(Object.fromEntries(late.map(c => [`${c.id}.date`, 'Attendance is marked, so the date cannot change'])));
    if (!changed.length) throw fail('Nothing has changed'); const use = changed.map(c => list.find(r => r.id === c.id)), entries = await entriesOf(a, g.s, use, 'regno examcode programcode semester coursecode examroom'), seated = entries.filter(e => text(e.examroom)).length, warn = [...(seated ? [`${plural(seated, 'student already has', 'students already have')} an exam room for the old date and time. The rooms will be removed, so allot them again.`] : []), ...check.warnings].slice(0, 30); if (warn.length && b.confirm !== true) return { saved: false, warnings: warn };
    await adopt(a, { ...g, list: use }); const at = new Map(changed.map(c => [c.id, { examdate: c.date, examslot: c.slot, user: a.email }]));
    await write(Paper, use.filter(r => r.exam.paperid).map(r => ({ updateOne: { filter: { _id: r.exam.paperid, colid: a.colid }, update: { $set: at.get(r.id) } } })));
    const row = new Map(use.map(r => [keyOf(r), r])); await write(Roll, entries.map(e => ({ updateOne: { filter: { _id: e._id, colid: a.colid }, update: { $set: { ...at.get(row.get(R.rollKey(e)).id), ...(text(e.examroom) ? { campus: '', building: '', examroom: '', roomseat: '' } : {}) } } } })));
    const cleared = changed.filter(c => !c.date).length, set = changed.length - cleared; return { saved: true, message: `Timetable ${[set && `saved for ${plural(set, 'course')}`, cleared && `cleared for ${plural(cleared, 'course')}`].filter(Boolean).join(', ')}${entries.length ? `, ${plural(entries.length, 'exam roll entry', 'exam roll entries')} updated` : ''}` };
  }));

  /* ---------- seat numbers ---------- */
  // One number for the whole exam covers all courses of the student in it, also those that were not ticked.
  async function seating(a, b, by) {
    const g = await picked(a, b), list = allowed(g.list, 'seats', 'The seat number'), codes = new Set(codesOf(list).map(key)), rows = by === 'course' ? list : g.rows.filter(r => codes.has(key(r.exam.examcode))), entries = await entriesOf(a, g.s, rows), ticked = new Set(list.map(r => R.rollKey({ ...r, examcode: r.exam.examcode }))), all = S.people(entries.filter(e => eligible(e) || text(e.seatno)), by), here = entries.filter(e => ticked.has(R.rollKey(e))); if (!here.length) throw fail('No student is on the exam roll of these courses yet. Post the students first.');
    const mine = all.filter(p => p.entries.some(e => eligible(e) && ticked.has(R.rollKey(e)))); if (!mine.length) throw fail(NOBODY); return { ...g, all, mine, left: new Set(here.filter(e => !eligible(e)).map(e => `${key(e.examcode)}|${key(e.regno)}`)).size };
  }
  const saveSeats = (a, set) => write(Roll, set.flatMap(p => p.entries.filter(e => text(e.seatno) !== p.seatno).map(e => ({ updateOne: { filter: { _id: e._id, colid: a.colid }, update: { $set: { seatno: p.seatno, user: a.email } } } }))));
  const by = b => (b?.by === 'course' ? 'course' : 'exam');
  router.post('/seats/open', run(async (req, a) => { const { mine, left } = await seating(a, req.body || {}, by(req.body)); return { left, rows: mine.map(({ entries, seats, space, ...p }) => ({ ...p, courses: entries.filter(eligible).length })).sort((x, y) => x.examcode.localeCompare(y.examcode) || x.coursecode.localeCompare(y.coursecode) || x.regno.localeCompare(y.regno, undefined, { numeric: true })) }; }));
  router.post('/seats/auto', run(async (req, a) => {
    const b = req.body || {}, { value: v, errors } = S.cleanSeats(b); invalid(errors); const { all, mine } = await seating(a, b, v.by), chosen = new Set(mine.map(p => p.key)), rest = all.filter(p => !chosen.has(p.key));
    // Students who were not ticked keep their numbers, so these are taken.
    const r = S.giveSeats([...mine, ...rest.filter(p => p.seatno).map(p => ({ ...p, locked: true, missing: 0, mixed: false }))], v), locked = mine.filter(p => p.locked && p.seatno && v.replace).length, kept = mine.filter(p => p.seatno && (p.locked || !v.replace)).length; if (r.set.some(p => p.seatno.length > 30)) invalid({ digits: 'The seat number is longer than 30 characters' });
    const summary = { fresh: r.fresh, kept, locked, first: r.set[0]?.seatno || '', last: r.set[r.fresh - 1]?.seatno || '', sample: r.set.slice(0, 6).map(p => ({ seatno: p.seatno, student: p.student, regno: p.regno, programcode: p.programcode })) }; if (b.preview === true) return summary; if (!r.set.length) throw fail('All these students already have a seat number. Turn on "Give new numbers to everyone" to change them.');
    await saveSeats(a, r.set); return { ...summary, message: `Seat numbers given to ${plural(r.fresh, 'student')}${kept ? `, ${kept} kept` : ''}` };
  }));
  router.post('/seats/save', run(async (req, a) => {
    const b = req.body || {}, rows = Array.isArray(b.rows) ? b.rows.filter(x => x && typeof x === 'object') : []; if (!rows.length || rows.length > 20000) throw fail('Enter at least one seat number'); const { all, mine } = await seating(a, b, by(b)), can = new Set(mine.map(p => p.key)), r = S.checkSeats(all, rows); for (const p of r.set) if (!can.has(p.key)) r.errors[p.key] = 'Not eligible for an admit card'; invalid(r.errors); if (!r.set.length) throw fail('Nothing has changed');
    await saveSeats(a, r.set); const gone = r.set.filter(p => !p.seatno).length, set = r.set.length - gone; return { message: `Seat numbers ${[set && `saved for ${plural(set, 'student')}`, gone && `removed from ${plural(gone, 'student')}`].filter(Boolean).join(', ')}` };
  }));

  /* ---------- short codes for the barcode ---------- */
  const isCode = v => /^\d{8}$/.test(text(v));
  router.post('/codes/open', run(async (req, a) => {
    const g = await picked(a, req.body || {}), rows = allowed(g.list, 'codes', 'The barcode'), entries = await entriesOf(a, g.s, rows, `${FIELDS} examseatno`); if (!entries.length) throw fail('No student is on the exam roll of these courses yet. Post the students first.'); const use = entries.filter(eligible); if (!use.length) throw fail(NOBODY);
    return { left: entries.length - use.length, rows: use.map(e => ({ id: e.id, regno: text(e.regno), student: text(e.student), section: text(e.section), program: text(e.program), programcode: text(e.programcode), semester: text(e.semester), course: text(e.course), coursecode: text(e.coursecode), examcode: text(e.examcode), exam: text(e.exam), examdate: R.toDate(e.examdate), examslot: text(e.examslot), blockno: text(e.blockno), seatno: text(e.seatno) || (text(e.examseatno) !== e.id ? text(e.examseatno) : ''), code: isCode(e.shortbarcode) ? text(e.shortbarcode) : '', locked: e.locked && !!text(e.shortbarcode) })) };
  }));
  router.post('/codes/generate', run(async (req, a) => {
    const b = req.body || {}, g = await picked(a, b), found = await entriesOf(a, g.s, allowed(g.list, 'codes', 'The barcode')), entries = found.filter(eligible), locked = entries.filter(e => e.locked && text(e.shortbarcode)), todo = entries.filter(e => !(e.locked && text(e.shortbarcode)) && (b.replace === true || !isCode(e.shortbarcode))); if (!found.length) throw fail('No student is on the exam roll of these courses yet. Post the students first.'); if (!entries.length) throw fail(NOBODY); if (!todo.length) throw fail(b.replace === true ? 'Attendance is marked for all these students, so their codes stay' : 'All these students already have a short code');
    let left = todo, done = 0;
    for (let turn = 0; left.length && turn < 5; turn++) {
      const want = new Map(), used = new Set(); for (const e of left) { let c; do c = String(crypto.randomInt(10000000, 100000000)); while (used.has(c)); used.add(c); want.set(e.id, c); }
      const taken = new Set((await Promise.all(chunks([...used], 5000).map(l => Roll.find({ colid: a.colid, shortbarcode: { $in: l } }).select('shortbarcode').lean()))).flat().map(x => x.shortbarcode)), now = left.filter(e => !taken.has(want.get(e.id))), lost = new Set();
      for (const part of chunks(now, 1000)) try { await Roll.bulkWrite(part.map(e => ({ updateOne: { filter: { _id: e._id, colid: a.colid }, update: { $set: { shortbarcode: want.get(e.id), user: a.email } } } })), { ordered: false }); } catch (e) { if (e.code !== 11000 || !e.writeErrors) throw e; [].concat(e.writeErrors).forEach(w => lost.add(part[w.index ?? w.err?.index].id)); }
      done += now.length - lost.size; left = left.filter(e => taken.has(want.get(e.id)) || lost.has(e.id));
    }
    if (left.length) throw fail(`${plural(done, 'code')} made, ${left.length} could not be made. Try again.`, 409);
    return { message: `Short codes made for ${plural(done, 'student entry', 'student entries')}${b.replace === true && locked.length ? `, ${locked.length} kept because attendance is marked or the answer book is uploaded` : ''}`, made: done };
  }));
  return { entriesOf, write };
};
