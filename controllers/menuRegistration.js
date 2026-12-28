// Menu Students > Registration: adds the student and the semester's ledger together. Part of /api/v2/onboarding-desk.
const mongoose = require('mongoose'), User = require('../Models/user'), Program = require('../Models/mprograms'), Fees = require('../Models/fees'), Ledger = require('../Models/ledgerstud'), Reg = require('../Models/menuregistrationds'), { Counter } = require('../Models/onboardingdeskds'), { FeeHead, FeeEntry } = require('../Models/menufeesds');
const N = require('../services/menuRegistration'), F = require('../services/menuFees'), D = require('../services/onboardingDesk'), C = require('../services/feesCollection'), Credit = require('../services/creditLedger'), masters = require('../services/studentMasters'), { newPassword } = require('../services/onboardingRules'), { locked, setupFor } = require('../services/ledgerFromStructure');
const { text, key } = D, { semKey } = N, SECTION = 'NA', inr = n => `₹${Number(n || 0).toLocaleString('en-IN')}`;
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, by, termsOf }) => {
  const page = may('register');
  // Everything that decides the class: years with their programs, and the spelling of semesters.
  const load = async colid => { const [years, m] = await Promise.all([yearsOf(colid), masters.load(colid)]); return { years, m, terms: new Map(), money: new Map() }; };
  const programOf = (x, year, code) => x.years.find(y => key(y.academicyear) === key(year) && key(y.programcode) === key(code));
  const configOf = (colid, year, code) => Fees.find({ colid, academicyear: exact(year), programcode: exact(code) }).lean();
  // Semester 1 to the number in Program master, and those already in use. The spelling already in use is kept.
  async function semestersOf(colid, x, p) {
    const k = `${key(p.academicyear)}|${key(p.programcode)}`; if (x.terms.has(k)) return x.terms.get(k);
    const [t, config, own] = await Promise.all([termsOf(colid, p.academicyear, p.programcode, x.years), configOf(colid, p.academicyear, p.programcode), Program.find({ colid, programcode: exact(p.programcode) }).select('year semestertype department institution').lean()]), of = x.years.filter(y => key(y.programcode) === key(p.programcode)), seen = new Map();
    const put = s => { const v = text(s), n = semKey(v); if (v && !/^na$/i.test(v) && !seen.has(n)) seen.set(n, v); };
    of.filter(y => key(y.academicyear) === key(p.academicyear)).forEach(y => put(y.semester)); config.forEach(f => put(f.semester)); of.forEach(y => put(y.semester)); for (let i = 1; i <= t.n; i++) put(x.m.semesters.find(s => semKey(s) === String(i)) || String(i));
    const info = own.find(o => key(o.year) === key(p.academicyear)) || own[0] || {}, out = { semesters: [...seen.values()].sort((a, b) => semKey(a).localeCompare(semKey(b), undefined, { numeric: true })), config, info, basis: { Annual: 'Year wise', Trimester: 'Trimester wise' }[info.semestertype] || 'Semester wise' }; x.terms.set(k, out); return out;
  }
  async function classOf(colid, x, b) {
    const e = {}, year = x.years.find(y => key(y.academicyear) === key(b.academicyear)), enroll = x.years.find(y => key(y.academicyear) === key(b.admissionyear)), p = year && programOf(x, b.academicyear, b.programcode); let semester = '', t = null;
    if (!text(b.academicyear)) e.academicyear = 'Choose the A/C year'; else if (!year) e.academicyear = 'This A/C year was not found'; if (!text(b.admissionyear)) e.admissionyear = 'Choose the enroll year'; else if (!enroll) e.admissionyear = 'This enroll year was not found'; else if (year && N.yearError(b.admissionyear, b.academicyear)) e.admissionyear = N.yearError(b.admissionyear, b.academicyear);
    if (!text(b.programcode)) e.program = 'Choose the program'; else if (year && !p) e.program = 'This program was not found for the A/C year';
    if (p) { t = await semestersOf(colid, x, p); semester = t.semesters.find(s => semKey(s) === semKey(b.semester)) || ''; } if (!text(b.semester)) e.semester = 'Choose the semester'; else if (p && !semester) e.semester = `Semester ${text(b.semester)} was not found for this program`;
    return { errors: e, t, value: { admissionyear: text(enroll?.academicyear), academicyear: text(p?.academicyear), program: text(p?.program), programcode: text(p?.programcode), semester } };
  }
  async function feesOf(colid, x, c, who) {
    const k = `${key(c.value.academicyear)}|${key(c.value.programcode)}`; if (!x.money.has(k)) x.money.set(k, await Promise.all([FeeEntry.find({ colid, academicyear: exact(c.value.academicyear), programcode: exact(c.value.programcode) }).lean(), FeeHead.find({ colid }).lean()]));
    const [entries, heads] = x.money.get(k), config = c.t.config.filter(f => semKey(f.semester) === semKey(c.value.semester)); return { types: N.feeTypes({ semester: c.value.semester, ...who, entries, heads, config }), config };
  }
  router.get('/register/class', page, run(async (req, a) => { const x = await load(a.colid), p = programOf(x, req.query.academicyear, req.query.programcode); if (!p) throw fail('Choose the A/C year and program'); const t = await semestersOf(a.colid, x, p); return { semesters: t.semesters, basis: t.basis }; }));
  router.get('/register/fees', page, run(async (req, a) => {
    const q = req.query, x = await load(a.colid), c = await classOf(a.colid, x, { ...q, admissionyear: q.academicyear }); stop(c.errors); const { types } = await feesOf(a.colid, x, c, { gender: text(q.gender), feecategory: text(q.feecategory), regulation: text(q.regulation) }); return { types };
  }));

  const STUDENT = { role: /^\s*student\s*$/i }, FIELD = { feecategory: 'fees category', regulation: 'regulation' };
  // The same name and mobile is the same student. Only the same mobile can be a brother or sister, so it needs a yes.
  async function twins(colid, v) {
    const same = v.phone ? await User.find({ colid, ...STUDENT, phone: new RegExp(`${v.phone}\\s*$`) }).select('name regno').limit(20).lean() : [], hit = same.find(s => key(s.name) === key(v.name)); return { hit, family: hit ? null : same[0] };
  }
  async function taken(colid, v) {
    const e = {}; if (v.regno && await User.exists({ colid, regno: exact(v.regno) })) e.regno = 'This reg no is already used'; if (v.email && await User.exists({ email: v.email }).collation({ locale: 'en', strength: 2 })) e.email = 'This email is already used by another login'; return e;
  }
  // Checks one registration completely, without saving anything.
  async function check(colid, x, b) {
    const s = N.student(b), c = await classOf(colid, x, b), e = { ...c.errors, ...s.errors }, v = { ...s.value, ...c.value }, out = { v, errors: e, info: c.t?.info || {}, fees: [], total: 0, config: [] }, clear = f => !e[f];
    if (clear('name') && clear('phone')) { const t = await twins(colid, v); if (t.hit) e.phone = `${t.hit.name} is already registered with this mobile. Reg no ${text(t.hit.regno)}.`; else out.family = t.family; } if (clear('regno') && clear('email')) Object.assign(e, await taken(colid, v));
    if (Object.keys(c.errors).length) { if (!text(b.feetype)) e.feetype = 'Choose the fee type'; return out; }
    const { types, config } = await feesOf(colid, x, c, v), t = types.find(o => key(o.type) === key(b.feetype)); out.config = config; if (!t) { e.feetype = text(b.feetype) ? `${text(b.feetype)} is not a fee type of this class` : 'Choose the fee type'; return out; }
    v.feetype = t.type; out.source = t.source; if (t.asks.length) for (const k of t.asks) e[k.field] = `Choose the ${FIELD[k.field]}`; else if (t.problem) e.feetype = t.problem; const extra = list(b.add).map(text), words = text(b.optional).split(/[,;]/).map(key).filter(Boolean), add = t.fees.filter(f => f.optional && (extra.includes(f.id) || words.includes(key(f.feeitem)))).map(f => f.id);
    const lost = words.find(w => !t.fees.some(f => key(f.feeitem) === w)); if (lost) e.optional = `"${lost}" is not a fee of this class`; if (extra.some(id => !add.includes(id))) e.feetype = 'The fees changed. Check them again.'; out.fees = N.chosen(t, add); out.total = F.sum(out.fees.map(f => f.amount)); return out;
  }
  async function nextRegno(colid, v) {
    const p = N.prefixOf(v.admissionyear, v.programcode), name = `register-${p}`, [c, used] = await Promise.all([Counter.findOne({ colid, name }).lean(), User.find({ colid, regno: new RegExp(`^${p}\\d{4,6}$`, 'i') }).select('regno').lean()]), n = Math.max(c?.n || 0, ...used.map(u => Number(text(u.regno).slice(p.length)))) + 1;
    await Counter.updateOne({ colid, name }, { $set: { n } }, { upsert: true }); return `${p}${String(n).padStart(4, '0')}`;
  }
  // The student, the ledger and the registration are saved together or not at all. One at a time, so a reg no is never given twice.
  const save = (a, x, b, requestid) => locked(`${a.colid}|register`, async () => {
    const old = await Reg.findOne({ colid: a.colid, requestid }).lean(); if (old) return old;
    const r = await check(a.colid, x, b), { v } = r; stop(r.errors); if (r.family && b.family !== true) { const m = `${r.family.name} (${text(r.family.regno)}) has the same mobile`; throw fail(m, 409, { same: m }); }
    if (!r.fees.length && b.nofees !== true) { const m = 'There are no fees for this class and fee type'; throw fail(m, 409, { nofees: m }); } if (b.total !== undefined && Math.round(Number(b.total) * 100) !== Math.round(r.total * 100)) { const m = `The fees have changed. The total is now ${inr(r.total)}. Check it and register again.`; throw fail(m, 409, { total: m }); }
    const regno = v.regno || await nextRegno(a.colid, v), email = v.email || `${regno}.${a.colid}`.toLowerCase(); if (!v.email && await User.exists({ email })) throw fail('A login for this reg no already exists. Enter a reg no or email yourself.', 409, { regno: 'Enter another reg no' });
    const person = { colid: a.colid, role: 'Student', name: v.name, phone: v.phone, email, user: email, regno, password: newPassword(), gender: v.gender, city: v.city, address: v.address, fathermobile: v.fathermobile, mothermobile: v.mothermobile, admissionyear: v.admissionyear, academicyear: v.academicyear, program: v.program, programcode: v.programcode, semester: v.semester, section: SECTION, quota: v.feetype, ...(v.feecategory ? { feecategory: v.feecategory } : {}), ...(v.regulation ? { regulation: v.regulation } : {}), institution: text(r.info.institution), department: text(r.info.department) || 'NA', status: 1, status1: 'Active', addedby: a.email };
    const scope = { academicyear: v.academicyear, programcode: v.programcode, semester: v.semester }, entry = r.source === 'Fees entry', sem = r.config.find(f => r.fees.some(y => y.id === String(f._id)))?.semester, dates = !entry && sem ? await setupFor(a.colid, { ...scope, semester: sem }) : null, today = D.todayIndia(), byId = new Map(r.config.map(f => [String(f._id), f]));
    const rows = r.fees.map(f => { const row = entry ? C.ledgerRow(person, { _id: F.feeId(v.feetype, f.id), feegroup: 'Semester fees', feeeitem: f.feeitem, amount: f.amount, feecategory: v.feetype, feetype: f.feetype }, scope, C.toDate(today), a) : C.ledgerRow(person, byId.get(f.id), scope, dates?.enddate, a); if (!entry && !dates?.enddate) delete row.duedate; return { ...row, program: v.program, comments: 'Registration' }; });
    try {
      return await Credit.tx(async session => {
        const [u] = await User.create([person], { session }), led = rows.length ? await Ledger.insertMany(rows, { session }) : [];
        const [made] = await Reg.create([{ colid: a.colid, requestid, studentid: String(u._id), regno, ...Object.fromEntries(['name', 'gender', 'phone', 'city', 'admissionyear', 'academicyear', 'program', 'programcode', 'semester', 'feetype'].map(f => [f, v[f]])), source: r.source, total: r.total, ledgerids: led.map(l => String(l._id)), date: today, ...by(a) }], { session }); return made.toObject();
      });
    } catch (e) { throw e.code === 11000 ? fail('This student or login was just added by someone else. Check and try again.', 409) : e; }
  });
  router.post('/register/save', page, run(async (req, a) => {
    const b = req.body || {}; if (!/^[a-z0-9-]{16,40}$/i.test(text(b.requestid))) throw fail('Refresh the page and try again'); const r = await save(a, await load(a.colid), b, text(b.requestid).toLowerCase());
    return { message: `${r.name} registered. Reg no ${r.regno}`, id: String(r._id), regno: r.regno, total: r.total, fees: r.ledgerids.length };
  }));

  /* ---------- registered students ---------- */
  router.get('/register/list', page, run(async (req, a) => {
    const from = D.day(req.query.from), to = D.day(req.query.to); if (!from || !to) throw fail('Choose the from and to dates'); if (to < from) throw fail('To date is before the from date');
    const rows = await Reg.find({ colid: a.colid, date: { $gte: from, $lte: to } }).select('-requestid -__v').sort({ _id: -1 }).limit(5001).lean(), shown = rows.slice(0, 5000), ids = shown.flatMap(r => r.ledgerids).map(i => new mongoose.Types.ObjectId(i)), led = new Map((await Ledger.find({ colid: a.colid, _id: { $in: ids } }).select('paid balance').lean()).map(l => [String(l._id), l]));
    return { rows: shown.map(({ ledgerids, ...r }) => { const own = ledgerids.map(i => led.get(i)).filter(Boolean); return { ...r, _id: String(r._id), paid: F.sum(own.map(l => l.paid)), balance: F.sum(own.map(l => l.balance)) }; }), more: rows.length > 5000 };
  }));
  router.get('/register/one/:id', page, run(async (req, a) => {
    const r = await Reg.findOne({ _id: oid(req.params.id), colid: a.colid }).select('-requestid -__v').lean(); if (!r) throw fail('This record was not found. Refresh the page.', 404); const { ledgerids, ...own } = r;
    const [u, led] = await Promise.all([User.findOne({ _id: r.studentid, colid: a.colid }).select('email address city fathermobile mothermobile').lean(), Ledger.find({ colid: a.colid, _id: { $in: ledgerids } }).select('feeitem feetype amount concession paid balance duedate').sort({ _id: 1 }).lean()]);
    return { row: { ...own, _id: String(r._id), email: text(u?.email), address: text(u?.address), city: text(u?.city) || r.city, fathermobile: text(u?.fathermobile), mothermobile: text(u?.mothermobile) }, fees: led.map(l => ({ ...l, _id: String(l._id), duedate: l.duedate ? new Date(l.duedate).toISOString().slice(0, 10) : '' })) };
  }));

  /* ---------- Excel ---------- */
  async function uploaded(a, raw) {
    const x = await load(a.colid), seen = new Map(), out = []; for (const row of rowsOf(raw)) {
      const b = { ...row, admissionyear: text(row.admissionyear) || row.academicyear, add: [] }, r = await check(a.colid, x, b), { v } = r, e = r.errors; if (!Object.keys(e).length && !r.fees.length) e.feetype = 'There are no fees for this class and fee type';
      for (const [k, word] of [[`${key(v.name)}|${v.phone}`, 'student'], [v.regno && `r|${key(v.regno)}`, 'reg no'], [v.email && `e|${v.email}`, 'email']]) if (k && !Object.keys(e).length) { if (seen.has(k)) e.row = `Same ${word} as row ${seen.get(k)}`; else seen.set(k, row.rowNumber); }
      out.push({ b, view: { rowNumber: row.rowNumber, name: v.name || text(row.name), phone: v.phone || text(row.phone), programcode: v.programcode || text(row.programcode), semester: v.semester || text(row.semester), feetype: v.feetype || text(row.feetype), total: r.total ? inr(r.total) : '', error: [...new Set(Object.values(e))].join('. '), warning: r.family ? `${r.family.name} (${text(r.family.regno)}) has the same mobile` : '' } });
    } return out;
  }
  router.post('/register/upload/check', page, run(async (req, a) => ({ rows: (await uploaded(a, req.body?.rows)).map(o => o.view) })));
  router.post('/register/upload', page, run(async (req, a) => {
    const results = [], x = await load(a.colid); for (const { b, view } of await uploaded(a, req.body?.rows)) { let { error } = view, regno = ''; if (!error) try { regno = (await save(a, x, { ...b, family: true, total: undefined }, require('crypto').randomUUID())).regno; } catch (e) { if (!e.status) console.error('Registration upload', e); error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ ...view, regno, status: error ? 'Failed' : 'Saved', error }); } return { results };
  }));
};
