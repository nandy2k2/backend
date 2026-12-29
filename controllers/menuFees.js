// Menu Master > Fees type master, Fees entry. Menu Students > Fees collection. Part of /api/v2/onboarding-desk.
const crypto = require('crypto'), User = require('../Models/user'), Program = require('../Models/mprograms'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), Ins = require('../Models/insdetails');
const { FeeHead, FeeEntry } = require('../Models/menufeesds'), R = require('../services/menuFees'), D = require('../services/onboardingDesk'), F = require('../services/feesCollection'), Credit = require('../services/creditLedger'), { locked } = require('../services/ledgerFromStructure'), { semKey } = require('../services/examConductRules');
const { text, key } = D, SAMPLE = 'This is the sample row. Replace it with your own data.', GONE = 'This record was not found. Refresh the page.', count = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`, inr = n => `₹${Number(n || 0).toLocaleString('en-IN')}`;
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, KIND, by }) => {
  const once = async fn => { try { return await fn(); } catch (e) { if (e.code === 11000) throw fail('Someone else saved this just now. Load it again.', 409); throw e; } };

  /* ---------- Fees type master (shared list, save and upload) ---------- */
  KIND.feehead = { page: ['feehead'], Model: FeeHead, word: 'fees head', name: v => v.feeshead, load: async () => ({}), clean: r => R.head(r), dup: 'This fees head is already added', field: 'feeshead',
    hold: async (a, ids) => { const used = await FeeEntry.find({ colid: a.colid, 'rows.headid': { $in: ids } }).select('rows.headid').lean(), hit = ids.find(id => used.some(e => e.rows.some(r => r.headid === id))); if (hit) { const h = await FeeHead.findOne({ _id: hit, colid: a.colid }).lean(); throw fail(`${h?.feeshead || 'A fees head'} has amounts in Fees entry, so it cannot be deleted. Clear the amounts there first.`, 409); } } };

  /* ---------- Fees entry ---------- */
  const headsOf = async colid => (await FeeHead.find({ colid }).lean()).sort((x, y) => R.TYPES.indexOf(x.feetype) - R.TYPES.indexOf(y.feetype) || x.feeshead.localeCompare(y.feeshead, undefined, { numeric: true }));
  // Number of semesters: Program master of that year, then of any year, then the highest semester in use.
  async function termsOf(colid, year, code, years) {
    const own = await Program.find({ colid, programcode: exact(code), noofsemesters: { $gt: 0 } }).select('year noofsemesters').lean(), p = own.find(x => key(x.year) === key(year)) || own.sort((x, y) => text(y.year).localeCompare(text(x.year)))[0]; if (p) return { n: Math.min(20, Math.floor(p.noofsemesters)), from: 'Program master' };
    const n = Math.max(0, ...(years || await yearsOf(colid)).filter(y => key(y.programcode) === key(code)).map(y => Number(semKey(y.semester)) || 0)); return { n: Math.min(20, n), from: n ? 'records' : '' };
  }
  async function target(colid, b, years) {
    const y = years || await yearsOf(colid), e = {}, year = y.find(x => key(x.academicyear) === key(b.academicyear)), p = y.find(x => key(x.academicyear) === key(b.academicyear) && key(x.programcode) === key(b.programcode)), quota = R.oneOf(R.QUOTAS, b.quota);
    if (!text(b.academicyear)) e.academicyear = 'Choose the academic year'; else if (!year) e.academicyear = 'This academic year was not found'; if (!text(b.programcode)) e.program = 'Choose the program'; else if (year && !p) e.program = 'This program was not found for the academic year'; if (!quota) e.quota = 'Choose Regular, Management or Vacant';
    return { errors: e, value: { academicyear: text(p?.academicyear), program: text(p?.program), programcode: text(p?.programcode), quota, uniquekey: [p?.academicyear, p?.programcode, quota].map(key).join('|') } };
  }
  const names = n => Array.from({ length: n }, (_, i) => String(i + 1)), entryOf = (colid, t) => FeeEntry.findOne({ colid, uniquekey: t.uniquekey }).lean();
  require('./menuRegistration')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, by, termsOf });
  router.get('/feeentry/one', may('feeentry'), run(async (req, a) => {
    const t = await target(a.colid, req.query); stop(t.errors); const [heads, terms, old] = await Promise.all([headsOf(a.colid), termsOf(a.colid, t.value.academicyear, t.value.programcode), entryOf(a.colid, t.value)]), n = Math.max(terms.n, old?.semesters.length || 0);
    return { semesters: names(n), from: terms.from, heads: heads.map(h => ({ _id: String(h._id), feeshead: h.feeshead, feetype: h.feetype, applies: h.applies })), amounts: Object.fromEntries((old?.rows || []).map(r => [r.headid, r.amounts])), rev: old?.rev || 0 };
  }));
  router.post('/feeentry/save', may('feeentry'), run(async (req, a) => {
    const b = req.body || {}, t = await target(a.colid, b); stop(t.errors); const old = await entryOf(a.colid, t.value), terms = await termsOf(a.colid, t.value.academicyear, t.value.programcode), n = Math.max(terms.n, old?.semesters.length || 0); if (!n) throw fail('Add the number of semesters of this program in Program master first', 409);
    if ((old?.rev || 0) !== Number(b.rev || 0)) throw fail('Someone else changed these fees. Load them again.', 409); const { rows, errors } = R.entryRows(b.rows, await headsOf(a.colid), n); stop(errors); const set = { ...t.value, semesters: names(n), rows, ...by(a) };
    if (old) { const r = await FeeEntry.updateOne({ _id: old._id, rev: old.rev }, { $set: set, $inc: { rev: 1 } }); if (!r.matchedCount) throw fail('Someone else changed these fees. Load them again.', 409); } else await once(() => FeeEntry.create({ colid: a.colid, ...set })); return { message: `Fees of ${t.value.program}, ${t.value.quota} quota saved` };
  }));
  router.get('/feeentry/list', may('feeentry'), run(async (req, a) => {
    const [heads, rows] = await Promise.all([headsOf(a.colid), FeeEntry.find({ colid: a.colid }).select('-uniquekey -__v').sort({ academicyear: -1, program: 1, quota: 1 }).limit(3000).lean()]), order = new Map(heads.map((h, i) => [String(h._id), i]));
    return { rows: rows.map(({ rows: own, ...e }) => { const lines = own.filter(r => order.has(r.headid)).sort((x, y) => order.get(x.headid) - order.get(y.headid)).map(r => { const h = heads[order.get(r.headid)]; return { feeshead: h.feeshead, feetype: h.feetype, applies: h.applies, amounts: r.amounts, total: R.sum(r.amounts) }; }); return { ...e, lines, totals: e.semesters.map((_, i) => R.sum(lines.map(l => l.amounts[i]))), total: R.sum(lines.map(l => l.total)) }; }) };
  }));
  router.post('/feeentry/delete', may('feeentry'), run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 500) throw fail('Select 1 to 500 records'); const r = await FeeEntry.deleteMany({ _id: { $in: ids.map(oid) }, colid: a.colid }); if (!r.deletedCount) throw fail(GONE, 404); return { message: `${count(r.deletedCount, 'fees entry', 'fees entries')} deleted. Student ledgers are not changed.` }; }));
  // One row for each fees head. An empty amount keeps the present one.
  async function entryUpload(a, raw) {
    const rows = rowsOf(raw), heads = await headsOf(a.colid), years = await yearsOf(a.colid), terms = new Map(), seen = new Map(), out = [];
    for (const r of rows) {
      const t = await target(a.colid, r, years), e = { ...t.errors }, h = heads.find(x => key(x.feeshead) === key(r.feeshead)), code = t.value.uniquekey, amounts = []; if (/^sample\b/i.test(text(r.feeshead))) e.feeshead = SAMPLE; else if (!h) e.feeshead = text(r.feeshead) ? `${text(r.feeshead)} is not in Fees type master` : 'Enter the fees head';
      if (!Object.keys(t.errors).length) { if (!terms.has(code)) terms.set(code, (await termsOf(a.colid, t.value.academicyear, t.value.programcode, years)).n); const n = terms.get(code); if (!n) e.sem = 'Add the number of semesters of this program in Program master first'; for (let i = 0; i < 20; i++) { const v = text(r[`sem${i + 1}`]); if (!v) continue; const x = R.amount(v); if (!(x >= 0 && x <= D.MAX)) e.sem = `Semester ${i + 1}: enter 0 or more`; else if (n && i >= n) e.sem = `This program has ${n} semesters`; else amounts[i] = x; } if (!e.sem && !amounts.some(x => x !== undefined)) e.sem = 'Enter at least one amount'; }
      const k = `${code}|${h?._id}`; if (h && !Object.keys(e).length) { if (seen.has(k)) e.row = `Same as row ${seen.get(k)}`; else seen.set(k, r.rowNumber); } out.push({ r, t: t.value, h, amounts, n: terms.get(code), error: Object.values(e).join('. ') });
    }
    return out;
  }
  const shown = o => ({ rowNumber: o.r.rowNumber, academicyear: o.t.academicyear || text(o.r.academicyear), programcode: o.t.programcode || text(o.r.programcode), quota: o.t.quota || text(o.r.quota), feeshead: o.h?.feeshead || text(o.r.feeshead), total: R.sum(o.amounts.filter(x => x !== undefined)), error: o.error });
  router.post('/feeentry/upload/check', may('feeentry'), run(async (req, a) => ({ rows: (await entryUpload(a, req.body?.rows)).map(shown) })));
  router.post('/feeentry/upload', may('feeentry'), run(async (req, a) => {
    const results = []; for (const o of await entryUpload(a, req.body?.rows)) {
      let { error } = o; if (!error) try { await locked(`${a.colid}|feeentry|${o.t.uniquekey}`, async () => { const old = await entryOf(a.colid, o.t), n = Math.max(o.n, old?.semesters.length || 0), id = String(o.h._id), had = old?.rows.find(r => r.headid === id)?.amounts || [], amounts = names(n).map((_, i) => o.amounts[i] ?? had[i] ?? 0), rows = [...(old?.rows || []).filter(r => r.headid !== id), ...(amounts.some(x => x > 0) ? [{ headid: id, amounts }] : [])], set = { ...o.t, semesters: names(n), rows, ...by(a) };
        if (old) { const r = await FeeEntry.updateOne({ _id: old._id, rev: old.rev }, { $set: set, $inc: { rev: 1 } }); if (!r.matchedCount) throw fail('Someone else changed these fees. Upload this row again.', 409); } else await once(() => FeeEntry.create({ colid: a.colid, ...set })); }); } catch (x) { if (!x.status) console.error('Fees entry upload', x); error = x.status ? x.message : 'Could not be saved. Try again.'; }
      results.push({ ...shown(o), status: error ? 'Failed' : 'Saved', error });
    } return { results };
  }));

  /* ---------- Fees collection ---------- */
  const LIVE = { feetransferretired: { $ne: true }, programtransferid: { $not: /./ } }, PUPIL = 'name regno rollno email phone address gender quota photo institution academicyear admissionyear regulation program programcode semester section Major Minor major minor category feecategory admissionapplicationid status excluded';
  const classQ = q => { const s = { academicyear: text(q?.academicyear), programcode: text(q?.programcode), semester: text(q?.semester) }; if (!s.academicyear || !s.programcode || !s.semester) throw fail('Choose the academic year, program and semester'); return s; }, inClass = s => ({ academicyear: exact(s.academicyear), programcode: exact(s.programcode) }), same = (u, s) => key(u.academicyear) === key(s.academicyear) && key(u.programcode) === key(s.programcode) && semKey(u.semester) === semKey(s.semester);
  const usable = u => (!text(u.regno) || /^na$/i.test(text(u.regno)) ? 'This student has no reg no, so there is no ledger. Add it in the student record first.' : !text(u.email) ? 'This student has no email. Add it in the student record first.' : ''), ledgerOf = async (colid, regno, s) => (await Ledger.find({ colid, regno, ...inClass(s), ...LIVE }).sort({ _id: 1 }).lean()).filter(r => semKey(r.semester) === semKey(s.semester));
  // The students of the class, and those who have moved on but still have a ledger for this semester.
  router.get('/feepay/students', may('feepay'), run(async (req, a) => {
    const s = classQ(req.query), [now, led] = await Promise.all([User.find({ colid: a.colid, role: /^\s*student\s*$/i, status: { $ne: 0 }, excluded: { $ne: 'Yes' }, ...inClass(s) }).select('name regno rollno section academicyear programcode semester').limit(10000).lean(), Ledger.aggregate([{ $match: { colid: a.colid, ...inClass(s), ...LIVE } }, { $group: { _id: { r: '$regno', s: '$semester' }, balance: { $sum: '$balance' } } }])]);
    const due = new Map(); for (const l of led) if (semKey(l._id.s) === semKey(s.semester)) due.set(key(l._id.r), (due.get(key(l._id.r)) || 0) + (l.balance || 0)); const here = now.filter(u => semKey(u.semester) === semKey(s.semester)), got = new Set(here.map(u => key(u.regno))), gone = [...due].filter(([r, b]) => b > 0 && r && r !== 'na' && !got.has(r)).map(([r]) => r);
    const old = gone.length ? await User.find({ colid: a.colid, role: /^\s*student\s*$/i, regno: { $in: gone.slice(0, 2000).map(exact) } }).select('name regno rollno section').lean() : []; return { rows: [...here.map(u => ({ ...u, moved: false })), ...old.map(u => ({ ...u, moved: true }))].map(u => ({ _id: String(u._id), name: text(u.name), regno: text(u.regno), rollno: text(u.rollno), section: u.moved ? 'Moved to another class' : text(u.section) })).sort((x, y) => x.name.localeCompare(y.name)) };
  }));
  async function context(a, student, s, opt) {
    const [entries, heads, ledger] = await Promise.all([FeeEntry.find({ colid: a.colid, ...inClass(s) }).lean(), FeeHead.find({ colid: a.colid }).lean(), ledgerOf(a.colid, student.regno, s)]); return { ledger, plan: R.plan({ student, semester: s.semester, entries, heads, ledger, inclass: same(student, s), ...opt }) };
  }
  const lockOf = (a, u, s) => `${a.colid}|${key(u.regno)}|${key(s.academicyear)}|${key(s.programcode)}|${key(s.semester)}`;
  // Adds the missing fees of Fees entry to the ledger. Only the usual ledger fields are filled. Under a lock, so two screens cannot add them twice.
  const ensure = (a, u, s, opt) => locked(lockOf(a, u, s), async () => {
    const x = await context(a, u, s, opt); if (!x.plan.create.length) return { ...x, created: 0 }; const today = F.toDate(D.todayIndia()), scope = { academicyear: text(u.academicyear), programcode: text(u.programcode), semester: text(u.semester) };
    await Ledger.insertMany(x.plan.create.map(f => ({ ...F.ledgerRow({ ...u, colid: a.colid }, { _id: R.feeId(x.plan.quota, f.id), feegroup: 'Semester fees', feeeitem: f.feeshead, amount: f.amount, feecategory: x.plan.quota, feetype: f.feetype }, scope, today, a), program: text(u.program), comments: 'Fees entry' }))); const now = await context(a, u, s, opt); return { ...now, created: x.plan.create.length };
  });
  const pupil = async (a, id) => { const u = await User.findOne({ _id: oid(text(id)), colid: a.colid, role: /^\s*student\s*$/i, status: { $ne: 0 }, excluded: { $ne: 'Yes' } }).select(PUPIL).lean(); if (!u) throw fail('This student was not found or is not active', 404); const bad = usable(u); if (bad) throw fail(bad, 409); return u; };
  const optOf = b => ({ quota: text(b.quota), confirm: b.confirm === true, add: list(b.add).map(text) });
  router.post('/feepay/load', may('feepay'), run(async (req, a) => {
    const b = req.body || {}, s = classQ(b), u = await pupil(a, b.studentid), { ledger, plan: p, created } = await ensure(a, u, s, optOf(b)), rest = (await Ledger.find({ colid: a.colid, regno: u.regno, ...LIVE, balance: { $gt: 0 } }).select('academicyear programcode semester balance').lean()).filter(r => !same(r, s));
    return { created, due: R.dueOf(ledger), elsewhere: R.sum(rest.map(r => r.balance)), quota: p.quota, choices: p.choices, optional: p.optional, ask: p.ask, note: p.note, waiting: p.waiting || [], others: p.others || null, nogender: p.nogender,
      student: { _id: String(u._id), name: text(u.name), regno: text(u.regno), rollno: text(u.rollno), section: text(u.section), gender: text(u.gender), quota: text(u.quota), phone: text(u.phone), photo: text(u.photo), semester: text(u.semester), academicyear: text(u.academicyear) },
      rows: ledger.map(r => ({ _id: String(r._id), feeitem: text(r.feeitem), feetype: text(r.feetype), feecategory: text(r.feecategory), amount: Number(r.amount) || 0, paid: Number(r.paid) || 0, concession: Number(r.concession) || 0, balance: Number(r.balance) || 0, ours: R.isOurs(r) })) };
  }));
  // The receipt, the ledger rows and their history are saved together or not at all.
  async function pay(a, u, s, v, txid) {
    const ledger = await ledgerOf(a.colid, u.regno, s), again = R.payment({ ...v }, R.dueOf(ledger)); stop(again.errors); const actor = { colid: a.colid, email: a.email, name: a.name || a.email }, note = R.details(v), at = F.toDate(v.date);
    const out = await Credit.tx(session => Credit.settle(session, { colid: a.colid, student: u, items: R.split(ledger, v.amount), creditP: 0, actor, txid, pay: { paymode: v.mode, field: R.MODES[v.mode], cleared: true, action: 'Fees collection', paiddate: at, reference: v.chequeno, chequenumber: v.mode === 'Cheque' ? v.chequeno : '', paydetails: note || v.mode, remarks: 'Fees collection' } })); await Credit.afterLedger(out.changed); return out.money;
  }
  // A short number made from the request, so the same request always has the same number.
  const PREFIX = colid => `MSF-${colid}-`, numberOf = (colid, id) => `${PREFIX(colid)}${crypto.createHash('sha256').update(id).digest('hex').slice(0, 12).toUpperCase()}`, twice = (a, u, v) => v.mode === 'Cheque' && Receipt.exists({ colid: a.colid, regno: u.regno, chequenumber: v.chequeno, paydetails: exact(R.details(v)), totalpaid: v.amount, cancelled: { $ne: true } });
  const SAME = 'This cheque and amount is already collected from this student';
  router.post('/feepay/save', may('feepay'), run(async (req, a) => {
    const b = req.body || {}, s = classQ(b), u = await pupil(a, b.studentid); if (!/^[a-z0-9-]{16,40}$/i.test(text(b.requestid))) throw fail('Load the student again'); const txid = numberOf(a.colid, `${u._id}|${text(b.requestid).toLowerCase()}`), answer = r => ({ message: `${inr(r.amount)} received from ${u.name}. Receipt ${r.receiptno || r.transactionid}`, transactionid: r.transactionid });
    // One payment at a time for a student, so the same click sent twice gives the same receipt.
    return locked(`${a.colid}|feepay|${key(u.regno)}`, async () => {
      const old = await Receipt.findOne({ colid: a.colid, transactionid: txid }).lean(); if (old) return answer({ amount: old.totalpaid, receiptno: old.receiptno, transactionid: txid });
      const { value, errors } = R.payment(b, R.dueOf(await ledgerOf(a.colid, u.regno, s))); stop(errors); if (await twice(a, u, value)) throw fail(SAME, 409, { chequeno: SAME }); return answer(await pay(a, u, s, value, txid));
    });
  }));
  const range = q => { const from = D.day(q.from), to = D.day(q.to); if (!from || !to) throw fail('Choose the from and to dates'); if (to < from) throw fail('To date is before the from date'); return { $gte: F.toDate(from), $lt: new Date(+F.toDate(to) + 864e5) }; };
  router.get('/feepay/list', may('feepay'), run(async (req, a) => {
    const rows = await Receipt.find({ colid: a.colid, transactionid: new RegExp(`^${PREFIX(a.colid)}`), paiddate: range(req.query) }).select('transactionid receiptno paiddate student regno academicyear program programcode semester paymode paydetails totalpaid collectedbyname cancelled items.feeitem').sort({ _id: -1 }).limit(10001).lean();
    return { rows: rows.slice(0, 10000).map(({ items, ...r }) => ({ ...r, _id: String(r._id), number: r.receiptno || r.transactionid, date: new Date(r.paiddate).toISOString().slice(0, 10), items: [...new Set(list(items).map(i => text(i.feeitem)))].join(', '), cancelled: !!r.cancelled })), more: rows.length > 10000 };
  }));
  router.get('/feepay/receipt/:id', may('feepay'), run(async (req, a) => {
    if (!text(req.params.id).startsWith(PREFIX(a.colid))) throw fail(GONE, 404); const [receipt, institution, note, settings] = await Promise.all([Receipt.findOne({ colid: a.colid, transactionid: text(req.params.id) }).lean(), Ins.findOne({ colid: a.colid }).select('institutionname logolink address').lean(), require('../Models/feesreceiptnoteds').findOne({ colid: a.colid, isactive: 'Yes', note: { $ne: '' } }).sort({ updatedAt: -1 }).lean(), require('../services/feeReceiptSettings').forReceipt(a.colid)]);
    if (!receipt) throw fail(GONE, 404); return { data: { receipt: await require('../services/feeReceiptSettings').withYear(a.colid, settings, receipt), institution: institution || {}, note: note?.note || '', settings } };
  }));
  // Excel: one row for each payment. The check changes nothing; dues are followed from row to row.
  async function payUpload(a, raw) {
    const rows = rowsOf(raw), regs = [...new Set(rows.map(r => text(r.regno)).filter(Boolean))], users = await User.find({ colid: a.colid, role: /^\s*student\s*$/i, status: { $ne: 0 }, excluded: { $ne: 'Yes' }, regno: { $in: regs.map(exact) } }).select(PUPIL).lean(), left = new Map(), seen = new Map(), out = [];
    for (const r of rows) {
      const hit = users.filter(u => key(u.regno) === key(r.regno)), u = hit[0], e = []; let v = null, s = null, opt = null;
      if (!text(r.regno)) e.push('Enter the reg no'); else if (/^sample/i.test(text(r.regno))) e.push(SAMPLE); else if (!u) e.push('No active student has this reg no'); else if (hit.length > 1) e.push('More than one student has this reg no'); else if (usable(u)) e.push(usable(u));
      else {
        s = { academicyear: text(r.academicyear) || text(u.academicyear), programcode: text(u.programcode), semester: text(r.semester) || text(u.semester) }; opt = { quota: text(r.quota), confirm: false, add: [] }; if (opt.quota && !R.oneOf(R.QUOTAS, opt.quota)) e.push('Quota must be Regular, Management or Vacant');
        const k = lockOf(a, u, { ...s, semester: semKey(s.semester) }), x = await context(a, u, s, opt), p = x.plan; if (!left.has(k)) left.set(k, R.sum([R.dueOf(x.ledger), ...p.create.map(f => f.amount)]));
        if (p.ask === 'quota') e.push('Enter the fees quota: Regular, Management or Vacant'); else if (p.ask === 'other') e.push('This semester already has fees from another fees page. Open the student in Fees collection first.');
        const c = R.payment(r, left.get(k)); v = c.value; e.push(...Object.values(c.errors)); if (!e.length) { const d = [k, v.amount, v.date, v.mode, v.chequeno].join('|'); if (seen.has(d)) e.push(`Same as row ${seen.get(d)}`); else if (await twice(a, u, v)) e.push(SAME); else { seen.set(d, r.rowNumber); left.set(k, R.sum([left.get(k), -v.amount])); } }
      }
      out.push({ u, s, v, opt, view: { rowNumber: r.rowNumber, regno: text(r.regno), name: text(u?.name), semester: s?.semester || text(r.semester), amount: Number.isFinite(v?.amount) ? v.amount : text(r.amount), mode: v?.mode || text(r.mode), date: v?.date || text(r.date), error: e.join('. ') } });
    }
    return out;
  }
  router.post('/feepay/upload/check', may('feepay'), run(async (req, a) => ({ rows: (await payUpload(a, req.body?.rows)).map(o => o.view) })));
  router.post('/feepay/upload', may('feepay'), run(async (req, a) => {
    const results = []; for (const o of await payUpload(a, req.body?.rows)) { let { error } = o.view, receipt = ''; if (!error) try { await ensure(a, o.u, o.s, o.opt); const m = await pay(a, o.u, o.s, o.v, numberOf(a.colid, crypto.randomUUID())); receipt = m.receiptno || m.transactionid; } catch (x) { if (!x.status) console.error('Fees collection upload', x); error = x.status ? x.message : 'Could not be saved. Try again.'; } results.push({ ...o.view, receipt, status: error ? 'Failed' : 'Saved', error }); } return { results };
  }));
};
