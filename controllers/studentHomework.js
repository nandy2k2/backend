// Student login > Onboarding > My homework (/api/v2/student-homework). The student always comes from the login token.
const router = require('express').Router(), jwt = require('jsonwebtoken'), multer = require('multer'), User = require('../Models/user'), { Homework, HomeworkStudent } = require('../Models/onboardingdeskds'), H = require('../services/onboardingHomework'), D = require('../services/onboardingDesk'), store = require('../services/examFileStore'), { locked, exact } = require('../services/ledgerFromStructure');
const { text } = H, fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), isId = v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const run = fn => async (req, res) => { try { const r = await fn(req, req.student, res); if (r !== undefined) res.json(r); } catch (e) { if (!e.status) console.error('Student homework', e); if (!res.headersSent) res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose || !id.user || !Number(id.colid)) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const s = await User.findOne({ colid: Number(id.colid), email: exact(id.user), role: /^student$/i }).select('name regno email').lean(); if (!s) return res.status(403).json({ message: 'This page is for students. Log in as a student.' });
    req.student = { id: String(s._id), colid: Number(id.colid), name: text(s.name), regno: text(s.regno) }; next();
  } catch (e) { console.error('Student homework', e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
// Homework dated later than today is not shown yet.
router.get('/home', run(async (req, s) => {
  const mine = await HomeworkStudent.find({ colid: s.colid, studentid: s.id }).sort({ _id: -1 }).limit(1000).lean(), today = D.todayIndia(), of = new Map((await Homework.find({ colid: s.colid, _id: { $in: mine.map(r => r.homeworkid) }, assigndate: { $lte: today } }).lean()).map(h => [String(h._id), h]));
  return { today, student: { name: s.name, regno: s.regno }, rows: mine.filter(r => of.has(r.homeworkid)).map(r => { const h = of.get(r.homeworkid); return { _id: String(r._id), hwno: h.hwno, course: h.course, coursecode: h.coursecode, academicyear: h.academicyear, semester: h.semester, assigndate: h.assigndate, duedate: h.duedate, teacher: h.username || '', homework: r.homework, answer: r.answer || '', files: (r.files || []).map(H.fileView), submittedat: r.submittedat || null, remark: r.remark || '', remarkedby: r.remarkedby || '', remarkedat: r.remarkedat || null, resubmit: !!r.resubmit, open: H.open(r), status: H.statusOf(r, h.duedate, today) }; }) };
}));
const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: H.FILE_LIMIT, files: H.FILES, fields: 3, fieldSize: 60000 } }).array('files', H.FILES);
router.post('/submit', run(async (req, s, res) => {
  await new Promise((ok, no) => receive(req, res, e => (e ? no(fail(e.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 15 MB or smaller' : /^LIMIT_(FILE_COUNT|UNEXPECTED_FILE)$/.test(e.code) ? `Add at most ${H.FILES} files` : 'The files could not be read', 400, { files: 'Choose the files again' })) : ok())));
  let b; try { b = JSON.parse(req.body?.details || ''); } catch { b = null; } if (!b || !isId(b.id)) throw fail('This homework was not found. Refresh the page.', 404);
  return locked(`${s.colid}|homeworksubmit|${b.id}`, async () => {
    const r = await HomeworkStudent.findOne({ _id: b.id, colid: s.colid, studentid: s.id }).lean(), h = r && await Homework.findOne({ _id: r.homeworkid, colid: s.colid, assigndate: { $lte: D.todayIndia() } }).lean(); if (!h) throw fail('This homework was not found. Refresh the page.', 404); if (!H.open(r)) throw fail('Your teacher has checked this homework, so it cannot be changed', 409);
    const errors = {}, answer = H.long(b.answer), keep = new Set((Array.isArray(b.keep) ? b.keep : []).map(text)), kept = (r.files || []).filter(f => keep.has(String(f._id))), names = new Set(kept.map(f => H.key(f.filename))), fresh = []; if (answer.length > H.LONG) errors.answer = 'Use at most 5,000 letters';
    for (const x of req.files || []) { const f = D.file(x); if (f.error) { errors.files = f.error; break; } if (names.has(H.key(f.name))) { errors.files = `${f.name} is added twice`; break; } names.add(H.key(f.name)); fresh.push(f); }
    if (!errors.files) { if (!kept.length && !fresh.length) errors.files = 'Add at least one file'; else if (kept.length + fresh.length > H.FILES) errors.files = `Add at most ${H.FILES} files`; } if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors);
    if (fresh.length && !store.usable(await store.deps.config(s.colid))) throw fail('Files cannot be uploaded yet. Ask your institution to set up AWS storage.', 409);
    const placed = []; try { for (const f of fresh) placed.push({ filename: f.name, mime: f.mime, size: f.data.length, ...await store.put(s.colid, f, 'homework') }); await HomeworkStudent.updateOne({ _id: r._id, colid: s.colid }, { $set: { answer, files: [...kept, ...placed], submittedat: new Date(), resubmit: false } }); } catch (e) { for (const p of placed) await store.remove({ colid: s.colid, ...p }).catch(() => {}); throw e; }
    for (const f of (r.files || []).filter(x => !keep.has(String(x._id)))) await store.remove({ colid: s.colid, ...f }).catch(() => {}); return { message: D.todayIndia() > h.duedate ? 'Homework submitted after the due date' : 'Homework submitted' };
  });
}));
router.get('/file/:row/:id', run(async (req, s, res) => { const r = isId(req.params.row) ? await HomeworkStudent.findOne({ _id: req.params.row, colid: s.colid, studentid: s.id }).lean() : null, f = r?.files?.find(x => String(x._id) === req.params.id); if (!f) throw fail('This file was not found. Refresh the page.', 404); const data = await store.get({ colid: s.colid, ...f }); res.set('Content-Type', f.mime || 'application/octet-stream'); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`); res.send(data); }));
module.exports = router;
