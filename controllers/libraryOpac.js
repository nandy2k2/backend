// The public OPAC link (/library-opac/<key>), mounted at /api/v2/library-opac. No login: it only reads book details and
// availability, never who has a book. The key comes from OPAC link in Library admin dashboard and can be changed or switched off there.
const router = require('express').Router(), Book = require('../Models/librarybookds'), Library = require('../Models/librarymasterds'), Institution = require('../Models/insdetails'), { Opac } = require('../Models/libraryadminds'), { text, exact, uniq } = require('../services/staffGuard'), Search = require('../services/librarySearch'), { filterOf } = require('../services/libraryScope');
const hits = new Map(), LIMIT = 90, PUBLIC = 'title author category subject language publisher edition publicationyear isbn classificationnumber accessionno status libraryid libraryname rackno shelfno location rare';
setInterval(() => hits.clear(), 60000).unref();
router.use(async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store'); const who = `${req.ip}`, n = (hits.get(who) || 0) + 1; hits.set(who, n); if (n > LIMIT) return res.status(429).json({ message: 'Too many searches. Wait a minute and try again.' });
    const k = /^\/([a-f\d]{24})(\/|$)/.exec(req.path)?.[1], o = k && await Opac.findOne({ key: k, on: true }).lean(); if (!o) return res.status(404).json({ message: 'This library link is not available. Ask the library for the new link.' });
    req.opac = o; req.libs = (await Library.find({ colid: o.colid, status: { $ne: 'Inactive' } }).sort({ libraryname: 1 }).lean()).map(l => ({ ...l, id: String(l._id) })).filter(l => !(o.hidden || []).includes(l.id)); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
const base = (req, lib) => { const libs = lib ? req.libs.filter(l => l.id === lib) : req.libs; return { $and: [{ colid: req.opac.colid }, filterOf(libs), { status: { $not: /^(lost|withdrawn)$/i } }, ...(req.opac.showrare ? [] : [{ rare: { $ne: 'Yes' } }])] }; };
const safe = fn => async (req, res) => { try { res.json(await fn(req)); } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); } };
router.get('/:key', safe(async req => { const b = base(req), [ins, copies, free, category, language] = await Promise.all([Institution.findOne({ colid: req.opac.colid }).select('institutionname logolink address').lean(), Book.countDocuments(b), Book.countDocuments({ $and: [b, { status: /^available$/i }] }), Book.distinct('category', b), Book.distinct('language', b)]); return { title: req.opac.title || 'Library search', institution: ins?.institutionname || '', logo: ins?.logolink || '', copies, available: free, libraries: req.libs.map(l => ({ id: l.id, name: l.libraryname })), category: uniq(category), language: uniq(language) }; }));
router.get('/:key/search', safe(async req => {
  const q = req.query, and = [base(req, text(q.library))], term = text(q.q).slice(0, 120), size = 24, page = Math.max(1, Math.min(200, parseInt(q.page, 10) || 1)); for (const f of ['category', 'language']) if (text(q[f])) and.push({ [f]: exact(q[f]) }); let rows, more = false, close = false;
  if (term) ({ rows, more, close } = await Search.search(Book, { $and: and }, term, { field: ['title', 'author'].includes(q.field) ? q.field : 'any', select: PUBLIC, limit: 1500 })); else rows = await Book.find({ $and: and }).select(PUBLIC).sort({ _id: -1 }).limit(600).lean();
  let found = Search.group(rows); if (q.free === 'yes') found = found.filter(g => g.available); if (term) found.sort((x, y) => y.score - x.score || y.available - x.available);
  return { total: found.length, more, close, pages: Math.ceil(found.length / size), rows: found.slice((page - 1) * size, page * size).map(({ copies, score, key, ...g }) => ({ ...g, id: String(copies[0]._id), copies: copies.slice(0, 60).map(c => ({ accessionno: c.accessionno, library: c.libraryname || '', available: /^available$/i.test(c.status || ''), ...(req.opac.showplace ? { place: [c.rackno && `Rack ${c.rackno}`, c.shelfno && `Shelf ${c.shelfno}`, c.location].filter(Boolean).join(', '), call: c.classificationnumber || '' } : {}) })) })) };
}));
module.exports = router;
