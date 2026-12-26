// Who may work with which library. mode 'admin': every library. mode 'librarian': only the libraries given in Library users.
const Library = require('../Models/librarymasterds'), Access = require('../Models/libraryaccessds'), { text, key, exact, fail, guard, canOpen } = require('./staffGuard');
const PAGE = { admin: '/library-admin-dashboard', librarian: '/librarian-dashboard' }, ACTIVE = /^active$/i;
const assigned = async a => Access.find({ colid: a.colid, email: key(a.email), status: ACTIVE }).select('libraryid libraryname').lean();
const enter = mode => [guard(() => [PAGE[mode]], mode === 'librarian' ? async a => (await assigned(a)).length > 0 : undefined), async (req, res, next) => {
  try {
    const a = req.actor, all = await Library.find({ colid: a.colid }).sort({ libraryname: 1 }).lean(); a.mode = mode; a.admin = mode === 'admin'; a.all = all.map(l => ({ ...l, id: String(l._id) }));
    if (a.admin) a.libs = a.all; else { const mine = await assigned(a), ids = new Set(mine.map(m => text(m.libraryid))), names = new Set(mine.filter(m => !text(m.libraryid)).map(m => key(m.libraryname))); a.libs = a.all.filter(l => l.status !== 'Inactive' && (ids.has(l.id) || names.has(key(l.libraryname)))); }
    next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
}];
const libraryOf = (a, v) => { const t = text(v); return a.libs.find(l => l.id === t) || a.libs.find(l => key(l.libraryname) === key(t)); };
function library(a, v) { const l = libraryOf(a, v); if (!l) throw fail(text(v) ? 'This library is not in your list' : 'Choose the library', text(v) ? 403 : 400, { libraryid: text(v) ? 'This library is not in your list' : 'Choose the library' }); return l; }
// Older records hold only the library name, or something else in libraryid, so both are compared.
const filterOf = libs => ({ $or: [{ libraryid: { $in: libs.map(l => l.id) } }, { libraryname: { $in: libs.map(l => l.libraryname) } }] });
function scope(a, id) { if (text(id)) return { colid: a.colid, ...filterOf([library(a, id)]) }; return a.admin ? { colid: a.colid } : { colid: a.colid, ...filterOf(a.libs) }; }
const owner = (a, row) => libraryOf(a, row.libraryid) || libraryOf(a, row.libraryname), may = (a, row) => a.admin || !!owner(a, row);
async function record(a, Model, id, label, lean = true) { const { oid } = require('./staffGuard'), q = Model.findOne({ _id: oid(id), colid: a.colid }), r = await (lean ? q.lean() : q); if (!r || !may(a, r)) throw fail(`${label} not found`, 404); return r; }
const ref = l => ({ libraryid: l.id, libraryname: l.libraryname });
// Excel upload in two calls: /upload-check tells what is wrong in each row, /upload saves the good rows.
// prepare(a, rows) returns for every row { name, item, error, apply }. apply saves it.
function uploads(router, path, prepare, before) {
  const { rowsOf, run } = require('./staffGuard'), go = async (req, a) => { if (before) await before(a); const rows = rowsOf(req.body.rows), out = await prepare(a, rows, req.body); return out.map((r, i) => ({ rowNumber: Number(rows[i]?.rowNumber) || i + 2, ...r })); };
  router.post(`${path}/upload-check`, run(async (req, a) => ({ rows: (await go(req, a)).map(({ apply, ...r }) => r) })));
  router.post(`${path}/upload`, run(async (req, a) => { const results = []; for (const { apply, ...r } of await go(req, a)) { if (r.error) { results.push({ ...r, status: 'Failed' }); continue; } try { const note = await apply(); results.push({ ...r, status: note === 'Updated' ? 'Updated' : 'Saved' }); } catch (e) { if (!e.status && e.code !== 11000) console.error(e); results.push({ ...r, status: 'Failed', error: e.code === 11000 ? 'Already saved' : e.status ? e.message : 'Could not be saved' }); } } return { results }; }));
}
const SAMPLE = /^sample\b/i, joined = e => Object.values(e).join('. ');
module.exports = { PAGE, enter, libraryOf, library, filterOf, scope, owner, may, record, ref, uploads, SAMPLE, joined, ACTIVE, canOpen, exact };
