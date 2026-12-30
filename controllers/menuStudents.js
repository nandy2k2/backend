// Menu Students: Student profile, Extra fees payment and Daily Sessions. Part of /api/v2/onboarding-desk, which checks the login.
const User = require('../Models/user'), Fees = require('../Models/fees'), Receipt = require('../Models/counterfee2transactionds'), { Session } = require('../Models/onboardingdeskds');
const S = require('../services/studentRecord'), M = require('../services/onboardingMentoring'), Misc = require('../services/miscFees'), Report = require('../services/feesDeskReport'), Credit = require('../services/creditLedger'), masters = require('../services/studentMasters'), quotas = require('../services/quotaMaster'), { locked } = require('../services/ledgerFromStructure');
const { text, key, semKey } = M, GONE = 'This record was not found. Refresh the page.', inr = n => `₹${Number(n || 0).toLocaleString('en-IN')}`;
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, people, one, KIND, by }) => {
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, ROLE = { role: /^\s*student\s*$/i }, HERE = { ...ROLE, excluded: { $ne: 'Yes' }, status: { $ne: 0 } };
  const SELECT = [...S.FIELDS.keys(), 'birthdate', 'photo'].join(' '), photoOf = u => (/^https?:/i.test(u.photo || '') ? u.photo : '');
  const who = (x, regno) => { const l = x.byRegno.get(key(regno)) || []; return !text(regno) ? 'Enter the Reg no' : l.length > 1 ? 'More than one student has this Reg no' : l.length ? '' : `${text(regno)} is not a student`; };
  const uploader = async (rows, write) => { const results = []; for (const r of rows) { let { error } = r, more = {}; if (!error) try { more = await write(r) || {}; } catch (e) { if (!e.status && e.code !== 11000) console.error('Menu Students upload', e); error = e.status ? e.message : e.code === 11000 ? 'This is already added' : 'Could not be saved. Try again.'; } results.push({ ...r.view, ...more, status: error ? 'Failed' : 'Saved', error }); } return { results }; };

  /* ---------- Student profile ---------- */
  const listsOf = async colid => { const [m, names, own, used] = await Promise.all([masters.load(colid), quotas.names(colid), Fees.distinct('feecategory', { colid }), User.distinct('feecategory', { colid, ...ROLE })]); return { ...m, quotas: names, feecategories: masters.uniq([...own, ...used]) }; };
  const classQ = q => { const s = { academicyear: text(q.academicyear), programcode: text(q.programcode), semester: text(q.semester) }; if (!s.academicyear || !s.programcode || !s.semester) throw fail('Choose the academic year, program and semester'); return s; };
  const pupil = async (a, id) => { const u = await User.findOne({ colid: a.colid, ...ROLE, _id: oid(id) }).select(`${SELECT} customFields documents`).lean(); if (!u) throw fail('This student was not found. Refresh the page.', 404); return u; };
  router.get('/profile/students', may('profile'), run(async (req, a) => {
    const s = classQ(req.query), rows = (await User.find({ colid: a.colid, ...HERE, academicyear: exact(s.academicyear), programcode: exact(s.programcode) }).select('name regno rollno gender phone email category quota semester section address fathername fathermobile aadhar dob birthdate photo').sort({ name: 1 }).limit(10000).lean()).filter(u => semKey(u.semester) === semKey(s.semester));
    return { rows: rows.map(u => ({ _id: String(u._id), ...Object.fromEntries(['name', 'regno', 'rollno', 'gender', 'email', 'category', 'quota'].map(f => [f, text(u[f])])), mobile: text(u.phone), section: S.none(u.section) ? '' : text(u.section), photo: photoOf(u), missing: S.missing(u) })) };
  }));
  const SECRET = /password|secret|token|otp|authenticator|apikey/i;
  router.get('/profile/one/:id', may('profile'), run(async (req, a) => {
    const [u, lists] = await Promise.all([pupil(a, req.params.id), listsOf(a.colid)]), extra = Object.entries(u.customFields || {}).filter(([k, v]) => !SECRET.test(k) && ['string', 'number', 'boolean'].includes(typeof v) && String(v).trim()).slice(0, 200).map(([k, v]) => [k, String(v)]);
    return { _id: String(u._id), name: text(u.name), regno: text(u.regno), photo: photoOf(u), missing: S.missing(u), groups: S.profile(u, lists), programs: lists.programs, sections: lists.sections, extra, documents: list(u.documents).map(d => ({ name: text(d.name) || text(d.filename), filename: text(d.filename) })) };
  }));
  // Aadhaar and ABC ID belong to one student; a roll no belongs to one student of a class.
  async function taken(a, u, r) {
    for (const f of S.EDIT) if (f.unique && r.set[f.key]) { const o = await User.findOne({ colid: a.colid, ...ROLE, _id: { $ne: u._id }, [f.key]: r.set[f.key] }).select('name regno').lean(); if (o) r.errors[f.key] = `This belongs to ${text(o.name)} (${text(o.regno)})`; }
    const now = { ...u, ...r.set }; if (['rollno', 'academicyear', 'program', 'semester', 'section'].some(k => k in r.set) && !S.none(now.rollno)) {
      const same = (await User.find({ colid: a.colid, ...HERE, _id: { $ne: u._id }, rollno: exact(now.rollno), academicyear: exact(now.academicyear), programcode: exact(now.programcode) }).select('name regno semester section').lean()).find(o => semKey(o.semester) === semKey(now.semester) && (S.none(o.section) ? '' : key(o.section)) === (S.none(now.section) ? '' : key(now.section)));
      if (same) r.errors.rollno = `Roll no ${text(now.rollno)} is already given to ${text(same.name)} (${text(same.regno)}) in this class`;
    }
    return r;
  }
  const store = (a, u, r) => (r.changed.length ? User.updateOne({ _id: u._id, colid: a.colid }, { ...(Object.keys(r.set).length ? { $set: r.set } : {}), ...(Object.keys(r.unset).length ? { $unset: r.unset } : {}) }, { runValidators: true }) : null);
  const change = (a, id, values, lists, keep) => locked(`${a.colid}|studentprofile`, async () => { const u = await pupil(a, id), r = await taken(a, u, S.changes(values, u, lists, keep)); stop(r.errors); await store(a, u, r); return { u, r }; });
  router.post('/profile/save', may('profile'), run(async (req, a) => {
    const { u, r } = await change(a, req.body?.id, req.body?.values, await listsOf(a.colid)); return { message: r.changed.length ? `${count(r.changed.length, 'detail')} of ${text(r.set.name || u.name)} saved` : 'Nothing was changed', moved: r.moved };
  }));
  async function profileRows(a, raw) {
    const rows = rowsOf(raw), [x, lists] = await Promise.all([people(a.colid, rows), listsOf(a.colid)]), full = new Map((await User.find({ colid: a.colid, _id: { $in: [...x.byId.keys()] } }).select(SELECT).lean()).map(u => [String(u._id), u])), seen = new Map(), fresh = new Map(), out = [];
    for (const row of rows) {
      const { rowNumber, regno, ...v } = row, s = one(x.byRegno, regno), u = s && full.get(String(s._id)), e = [who(x, regno)].filter(Boolean); let changed = '';
      if (u) {
        const r = await taken(a, u, S.changes(v, u, lists, true)), now = { ...u, ...r.set }; e.push(...Object.entries(r.errors).map(([k, t]) => `${S.FIELDS.get(k)?.label || k}: ${t}`)); changed = r.changed.join(', '); if (!changed && !e.length) e.push('Nothing to change');
        if (seen.has(String(u._id))) e.push(`Same student as row ${seen.get(String(u._id))}`); else seen.set(String(u._id), rowNumber);
        for (const [k, word] of [[r.set.aadhar && `a|${r.set.aadhar}`, 'Aadhaar number'], [r.set.abcid && `b|${r.set.abcid}`, 'ABC ID'], [r.set.rollno && `r|${[now.academicyear, now.programcode, semKey(now.semester), S.none(now.section) ? '' : now.section, now.rollno].map(key).join('|')}`, 'Roll no']]) if (k) { if (fresh.has(k)) e.push(`${word} is the same as in row ${fresh.get(k)}`); else fresh.set(k, rowNumber); }
      }
      out.push({ id: u && String(u._id), values: v, lists, error: e.join('. '), view: { rowNumber, regno: text(regno), name: text(s?.name), changes: changed } });
    } return out;
  }
  router.post('/profile/upload/check', may('profile'), run(async (req, a) => ({ rows: (await profileRows(a, req.body?.rows)).map(r => ({ ...r.view, error: r.error })) })));
  router.post('/profile/upload', may('profile'), run(async (req, a) => uploader(await profileRows(a, req.body?.rows), async r => { await change(a, r.id, r.values, r.lists, true); })));

  /* ---------- Extra fees payment: the same receipts and ledger entries as Miscellaneous fees in Fees dashboard admin ---------- */
  const extra = may('extra'), actorOf = a => ({ ...a, email: a.email, name: a.name || a.email });
  // Those rules keep their field messages in extra.errors.
  const plain = async fn => { try { return await fn(); } catch (e) { if (e.status && !e.errors && e.extra?.errors) e.errors = e.extra.errors; throw e; } };
  const range = q => { const from = M.day(q.from), to = M.day(q.to); if (!from || !to) throw fail('Choose the from and to dates'); if (to < from) throw fail('To date is before the from date'); return { $gte: new Date(`${from}T00:00:00.000Z`), $lte: new Date(`${to}T23:59:59.999Z`) }; };
  const base = colid => ({ colid, ...Report.CONF.misc.base });
  router.get('/extra/options', extra, run(async (req, a) => { const [o, m, cats] = await Promise.all([Misc.options(a.colid), masters.load(a.colid), Fees.distinct('feecategory', { colid: a.colid })]); return { ...o, semesters: m.semesters, feecategories: masters.uniq([...o.saved.map(s => s.feecategory), ...cats]), modes: Credit.MODES }; }));
  router.post('/extra/save', extra, run(async (req, a) => { const r = await plain(() => Misc.collect(actorOf(a), req.body || {})); return { message: `${r.pendingcheque ? `Cheque of ${inr(r.totalpaid)}` : inr(r.totalpaid)} received from ${r.student}. Receipt ${r.receiptno || r.transactionid}${r.pendingcheque ? '. The student ledger changes after the cheque is realised.' : ''}`, transactionid: r.transactionid, regno: r.regno }; }));
  router.get('/extra/list', extra, run(async (req, a) => {
    const rows = await Receipt.find({ $and: [base(a.colid), { paiddate: range(req.query) }] }).select('transactionid receiptno misctype paiddate student regno phone academicyear programcode semester paymode referenceNumber chequenumber remarks totalpaid collectedbyname cancelled items.feeitem').sort({ paiddate: -1, _id: -1 }).limit(10001).lean();
    return { rows: rows.slice(0, 10000).map(({ items, ...r }) => ({ ...r, _id: String(r._id), number: r.receiptno || r.transactionid, date: new Date(r.paiddate).toISOString().slice(0, 10), from: r.misctype === 'Non student' ? 'Non student' : 'Student', reference: r.referenceNumber || r.chequenumber || '', programcode: S.none(r.programcode) ? '' : r.programcode, semester: S.none(r.semester) ? '' : r.semester, items: [...new Set(list(items).map(i => text(i.feeitem)))].join(', '), cancelled: !!r.cancelled })), more: rows.length > 10000 };
  }));
  router.get('/extra/receipt/:id', extra, run(async (req, a) => { const id = text(req.params.id); if (!await Receipt.exists({ $and: [base(a.colid), { transactionid: id }] }) && !await require('../Models/chequefeespaymentds').exists({ colid: a.colid, transactionid: id, source: 'Miscellaneous fees' })) throw fail(GONE, 404); return { data: await require('./counterQrPayment').receiptOf(a.colid, id) }; }));
  const SAMPLE = /^(sample|second) person$/i;
  // Dates in the file may be 01-12-2026, 01/12/2026 or a date cell.
  async function extraRows(a, raw, outsider) {
    const rows = rowsOf(raw).map(r => ({ ...r, datepaid: M.day(r.datepaid) || text(r.datepaid), chequedate: M.day(r.chequedate) || text(r.chequedate) }));
    return (await Misc.checkUpload(a.colid, rows, outsider)).map(({ data, ...r }) => ({ data, error: outsider && SAMPLE.test(text(r.name)) ? 'This is the sample row. Replace it with your own data.' : r.error || '', view: { rowNumber: r.rowNumber, regno: r.regno, name: r.name, phone: r.phone, feeitem: r.feeitem, amount: r.amount, datepaid: r.datepaid, paymode: r.paymode, reference: r.reference } }));
  }
  const side = v => { if (!['students', 'nonstudents'].includes(v)) throw fail('Not found', 404); return v === 'nonstudents'; };
  router.post('/extra/:who/upload/check', extra, run(async (req, a) => ({ rows: (await extraRows(a, req.body?.rows, side(req.params.who))).map(r => ({ ...r.view, error: r.error })) })));
  router.post('/extra/:who/upload', extra, run(async (req, a) => uploader(await extraRows(a, req.body?.rows, side(req.params.who)), async r => { const x = await plain(() => Misc.collect(actorOf(a), r.data)); return { regno: x.regno, receipt: x.receiptno || x.transactionid }; })));

  /* ---------- Daily Sessions: shared list, save, delete and upload ---------- */
  const show = d => d.split('-').reverse().join('-');
  const overlap = async (a, v, id) => { const hit = await Session.findOne({ colid: a.colid, studentid: v.studentid, startdate: { $lte: v.enddate }, enddate: { $gte: v.startdate }, ...(id ? { _id: { $ne: id } } : {}) }).lean(); return hit ? `${hit.student} already has a session from ${show(hit.startdate)} to ${show(hit.enddate)}` : ''; };
  KIND.session = {
    page: ['session'], Model: Session, word: 'session', name: v => v.student, load: (a, rows) => people(a.colid, rows), clean: (r, x, old) => S.session(r, r.studentid ? x.byId.get(text(r.studentid)) : one(x.byRegno, r.regno), old),
    overlap: async (a, v, rows) => { const t = rows.find(b => b.v.studentid === v.studentid && b.v.startdate <= v.enddate && b.v.enddate >= v.startdate); return t ? `The dates overlap with row ${t.row}` : overlap(a, v); },
    write: (a, v, old) => locked(`${a.colid}|dailysession`, async () => { const bad = await overlap(a, v, old?._id); if (bad) throw fail(bad, 409, { startdate: bad }); return old ? Session.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...v, ...by(a) } }) : Session.create({ colid: a.colid, ...v, ...by(a) }); })
  };
};
