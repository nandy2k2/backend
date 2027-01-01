// Repair and maintainance > Student data change. A student is found by email and the other fields of the user record are changed.
// When the reg no or program changes, the chosen student ledger and attendance records get the same values.
const mongoose = require('mongoose'), User = require('../Models/user'), { Change, Record } = require('../Models/studentdatachangeds'), S = require('./studentRecord'), Store = require('./studentRecordStore'), masters = require('./studentMasters');
const { locked } = require('./ledgerFromStructure'), { text, key, fail, oid, plural, natural } = require('./staffGuard'), M = n => require(`../Models/${n}`);
const MOVE = ['regno', 'program', 'programcode'], LABEL = { regno: 'Reg no', program: 'Program', programcode: 'Program code' }, SIDE = ['regno'], say = (...l) => l.map(text).filter(Boolean).join(', '), mark = v => (v === undefined || v === null || v === '' ? '' : [1, '1', true].includes(v) ? 'Present' : [0, '0', false].includes(v) ? 'Absent' : text(v));
// fields: what the record holds. list: the students are inside the record. More attendance can be added here.
const TARGETS = [
  { key: 'ledger', group: 'ledger', label: 'Student ledger', model: M('ledgerstud'), fields: MOVE, show: 'feeitem academicyear semester amount balance programtransferid feetransferretired', name: r => say(r.feeitem, r.academicyear, r.semester && `Semester ${text(r.semester).replace(/^sem(ester)?\s*/i, '')}`, `Amount ${Number(r.amount) || 0}`, `Balance ${Number(r.balance) || 0}`), closed: r => !!(text(r.programtransferid) || r.feetransferretired) },
  { key: 'class', label: 'Class attendance', model: M('neplmsattendanceds'), fields: MOVE, show: 'coursecode course localclassdate classdate classtime attendance', name: r => say(r.coursecode || r.course, r.localclassdate || r.classdate, r.classtime, mark(r.attendance)) },
  { key: 'admin', label: 'Admin attendance', model: M('onboardingdeskds').Attendance, fields: SIDE, list: true, show: 'coursecode date timeslot', name: r => say(r.coursecode, r.date, r.timeslot) },
  { key: 'new', label: 'Attendance (new)', model: M('attendancenew'), fields: MOVE, show: 'coursecode course classdate att', name: r => say(r.coursecode || r.course, day(r.classdate), mark(r.att)) },
  { key: 'old', label: 'Attendance (older pages)', model: M('attendance'), fields: MOVE, show: 'coursecode course classdate', name: r => say(r.coursecode || r.course, day(r.classdate)) },
  { key: 'login', label: 'Login attendance', model: M('neplmsloginattendanceds'), fields: MOVE, show: 'coursecode course activitydate', name: r => say(r.coursecode || r.course, r.activitydate) },
  { key: 'biometric', label: 'Biometric attendance', model: M('studentbiometricattendanceds'), fields: MOVE, show: 'date attendance', name: r => say(r.date, mark(r.attendance)) },
  { key: 'vac', label: 'Value added course attendance', model: M('vacattendance'), fields: SIDE, show: 'coursecode course classdate', name: r => say(r.coursecode || r.course, day(r.classdate)) },
  { key: 'extra', label: 'Extra curricular attendance', model: M('extracurricularattendanceds'), fields: SIDE, show: 'event activity attendancedate attendance', name: r => say(r.event || r.activity, r.attendancedate, mark(r.attendance)) },
  { key: 'sports', label: 'Sports and NSS attendance', model: M('sportsnsseventattendanceds'), fields: MOVE, show: 'event activity attendancedate status', name: r => say(r.event || r.activity, r.attendancedate, mark(r.status)) },
  { key: 'event', label: 'Event attendance requests', model: M('studenteventattendancerequestds'), fields: MOVE, show: 'eventname eventdate status', name: r => say(r.eventname, r.eventdate, r.status) },
  { key: 'supplementary', label: 'Supplementary attendance requests', model: M('neplmssupplementaryattendancerequestds'), fields: MOVE, list: true, show: 'category fromdate todate status', name: r => say(r.category, [r.fromdate, r.todate].filter(Boolean).join(' to '), r.status) }
].map(t => ({ group: 'attendance', ...t })), BY = new Map(TARGETS.map(t => [t.key, t]));
function day(v) { if (!v) return ''; const d = new Date(v); return Number.isNaN(+d) ? text(v) : d.toISOString().slice(0, 10); }
const EDIT = S.EDIT.map(f => f.key), COLUMNS = ['regno', 'programcode', ...EDIT], labelOf = k => LABEL[k] || S.FIELDS.get(k)?.label || k, SECRET = new Set(['aadhar', 'pan']);
const shade = (k, v) => { const t = text(v); return SECRET.has(k) && t ? `${'•'.repeat(Math.max(0, t.length - 4))}${t.slice(-4)}` : t; }, forms = l => [...new Set(l.flatMap(v => [v, text(v), text(v).toLowerCase(), text(v).toUpperCase()]).filter(Boolean))];
const chunks = (l, n) => { const o = []; for (let i = 0; i < l.length; i += n) o.push(l.slice(i, i + n)); return o; };
const setup = b => { const targets = [...new Set(Array.isArray(b.targets) ? b.targets : [])]; if (targets.some(t => !BY.has(t))) throw fail('Unknown record type'); return { targets: TARGETS.filter(t => targets.includes(t.key)), scope: b.scope === 'old' ? 'old' : 'all', keep: b.mode !== 'one' }; };

// The reg no, program and code a record would get; null if it has them already. move: { regno, program, programcode } as [from, to].
function after(t, r, move, scope) {
  const old = key(r.programcode), out = {}, same = !t.closed?.(r) && (scope === 'all' || !old || old === key(move.from.programcode));
  for (const f of t.fields) if (f in move.to && (f === 'regno' || same) && String(r[f] ?? '') !== move.to[f]) out[f] = move.to[f]; return Object.keys(out).length ? out : null;
}
// The records of each old reg no, as { target key: Map(reg no -> [record]) }. full: with the words that name a record.
async function recordsOf(colid, regnos, targets, full) {
  const out = {}; for (const t of targets) {
    const m = new Map(), add = r => { const l = m.get(r.regno); if (l) l.push(r); else m.set(r.regno, [r]); }; out[t.key] = m;
    for (const part of chunks(regnos, 300)) {
      const pick = `${t.fields.join(' ')} ${full ? t.show : t.closed ? 'programtransferid feetransferretired' : ''}`;
      if (!t.list) for (const r of await t.model.find({ colid, regno: { $in: part } }).select(pick).lean()) add(r);
      else for (const d of await t.model.find({ colid, 'students.regno': { $in: part } }).select(`students ${full ? t.show : ''}`).lean()) { const seen = new Set(); for (const s of d.students) if (part.includes(s.regno) && !seen.has(s.regno)) { seen.add(s.regno); add({ ...d, students: undefined, ...Object.fromEntries(MOVE.map(f => [f, s[f]])) }); } }
    }
  } return out;
}
async function studentsOf(colid, emails) {
  const base = { colid, ...Store.ROLE }, pick = `${Store.SELECT} customFields`, found = []; for (const part of chunks(forms(emails), 500)) found.push(...await User.find({ ...base, email: { $in: part } }).select(pick).lean());
  const have = new Set(found.map(u => key(u.email))), rest = emails.filter(e => !have.has(key(e))); // logins saved in mixed letters
  for (const part of chunks(rest, 500)) found.push(...await User.find({ ...base, email: { $in: part } }).collation({ locale: 'en', strength: 2 }).select(pick).lean());
  const m = new Map(); for (const u of found) m.set(key(u.email), u); return m;
}
// What one row changes in the user record.
function changesOf(row, u, lists, keep) {
  const input = Object.fromEntries(EDIT.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]])), given = { program: text(row.program), programcode: text(row.programcode) }, warnings = [], first = {}; let found = null;
  const differs = ['program', 'programcode'].some(k => given[k] && given[k] !== text(u[k])); delete input.program;
  if (differs) { const hit = masters.findProgram(given, lists), own = !given.program && hit.error ? masters.findProgram({ program: u.program, programcode: given.programcode }, lists) : hit; if (own.error) first.program = own.error; else { found = own.program; input.program = found.label; } }
  else if (!keep && Object.hasOwn(row, 'program') && !given.program) first.program = 'Choose the program';
  const r = S.changes(input, u, lists, keep); Object.assign(r.errors, first);
  if (r.errors.section && !text(row.section)) { delete r.errors.section; warnings.push(`Section ${text(u.section)} is not in Section master for the new class. It is kept as it is.`); }
  if (found && !r.errors.program) for (const k of ['program', 'programcode']) if (text(u[k]) === found[k]) delete r.set[k]; else r.set[k] = found[k];
  if (Object.hasOwn(row, 'regno')) { const v = text(row.regno); if (!v) { if (!keep) r.errors.regno = 'Enter the reg no'; } else if (v !== String(u.regno ?? '')) { if (v.length > 60) r.errors.regno = 'Use at most 60 letters'; else if (/^(na|n\/a|nil|null|-|0+)$/i.test(v)) r.errors.regno = 'Enter a real reg no'; else r.set.regno = v; } }
  return { ...r, warnings };
}
const moveOf = (u, set) => { const to = Object.fromEntries(MOVE.filter(f => f in set).map(f => [f, String(set[f])])); return Object.keys(to).length ? { from: { regno: u.regno, program: u.program, programcode: u.programcode }, to } : null; };

async function check(a, b, full) {
  const rows = b.rows, { targets, scope, keep } = setup(b), lists = await Store.listsOf(a.colid), by = await studentsOf(a.colid, rows.map(r => text(r.email)).filter(Boolean)), used = new Map(), list = [];
  for (const [i, row] of rows.entries()) {
    const email = text(row.email), o = { rowNumber: Number(row.rowNumber) || i + 2, email, errors: {}, warnings: [] }; list.push(o);
    if (!email) { o.errors.email = 'Enter the email'; continue; } if (used.has(key(email))) { o.errors.email = `Row ${used.get(key(email))} has the same email`; continue; } used.set(key(email), o.rowNumber);
    const u = by.get(key(email)); if (!u) { o.errors.email = 'No student of this institution has this email'; continue; }
    const r = changesOf(row, u, lists, keep); Object.assign(o, { u, name: text(u.name), regno: text(u.regno), set: r.set, unset: r.unset, errors: r.errors, warnings: r.warnings });
  }
  // Aadhaar, ABC ID and roll no belong to one student, in the institution and in the file.
  const ask = list.filter(o => o.u && ['aadhar', 'abcid', 'rollno', 'academicyear', 'program', 'programcode', 'semester', 'section'].some(k => k in o.set)); for (const part of chunks(ask, 20)) await Promise.all(part.map(o => Store.taken(a, o.u, o)));
  const seen = new Map(), twice = (o, f, v, what) => { const k = `${f}|${v}`; if (seen.has(k)) o.errors[f] = `Row ${seen.get(k)} has the same ${what}`; else seen.set(k, o.rowNumber); };
  for (const o of list) if (o.u) { const n = { ...o.u, ...o.set }; for (const [f, w] of [['regno', 'reg no'], ['aadhar', 'Aadhaar number'], ['abcid', 'ABC ID']]) if (text(o.set[f])) twice(o, f, key(o.set[f]), w); if (!S.none(n.rollno) && 'rollno' in o.set) twice(o, 'rollno', [n.rollno, n.academicyear, n.programcode, S.semKey(n.semester), n.section].map(key).join('|'), 'roll no in this class'); }
  const renamed = list.filter(o => o.set?.regno), owners = new Map(); for (const part of chunks(forms(renamed.map(o => o.set.regno)), 500)) for (const x of await User.find({ colid: a.colid, regno: { $in: part } }).select('name email regno').lean()) owners.set(key(x.regno), [...(owners.get(key(x.regno)) || []), x]);
  for (const o of renamed) { const x = (owners.get(key(o.set.regno)) || []).find(p => String(p._id) !== String(o.u._id)); if (x) o.errors.regno = `Reg no ${o.set.regno} belongs to ${text(x.name)} (${text(x.email)})`; }
  const moving = []; for (const o of list) { if (!o.u) continue; for (const k of Object.keys(o.errors)) { delete o.set[k]; delete o.unset[k]; } o.move = moveOf(o.u, o.set); if (o.move && !Object.keys(o.errors).length) moving.push(o); }
  // Ledger and attendance are found by reg no, so an old reg no that two students share cannot be followed.
  const olds = [...new Set(moving.map(o => o.u.regno).filter(Boolean))]; if (targets.length && olds.length) {
    const share = new Map(); for (const part of chunks(olds, 500)) for (const x of await User.find({ colid: a.colid, ...Store.ROLE, regno: { $in: part } }).select('name email regno').lean()) share.set(x.regno, [...(share.get(x.regno) || []), x]);
    for (const o of moving) { const x = (share.get(o.u.regno) || []).find(p => String(p._id) !== String(o.u._id)); if (x) o.errors.regno = `${text(x.name)} (${text(x.email)}) has the same present reg no ${o.regno}, so their fees and attendance cannot be told apart. Use Duplicate regno first, or untick the ledger and attendance.`; }
    const records = await recordsOf(a.colid, olds, targets, full);
    for (const o of moving) { if (Object.keys(o.errors).length) continue; o.related = targets.map(t => ({ t, rows: (records[t.key].get(o.u.regno) || []).map(r => ({ r, to: after(t, r, o.move, scope) })).filter(x => x.to) })).filter(x => x.rows.length); o.counts = Object.fromEntries(o.related.map(x => [x.t.key, x.rows.length])); const closed = (records.ledger?.get(o.u.regno) || []).filter(r => BY.get('ledger').closed(r)).length; if (closed && 'programcode' in o.move.to) o.warnings.push(`${plural(closed, 'closed ledger entry', 'closed ledger entries')} of an earlier transfer keep the old program.`); }
    const next = forms(moving.filter(o => o.move.to.regno).map(o => o.move.to.regno)); if (next.length) { const there = await recordsOf(a.colid, next, targets); for (const o of moving) if (o.move.to.regno && key(o.move.to.regno) !== key(o.u.regno)) for (const t of targets) { const n = [...there[t.key]].filter(([k]) => key(k) === key(o.move.to.regno)).reduce((s, [, l]) => s + l.length, 0); if (n) o.warnings.push(`${t.label} already has ${plural(n, 'record')} with reg no ${o.move.to.regno}. They will be together after the change.`); } }
  }
  for (const o of list) if (o.u) { o.changes = [...MOVE, ...EDIT.filter(k => !MOVE.includes(k))].filter(k => k in o.set || k in o.unset).map(k => ({ field: k, label: labelOf(k), from: shade(k, k === 'birthdate' ? '' : S.FIELDS.get(k) && !MOVE.includes(k) ? S.valueOf(o.u, S.FIELDS.get(k)) : o.u[k]), to: shade(k, o.set[k] instanceof Date ? day(o.set[k]) : o.set[k]) })); if (!o.changes.length && !Object.keys(o.errors).length) o.same = true; }
  return { list, targets, scope };
}
const view = o => ({ rowNumber: o.rowNumber, email: o.email, name: o.name || '', regno: o.regno || '', changes: o.changes || [], counts: o.counts || {}, warnings: o.warnings, same: !!o.same, ...(Object.keys(o.errors).length ? { errors: o.errors, error: Object.values(o.errors).join('. ') } : {}) });

// Writes the records of a log and reads them again, so that the result shows what is really saved. A record that somebody changed in between is left alone.
async function write(colid, logs) {
  const held = (b, f) => (b?.[f] === undefined || b[f] === null ? null : b[f]), sums = { Updated: 0, 'Not updated': 0 };
  for (const t of TARGETS) for (const part of chunks(logs.filter(l => l.target === t.key), 500)) {
    const ops = part.map(l => { const set = Object.entries(l.after).filter(([f, v]) => MOVE.includes(f) && v !== undefined && v !== null); return { updateOne: t.list ? { filter: { _id: l.recordid, colid, 'students.regno': l.before.regno }, update: { $set: Object.fromEntries(set.map(([f, v]) => [`students.$[s].${f}`, v])) }, arrayFilters: [{ 's.regno': l.before.regno }] } : { filter: { _id: l.recordid, colid, ...Object.fromEntries(set.map(([f]) => [f, held(l.before, f)])) }, update: { $set: Object.fromEntries(set) } } }; }), why = new Map();
    try { await t.model.bulkWrite(ops, { ordered: false }); } catch (e) { const errors = e.writeErrors || []; if (!errors.length) console.error('Student data change', t.key, e.message); for (const x of errors) why.set(x.index ?? x.err?.index, (x.code ?? x.err?.code) === 11000 ? 'The new reg no already has this record' : 'Could not be saved'); }
    const now = new Map((await t.model.find({ colid, _id: { $in: part.map(l => l.recordid) } }).select(t.list ? 'students' : MOVE.join(' ')).lean()).map(r => [String(r._id), r])), marks = part.map((l, i) => { const d = now.get(l.recordid), want = Object.entries(l.after).filter(([f, v]) => MOVE.includes(f) && v !== undefined && v !== null), fits = x => want.every(([f, v]) => String(x[f] ?? '') === v), ok = d && (t.list ? d.students.some(x => x.regno === (l.after.regno ?? l.before.regno) && fits(x)) : fits(d)); sums[ok ? 'Updated' : 'Not updated']++; return { updateOne: { filter: { _id: l._id }, update: { $set: { state: ok ? 'Updated' : 'Not updated', note: ok ? '' : why.get(i) || (d ? 'Somebody changed this record in between' : 'This record was deleted') } } } }; });
    await Record.bulkWrite(marks, { ordered: false });
  } return sums;
}
async function save(a, b) {
  const batch = oid(b.batch); if (b.rows.length > 100) throw fail('Send at most 100 students at a time');
  return locked(`${a.colid}|studentprofile`, async () => {
    const { list, targets, scope } = await check(a, b, true), at = new Date(), results = [], logs = [];
    for (const o of list) {
      const res = view(o); results.push(res); if (res.error) { res.status = 'Not saved'; continue; } if (o.same) { res.status = 'No change'; continue; }
      const done = await User.updateOne({ _id: o.u._id, colid: a.colid, regno: o.u.regno, programcode: o.u.programcode }, { ...(Object.keys(o.set).length ? { $set: o.set } : {}), ...(Object.keys(o.unset).length ? { $unset: o.unset } : {}) }, { runValidators: true });
      if (!done.matchedCount) { res.status = 'Not saved'; res.error = 'Somebody changed this student in between. Upload this row again'; continue; }
      const c = await Change.create({ colid: a.colid, batch, mode: b.mode === 'one' ? 'One student' : 'Excel', rowNumber: o.rowNumber, userid: String(o.u._id), email: text(o.u.email), name: text(o.set.name ?? o.u.name), regno: text(o.set.regno ?? o.u.regno), changes: o.changes, targets: targets.map(t => t.key), scope, by: a.email, byname: a.name, at }); res.status = 'Saved';
      for (const x of o.related || []) for (const { r, to } of x.rows) logs.push({ colid: a.colid, batch, changeid: String(c._id), target: x.t.key, recordid: String(r._id), label: x.t.name(r), student: text(o.set.name ?? o.u.name), email: text(o.u.email), before: Object.fromEntries(x.t.fields.filter(f => r[f] !== undefined && r[f] !== null).map(f => [f, r[f]])), after: to });
    }
    const saved = []; for (const part of chunks(logs, 2000)) saved.push(...await Record.insertMany(part, { lean: true })); const sums = await write(a.colid, saved.map(l => (l.toObject ? l.toObject() : l))); return { results, updated: sums.Updated, failed: sums['Not updated'] };
  });
}
// Records that were not updated the first time, for example because the server stopped.
const retry = (a, batch) => locked(`${a.colid}|studentprofile`, async () => { const logs = await Record.find({ colid: a.colid, batch: oid(batch), state: { $ne: 'Updated' } }).limit(20000).lean(); if (!logs.length) throw fail('Every record of this change is already updated'); return write(a.colid, logs); });

async function history(a) {
  const [batches, records, total] = await Promise.all([Change.aggregate([{ $match: { colid: a.colid } }, { $sort: { at: 1, rowNumber: 1 } }, { $group: { _id: '$batch', at: { $min: '$at' }, mode: { $first: '$mode' }, by: { $first: '$by' }, byname: { $first: '$byname' }, students: { $sum: 1 }, name: { $first: '$name' } } }, { $sort: { at: -1 } }, { $limit: 300 }]), Record.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: { b: '$batch', t: '$target', s: '$state' }, n: { $sum: 1 } } }]), Change.countDocuments({ colid: a.colid })]);
  const by = new Map(), totals = { students: total, ledger: 0, attendance: 0, open: 0 }; for (const { _id: k, n } of records) { const g = BY.get(k.t)?.group || 'attendance', x = by.get(k.b) || { ledger: 0, attendance: 0, open: 0 }; by.set(k.b, x); const f = k.s === 'Updated' ? g : 'open'; x[f] += n; totals[f] += n; }
  return { totals, batches: batches.map(({ _id, ...x }) => ({ batch: _id, ...x, ledger: 0, attendance: 0, open: 0, ...by.get(_id) })) };
}
const scopeOf = (a, b) => ({ colid: a.colid, ...(b.batch ? { batch: oid(b.batch) } : {}) });
async function result(a, b) { const q = scopeOf(a, b), rows = await Record.aggregate([{ $match: q }, { $group: { _id: { t: '$target', s: '$state' }, n: { $sum: 1 } } }]), n = {}; let open = 0; for (const r of rows) { n[r._id.t] = (n[r._id.t] || 0) + r.n; if (r._id.s !== 'Updated') open += r.n; } return { students: await Change.countDocuments(q), open, targets: TARGETS.filter(t => n[t.key]).map(t => ({ key: t.key, label: t.label, group: t.group, n: n[t.key] })) }; }
async function records(a, b) {
  const q = scopeOf(a, b), all = b.all === true, size = all ? 50000 : 50, page = all ? 1 : Math.max(1, Math.floor(Number(b.page)) || 1), s = text(b.q).slice(0, 80), m = s && new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (b.target === 'students') { if (m) q.$or = ['name', 'email', 'regno', 'changes.from', 'changes.to'].map(f => ({ [f]: m })); const [total, rows] = await Promise.all([Change.countDocuments(q), Change.find(q).sort({ at: -1, rowNumber: 1, _id: 1 }).skip((page - 1) * size).limit(size).select('-colid -targets').lean()]); return { total, page, size, rows }; }
  const keys = ['ledger', 'attendance'].includes(b.target) && !b.batch ? TARGETS.filter(t => t.group === b.target).map(t => t.key) : BY.has(b.target) ? [b.target] : b.target === 'open' ? null : fail; if (keys === fail) throw fail('Unknown record type');
  if (keys) q.target = { $in: keys }; if (b.target === 'open' || b.open === true) q.state = { $ne: 'Updated' }; if (m) q.$or = ['student', 'email', 'label', 'before.regno', 'after.regno', 'before.programcode', 'after.programcode'].map(f => ({ [f]: m }));
  const [total, rows] = await Promise.all([Record.countDocuments(q), Record.find(q).sort({ _id: b.batch ? 1 : -1 }).skip((page - 1) * size).limit(size).select('-colid -changeid').lean()]); return { total, page, size, rows: rows.map(r => ({ ...r, type: BY.get(r.target)?.label || r.target, after: { ...r.before, ...Object.fromEntries(Object.entries(r.after || {}).filter(([, v]) => v !== undefined && v !== null)) } })) };
}
async function options(a) { const lists = await Store.listsOf(a.colid); return { targets: TARGETS.map(({ key: k, label, group, fields }) => ({ key: k, label, group, regnoOnly: fields === SIDE })), programs: lists.programs, academicyears: lists.academicyears, lists: Object.fromEntries(['academicyears', 'semesters', 'regulations', 'institutions', 'categories', 'quotas', 'feecategories'].map(k => [k, lists[k]])), sections: lists.sections, batch: String(new mongoose.Types.ObjectId()) }; }
async function one(a, email) { const e = text(email); if (!/^\S+@\S+$/.test(e)) throw fail('Enter the full email', 400, { email: 'Enter the full email' }); const u = (await studentsOf(a.colid, [e])).get(key(e)); if (!u) throw fail('No student of this institution has this email', 404, { email: 'No student of this institution has this email' }); const lists = await Store.listsOf(a.colid); return { email: u.email, name: text(u.name), photo: text(u.photo), regno: text(u.regno), groups: S.profile(u, lists).map(g => ({ ...g, fields: g.fields.filter(f => !f.readonly && f.key !== 'program') })).filter(g => g.fields.length), program: text(u.program), programcode: text(u.programcode) }; }
// Present values in the columns of the template, to be edited in Excel. Aadhaar and PAN stay empty; empty cells change nothing.
async function download(a, b) { const q = { colid: a.colid, ...Store.ROLE }; if (text(b.programcode)) q.programcode = { $in: forms([b.programcode]) }; if (text(b.academicyear)) q.academicyear = text(b.academicyear); const rows = await User.find(q).select(Store.SELECT).sort({ programcode: 1, semester: 1, regno: 1 }).limit(2001).lean(); if (!rows.length) throw fail('No student matches'); if (rows.length > 2000) throw fail('More than 2,000 students match. Choose a program and an academic year.'); return { rows: rows.map(u => ({ email: u.email, regno: text(u.regno), program: text(u.program), programcode: text(u.programcode), ...Object.fromEntries(EDIT.filter(k => k !== 'program').map(k => [k, SECRET.has(k) ? '' : S.valueOf(u, S.FIELDS.get(k))])) })) }; }
module.exports = { TARGETS, COLUMNS, LABEL, after, changesOf, check, view, save, retry, history, result, records, options, one, download, labelOf, natural };
