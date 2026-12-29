// Change institution: moves users of any institution to the present colid. Only the user record changes: colid, and
// oldcolid + accesstype 'Transfer' to show where the user came from. Every move is written to the audit list.
const mongoose = require('mongoose'), User = require('../Models/user'), InsDetails = require('../Models/insdetails'), Linked = require('../Models/linkedusernameds');
const Audit = mongoose.models.userinstitutionchangeaudit || mongoose.model('userinstitutionchangeaudit', new mongoose.Schema({ actor: String, actorid: String, targetuserid: String, email: String, name: String, role: String, oldcolid: Number, newcolid: Number, mode: String, status: String }, { timestamps: true }));
const FIELDS = 'name email role colid institution department regno', fold = { locale: 'en', strength: 2 }, FULL = /^(All|Sysadmin|Super\s*admin)$/i, MAX = 2000, CHUNK = 200;
const text = v => String(v ?? '').trim(), key = v => text(v).toLowerCase(), stop = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
async function names(colids) {
  const list = [...new Set(colids.map(Number).filter(Boolean))], rows = list.length ? await InsDetails.find({ colid: { $in: list } }).select('colid institutionname').lean() : [];
  return new Map(rows.map(r => [Number(r.colid), text(r.institutionname)]));
}
// Reads the uploaded rows and says for each one who will move, or why nobody will.
async function check(actor, input) {
  const rows = Array.isArray(input) ? input : []; if (!rows.length) stop('The file has no rows'); if (rows.length > MAX) stop(`Upload at most ${MAX.toLocaleString('en-IN')} rows at a time`);
  const target = Number(actor.colid), wanted = [...new Set(rows.map(r => key(r?.username)).filter(Boolean))], found = wanted.length ? await User.find({ email: { $in: wanted } }).collation(fold).select(FIELDS).lean() : [];
  const by = new Map(); for (const u of found) by.set(key(u.email), [...(by.get(key(u.email)) || []), u]);
  const place = await names(found.map(u => u.colid)), seen = new Map(), say = c => (place.get(Number(c)) ? `${place.get(Number(c))} (${c})` : `colid ${c}`);
  const out = rows.map((r, i) => {
    const username = text(r?.username), k = key(username), old = text(r?.oldcolid), row = { rowNumber: Number(r?.rowNumber) || i + 2, username }, bad = error => ({ ...row, error });
    if (!k) return bad('Enter the username'); if (old && !/^[1-9]\d{0,14}$/.test(old)) return bad('Old colid must be a whole number above 0');
    if (seen.has(k)) return bad(`Same username as row ${seen.get(k)}`); seen.set(k, row.rowNumber);
    const all = by.get(k) || [], here = all.find(u => Number(u.colid) === target), away = all.filter(u => Number(u.colid) !== target && (!old || Number(u.colid) === Number(old)));
    if (!all.length) return bad('No user has this username');
    if (all.some(u => String(u._id) === String(actor._id))) return bad('You cannot transfer your own login');
    if (here) return bad(all.length > 1 ? 'This institution already has a user with this username' : 'Already in this institution');
    if (!away.length) return bad(`Not in colid ${old}. The user is in ${all.map(u => say(u.colid)).join(', ')}`);
    if (away.length > 1) return bad(`Found in ${away.map(u => say(u.colid)).join(' and ')}. Enter the Old colid`);
    const u = away[0]; return { ...row, id: String(u._id), name: text(u.name), role: text(u.role), oldcolid: Number(u.colid), institution: place.get(Number(u.colid)) || '' };
  });
  const good = out.filter(r => !r.error), warnings = [], full = good.filter(r => FULL.test(r.role)).length;
  if (full) warnings.push(`${full === 1 ? '1 user has' : `${full} users have`} full access (All or Sysadmin) and will have it in this institution too.`);
  const linked = good.length ? new Set((await Linked.find({ targetusername: { $in: good.map(r => key(r.username)) } }).select('targetcolid targetusername').lean()).map(l => `${l.targetcolid}|${l.targetusername}`)) : new Set(), hit = good.filter(r => linked.has(`${r.oldcolid}|${key(r.username)}`)).length;
  if (hit) warnings.push(`${hit === 1 ? '1 user is' : `${hit} users are`} in Linked username mapping with the old institution. That linked login stops working after the transfer.`);
  return { rows: out, warnings };
}
// Moves the users together: all of them, or none when one has changed since the check.
async function transfer(actor, items, mode) {
  const target = Number(actor.colid), list = Array.isArray(items) ? items : []; if (!list.length) stop('Select a user'); if (list.length > CHUNK) stop(`Transfer at most ${CHUNK} users at a time`);
  if (list.some(i => !mongoose.isValidObjectId(i?.id))) stop('Select a user'); const ids = [...new Set(list.map(i => String(i.id)))]; if (ids.length !== list.length) stop('The same user is selected twice');
  if (ids.includes(String(actor._id))) stop('You cannot transfer your own login');
  await Audit.init(); const session = await mongoose.startSession(); let moved = [];
  try {
    await session.withTransaction(async () => {
      const rows = await User.find({ _id: { $in: ids } }).select(FIELDS).session(session).lean(), map = new Map(rows.map(r => [String(r._id), r]));
      for (const i of list) {
        const u = map.get(String(i.id)); if (!u) stop('A user no longer exists. Check again', 409);
        if (Number(u.colid) === target) stop(`${u.email} is already in this institution`, 409);
        if (Number(u.colid) !== Number(i.oldcolid)) stop(`The institution of ${u.email} has changed. Check again`, 409);
      }
      const emails = rows.map(r => key(r.email)); if (new Set(emails).size !== emails.length) stop('Two selected users have the same username', 409);
      const same = await User.findOne({ colid: target, email: { $in: emails } }).collation(fold).select('email').session(session).lean(); if (same) stop(`This institution already has a user with the username ${same.email}`, 409);
      const r = await User.bulkWrite(rows.map(u => ({ updateOne: { filter: { _id: u._id, colid: u.colid }, update: { $set: { colid: target, oldcolid: Number(u.colid), accesstype: 'Transfer' } } } })), { session });
      if (r.modifiedCount !== rows.length) stop('Some users have changed. Check again', 409);
      await Audit.insertMany(rows.map(u => ({ actor: actor.email, actorid: String(actor._id), targetuserid: String(u._id), email: u.email, name: u.name, role: u.role, oldcolid: u.colid, newcolid: target, mode, status: 'Completed' })), { session });
      moved = rows;
    });
  } finally { await session.endSession(); }
  return moved;
}
async function summary(actor) {
  const colid = Number(actor.colid), mine = { status: 'Completed', $or: [{ newcolid: colid }, { oldcolid: colid }] };
  const [users, transferred, movedin, movedout, rows] = await Promise.all([User.countDocuments({ colid }), User.countDocuments({ colid, accesstype: 'Transfer' }), Audit.countDocuments({ status: 'Completed', newcolid: colid }), Audit.countDocuments({ status: 'Completed', oldcolid: colid }), Audit.find(mine).sort({ createdAt: -1, _id: -1 }).limit(5000).lean()]);
  const place = await names([colid, ...rows.flatMap(r => [r.oldcolid, r.newcolid])]);
  return { colid, institution: place.get(colid) || '', users, transferred, movedin, movedout, history: rows.map(r => ({ _id: r._id, createdAt: r.createdAt, name: r.name || '', email: r.email, role: r.role || '', oldcolid: r.oldcolid, newcolid: r.newcolid, from: place.get(r.oldcolid) || '', to: place.get(r.newcolid) || '', direction: r.newcolid === colid ? 'In' : 'Out', mode: r.mode || 'Single', actor: r.actor })) };
}
module.exports = { Audit, names, check, transfer, summary, FIELDS, CHUNK };
