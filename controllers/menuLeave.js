// Menu Teacher > Leave apply (/menu-teacher/leave-apply). Part of /api/v2/onboarding-desk, which checks the login.
// Uses the leave records of HR, so the approval pages, balances and payroll work as before. The employee is always the login.
const User = require('../Models/user'), Hierarchy = require('../Models/hrleavehierarchyds'), Type = require('../Models/hrleavetypeds'), Cycle = require('../Models/hrleavecycleds'), Balance = require('../Models/hrleavebalanceds'), App = require('../Models/hrleaveapplicationds'), Plan = require('../Models/hrleaveclassplands'), Rule = require('../Models/hrleavenewjoineeruleds'), Classes = require('../Models/neplmstimetableds');
const L = require('../services/leaveApply'), D = require('../services/onboardingDesk'), { createApprovalTasks, completeApprovalTasks } = require('../utils/approvalTaskHelper'), { locked } = require('../services/ledgerFromStructure');
const { text, key } = L;
module.exports = (router, { may, run, fail, stop, oid, rowsOf, exact, needAws, readForm }) => {
  const page = may('leaveapply'), ACTIVE = { status: /^\s*active\s*$/i }, REF = { category: 'HR leave approval', referenceModel: 'hrleaveapplicationds' };
  const isClass = c => ({ _id: String(c._id), ...Object.fromEntries(['classdate', 'classtime', 'program', 'programcode', 'semester', 'course', 'coursecode', 'period', 'topic'].map(f => [f, text(c[f])])) });
  // The user record and everything about their leave. Leave records carry the email, and older ones the user name.
  async function mine(a) {
    const u = await User.findOne({ colid: a.colid, $or: [{ email: exact(a.email) }, { user: exact(a.email) }] }).select('name email user role department joiningdate').lean(); if (!u) throw fail('Your user record was not found', 404);
    const ids = [...new Set([u.email, u.user, a.email].map(text).filter(Boolean).map(key))], own = { colid: a.colid, employeeemail: { $in: ids.map(exact) } };
    const [types, cycles, rules, balances, applications, h] = await Promise.all([Type.find({ colid: a.colid, ...ACTIVE }).sort({ leavetype: 1 }).lean(), Cycle.find({ colid: a.colid, ...ACTIVE }).sort({ cyclename: -1 }).lean(), Rule.find({ colid: a.colid, ...ACTIVE }).lean(), Balance.find(own).sort({ leavetype: 1 }).lean(), App.find(own).sort({ createdAt: -1 }).limit(2000).lean(), Hierarchy.findOne({ ...own, ...ACTIVE }).lean()]);
    const levels = [...(h?.levels || [])].filter(l => text(l.approveremail) || text(l.approverrole)).sort((p, q) => (Number(p.level) || 0) - (Number(q.level) || 0));
    return { me: { name: text(u.name) || text(h?.employeename), email: text(h?.employeeemail) || text(u.email) || text(u.user), role: text(u.role), department: text(u.department) || text(h?.department), joiningdate: u.joiningdate }, ids, types: types.filter(t => L.allowed(t, u.role)), cycles, rules, balances, applications, levels };
  }
  const classesOf = (a, x, from, to) => Classes.find({ colid: a.colid, facultyemail: { $in: x.ids.map(exact) }, classdate: { $gte: from, $lte: to } }).sort({ classdate: 1, classtime: 1 }).limit(1000).lean();
  router.get('/leaveapply/mine', page, run(async (req, a) => {
    const x = await mine(a), all = await Plan.find({ colid: a.colid, leaveapplicationid: { $in: x.applications.map(r => r._id) } }).sort({ classdate: 1, classtime: 1 }).lean(), plans = new Map(); for (const p of all) { const k = String(p.leaveapplicationid); plans.set(k, [...(plans.get(k) || []), { ...isClass(p), alternateplan: text(p.alternateplan) }]); }
    return { me: { name: x.me.name, role: x.me.role, department: x.me.department }, cycles: x.cycles.map(c => c.cyclename), types: x.types.map(t => ({ leavetype: t.leavetype, description: text(t.description), document: /^yes$/i.test(text(t.documentrequired)) })), balances: x.balances.map(b => ({ _id: String(b._id), cyclename: text(b.cyclename), leavetype: text(b.leavetype), total: Number(b.balance || 0) + Number(b.used || 0), used: Number(b.used || 0), balance: Number(b.balance || 0) })), levels: x.levels.map(l => ({ name: text(l.approvername) || text(l.approveremail) || text(l.approverrole) })),
      applications: x.applications.map(r => ({ _id: String(r._id), ...Object.fromEntries(['cyclename', 'leavetype', 'fromdate', 'todate', 'days', 'reason', 'employeecomment', 'documentlink', 'status', 'finalcomment', 'createdAt'].map(f => [f, r[f] ?? ''])), approvals: (r.approvals || []).map(l => ({ level: l.level, name: text(l.approvername) || text(l.approveremail) || text(l.approverrole), status: l.status, comment: text(l.comment), date: l.actiondate || '' })), plans: plans.get(String(r._id)) || [], canwithdraw: L.canWithdraw(r) })) };
  }));
  router.get('/leaveapply/classes', page, run(async (req, a) => { const from = D.day(req.query.from), to = D.day(req.query.to); if (!from || !to || to < from) throw fail('Choose the from and to dates'); return { rows: (await classesOf(a, await mine(a), from, to)).map(isClass) }; }));
  // The file goes to the same place as on Apply leave, because the approver opens it from the link.
  const upload = (a, x, file) => new Promise((ok, no) => { const res = { status: () => res, json: r => (r.success && r.url ? ok(r.url) : no(fail('The document could not be uploaded. Check the AWS configuration and try again.', 502))) }; require('./hrleavemanagementctlrds').uploadLeaveDocument({ body: { colid: a.colid, user: x.me.email }, file }, res); });
  const apply = (a, b, file, given) => locked(`${a.colid}|leaveapply|${key(a.email)}`, async () => {
    const x = await mine(a), { value: v, errors, balance } = L.check(b, x, { hasFile: !!file }), classes = v.days ? await classesOf(a, x, v.fromdate, v.todate) : [], p = L.plans(classes, given); if (file) { const f = D.file(file); if (f.error) errors.document = f.error; } Object.assign(errors, p.errors); stop(errors);
    if (file) { await needAws(a.colid); v.documentlink = await upload(a, x, file); }
    const took = await Balance.findOneAndUpdate({ _id: balance._id, colid: a.colid, balance: { $gte: v.days } }, { $inc: { balance: -v.days, used: v.days } }); if (!took) throw fail('Your leave balance has changed. Refresh the page.', 409);
    let row; const approvals = x.levels.map(l => ({ level: l.level, approvername: l.approvername, approveremail: l.approveremail, approverrole: l.approverrole, status: 'Pending' }));
    try {
      row = await App.create({ ...v, employeename: x.me.name, employeeemail: text(balance.employeeemail) || x.me.email, department: x.me.department, classes: classes.map(isClass).map(({ _id, ...c }) => c), approvals, currentlevel: approvals[0].level || 1, balancededucted: true, status: 'Applied', colid: a.colid, user: a.email });
      if (classes.length) await Plan.insertMany(classes.map(c => ({ ...isClass(c), _id: undefined, leaveapplicationid: row._id, timetableid: c._id, academicyear: text(c.academicyear), regulation: text(c.regulation), major: text(c.major), faculty: text(c.faculty), facultyemail: text(c.facultyemail), alternateplan: p.value.get(String(c._id)), colid: a.colid, user: a.email })));
    } catch (e) { if (row) { await Plan.deleteMany({ colid: a.colid, leaveapplicationid: row._id }); await App.deleteOne({ _id: row._id }); } await Balance.updateOne({ _id: balance._id }, { $inc: { balance: v.days, used: -v.days } }); throw e; }
    const first = approvals[0]; await createApprovalTasks({ colid: a.colid, user: a.email, createdby: x.me.name, academicyear: v.cyclename, approvername: first.approvername, approveremail: first.approveremail, approverrole: first.approverrole, title: `Approve leave: ${v.leavetype} for ${x.me.name}`, category: REF.category, pagelink: '/hrleaveapprove', comments: `${v.leavetype} from ${v.fromdate} to ${v.todate} is pending approval.`, referenceModel: REF.referenceModel, referenceId: row._id, level: first.level }).catch(e => console.error('Leave task', e.message));
    return { v, to: text(first.approvername) || text(first.approveremail) || text(first.approverrole) };
  });
  router.post('/leaveapply/apply', page, run(async (req, a, res) => { const b = await readForm(req, res), { v, to } = await apply(a, b, req.file, b.plans); return { message: `${v.leavetype} for ${v.days} day${v.days === 1 ? '' : 's'} sent to ${to}` }; }));
  // Only while no approver has acted. The days go back to the balance they came from.
  router.post('/leaveapply/withdraw', page, run(async (req, a) => locked(`${a.colid}|leaveapply|${key(a.email)}`, async () => {
    const x = await mine(a), row = x.applications.find(r => String(r._id) === oid(req.body?.id)); if (!row) throw fail('This application was not found. Refresh the page.', 404); if (!L.canWithdraw(row)) throw fail('An approver has already acted on this leave, or it is closed', 409);
    const done = await App.findOneAndUpdate({ _id: row._id, colid: a.colid, status: 'Applied', approvals: { $not: { $elemMatch: { status: { $ne: 'Pending' } } } } }, { $set: { status: 'Withdrawn', balancededucted: false, finalcomment: 'Withdrawn by the employee', 'approvals.$[].status': 'Withdrawn' } }); if (!done) throw fail('An approver has just acted on this leave. Refresh the page.', 409);
    const b = done.balancededucted && L.balanceOf(x.balances, done.leavetype, done.cyclename); if (b) await Balance.updateOne({ _id: b._id, colid: a.colid }, { $inc: { balance: done.days, used: -Math.min(done.days, Number(b.used) || 0) } });
    await completeApprovalTasks({ colid: a.colid, ...REF, referenceId: done._id, comments: 'Leave withdrawn by the employee' }).catch(e => console.error('Leave task', e.message)); return { message: `${done.leavetype} from ${L.show(done.fromdate)} withdrawn` };
  })));
  /* Excel: one row for each leave; one plan is used for every class in the dates. */
  async function sheet(a, raw) {
    const rows = rowsOf(raw), x = await mine(a), taken = [], spent = new Map(), out = [];
    for (const r of rows) {
      const first = L.check(r, x), id = String(first.balance?._id || ''), { value: v, errors } = L.check(r, x, { spent: spent.get(id) || 0 }), e = Object.values(errors);
      if (v.days) { const t = taken.find(o => o.v.fromdate <= v.todate && o.v.todate >= v.fromdate); if (t) e.push(`The dates overlap with row ${t.row}`); const classes = await classesOf(a, x, v.fromdate, v.todate), p = Object.values(L.plans(classes, String(r.classplan || '')).errors); if (p.length) e.push(`You have ${classes.length} class${classes.length === 1 ? '' : 'es'} on these dates. ${text(r.classplan) ? p[0] : 'Fill Plan for classes'}.`); }
      if (!e.length) { taken.push({ v, row: r.rowNumber }); spent.set(id, (spent.get(id) || 0) + v.days); }
      out.push({ r, error: e.join('. ').replace(/\.\. /g, '. '), view: { rowNumber: r.rowNumber, leavetype: v.leavetype || text(r.leavetype), fromdate: v.fromdate || text(r.fromdate), todate: v.todate || text(r.todate), days: v.days || '', reason: v.reason } });
    } return out;
  }
  router.post('/leaveapply/upload/check', page, run(async (req, a) => ({ rows: (await sheet(a, req.body?.rows)).map(r => ({ ...r.view, error: r.error })) })));
  router.post('/leaveapply/upload', page, run(async (req, a) => { const results = []; for (const { r, view, error } of await sheet(a, req.body?.rows)) { let bad = error; if (!bad) try { await apply(a, r, null, String(r.classplan || '')); } catch (e) { if (!e.status) console.error('Leave upload', e); bad = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ ...view, status: bad ? 'Failed' : 'Saved', error: bad }); } return { results }; }));
};
