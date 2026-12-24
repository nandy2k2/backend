// Login check shared by the newer staff pages: colid and the user always come from the login token.
// pages(req) gives the pages that allow the call; also(actor, req) can allow it for another reason (for example an approver).
const jwt = require('jsonwebtoken'), mongoose = require('mongoose'), User = require('../Models/user'), { canOpen } = require('./crm2PageAccess');
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase();
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort(natural); };
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors });
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
const invalid = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors); };
const rowsOf = v => { if (!Array.isArray(v) || !v.length || v.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload'); if (v.length > 2000) throw fail('Upload at most 2,000 rows at a time'); return v; };
const idsOf = v => { const list = [...new Set(Array.isArray(v) ? v : [])].map(oid); if (!list.length || list.length > 500) throw fail('Select 1 to 500 records'); return list; };
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status && e.code !== 11000) console.error(req.originalUrl, e); res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'This record already exists' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
const guard = (pages, also) => async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = !id.purpose && id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role department phone').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, pages(req)) && !(also && await also(a, req))) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
};
const staff = async (a, search) => { const s = text(search).slice(0, 80); if (s.length < 2) return []; const m = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); return User.find({ colid: a.colid, role: { $not: /^student$/i }, $or: [{ name: m }, { email: m }] }).select('name email phone department -_id').sort({ name: 1 }).limit(25).lean(); };
const staffBy = async (colid, email) => (text(email) ? User.findOne({ colid, email: exact(email), role: { $not: /^student$/i } }).select('name email').lean() : null);
module.exports = { text, key, exact, natural, uniq, fail, oid, plural, invalid, rowsOf, idsOf, run, guard, staff, staffBy, canOpen };
