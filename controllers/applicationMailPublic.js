// Public addresses used inside applicant emails (/api/v2/public/application-email): the image that counts an open, the links that
// count a click, and images placed in a message. Every token is long and random; nothing about the applicant is returned.
const express = require('express'), { Log, Image } = require('../Models/admissionformmailds');
const router = express.Router(), PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'), TOKEN = /^[a-f\d]{48}$/;
router.get('/open/:token', async (req, res) => {
  const now = new Date(); // the same opening often asks for the image twice, so a repeat within 30 seconds is not counted
  if (TOKEN.test(req.params.token)) await Log.updateOne({ token: req.params.token, $or: [{ lastopenedat: null }, { lastopenedat: { $lt: new Date(+now - 30000) } }] }, { $set: { lastopenedat: now }, $min: { openedat: now }, $inc: { opens: 1 } }, { timestamps: false }).catch(() => {});
  res.set({ 'Cache-Control': 'no-store, max-age=0', 'Cross-Origin-Resource-Policy': 'cross-origin' }).type('gif').send(PIXEL);
});
router.get('/link/:token/:index', async (req, res) => {
  const now = new Date(), row = TOKEN.test(req.params.token) && /^\d{1,3}$/.test(req.params.index) ? await Log.findOne({ token: req.params.token }).select('links').lean().catch(() => null) : null, url = row?.links?.[Number(req.params.index)];
  if (!/^https?:\/\//i.test(url || '')) return res.status(404).type('text').send('This link is not available.');
  // Someone who clicked has opened the email, even when their mail program hides images.
  await Log.updateOne({ _id: row._id }, { $min: { clickedat: now, openedat: now }, $max: { lastopenedat: now }, $inc: { clicks: 1 } }, { timestamps: false }).catch(() => {});
  await Log.updateOne({ _id: row._id, opens: { $in: [null, 0] } }, { $set: { opens: 1 } }, { timestamps: false }).catch(() => {});
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(302, url);
});
router.get('/image/:token', async (req, res) => {
  const row = /^[a-f\d]{32}$/.test(req.params.token) ? await Image.findOne({ token: req.params.token }).lean().catch(() => null) : null; if (!row) return res.status(404).end();
  res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' }).type(row.mime).send(Buffer.from(row.data.buffer || row.data));
});
module.exports = router;
