// The link from HR Attendance dashboard new to Payroll dashboard 2. Absent days become Unpaid days and the late fine becomes a
// deduction in the draft salary of the month. Until the salary is processed the employee ledger shows them as Attendance entries;
// processing writes the real Loss of pay line, so the Attendance entries are then removed and nothing is deducted twice.
const { Slip, Ledger } = require('../Models/payrolldashboardds'), { Post } = require('../Models/hrstaffds'), { locked } = require('../services/ledgerFromStructure');
const R = require('../services/payrollRules'), T = require('../services/payrollTax'), { key, round } = R, FINE = 'Attendance fine', LOP = 'Loss of pay (attendance)';
module.exports = ({ fail, period, map, record, tidy, ensureOpen, monthRows, saveDraft, variableErrors }) => {
  const withFine = (row, fine) => [...row.variable.filter(v => key(v.item) !== key(FINE)), ...(fine > 0 ? [{ item: FINE, type: 'Deduction', amount: fine, remarks: 'Late arrival' }] : [])];
  // What the salary would be with these days and this fine.
  function look(row, days, fine, p) {
    const v = variableErrors(withFine(row, fine), row.fixed, row.ctx.settings), bad = Object.values(v.errors)[0], c = T.compute(row.fixed, { variable: v.list, unpaiddays: days, p }, row.ctx);
    return { list: v.list, lossofpay: c.lossofpay, net: c.net, problem: bad ? `Variable salary: ${bad}` : !(c.net > 0) ? 'The net salary would be zero or less' : '' };
  }
  const stateOf = (row, p) => (!row ? 'No salary structure, or not applicable for payroll' : row.status !== 'Draft' ? `The salary of ${p.label} is already processed` : '');
  async function preview(a, period_, wants) {
    const p = period(period_), rows = map(await monthRows(a, p), r => r.empid), posts = map(await Post.find({ colid: a.colid, period: p.period }).lean(), x => x.empid); let frozen = ''; try { await ensureOpen(a, p); } catch (e) { frozen = e.message; }
    return { frozen, rows: wants.map(w => { const row = rows.get(w.empid), post = posts.get(w.empid), sent = post?.status === 'Posted' ? { days: post.days, fine: post.fine, at: post.at, by: post.name || post.user } : null, why = stateOf(row, p); if (why) return { empid: w.empid, problem: why, sent, done: row?.status === 'Processed' }; const l = look(row, w.days, w.fine, p); return { empid: w.empid, problem: l.problem, now: row.unpaiddays, lossofpay: l.lossofpay, net: l.net, sent }; }) };
  }
  async function post(a, period_, wants) {
    const p = period(period_); await ensureOpen(a, p); await tidy(a); return locked(`${a.colid}|attendancepost|${p.period}`, async () => {
      const rows = map(await monthRows(a, p), r => r.empid), skipped = []; let n = 0, total = 0;
      for (const w of wants) {
        const row = rows.get(w.empid), name = w.employee || row?.employee || w.empid, why = stateOf(row, p); if (why) { skipped.push(`${name}: ${why}`); continue; }
        const l = look(row, w.days, w.fine, p); if (l.problem) { skipped.push(`${name}: ${l.problem}`); continue; } const old = await Post.findOne({ colid: a.colid, period: p.period, empid: w.empid }).lean();
        try { await saveDraft(a, p, row, l.list, w.days); } catch (e) { if (!e.status) throw e; skipped.push(e.message); continue; }
        const amount = round(l.lossofpay + w.fine); await Post.updateOne({ colid: a.colid, period: p.period, empid: w.empid }, { $set: { employee: row.employee, days: w.days, fine: w.fine, why: w.why || [], amount, before: old?.status === 'Posted' ? old.before : row.unpaiddays, status: 'Posted', user: a.email, name: a.name, at: new Date() } }, { upsert: true }); n += 1; total = round(total + amount);
      }
      if (!n) throw fail(skipped[0] || 'Nobody was changed', 409); await record(a, 'Attendance deductions', `${n} employees, ${total.toFixed(2)}`, p.period); await sync(a); return { done: n, total, skipped, label: p.label };
    });
  }
  async function undo(a, period_, empids) {
    const p = period(period_); await ensureOpen(a, p); return locked(`${a.colid}|attendancepost|${p.period}`, async () => {
      const rows = map(await monthRows(a, p), r => r.empid), skipped = []; let n = 0;
      for (const x of await Post.find({ colid: a.colid, period: p.period, empid: { $in: empids }, status: 'Posted' }).lean()) { const row = rows.get(x.empid); if (row && row.status !== 'Draft') { skipped.push(`${x.employee}: the salary is already processed`); continue; } if (row) await saveDraft(a, p, row, withFine(row, 0), x.before || 0); await Post.updateOne({ _id: x._id }, { $set: { status: 'Undone', user: a.email, name: a.name } }); n += 1; }
      if (!n) throw fail(skipped[0] || 'Nothing to take back for these employees', 409); await record(a, 'Attendance deductions taken back', `${n} employees`, p.period); await sync(a); return { done: n, skipped, label: p.label };
    });
  }
  // Keeps the Attendance entries of the ledger equal to the draft salary. Safe to run at any time.
  async function sync(a) {
    const entries = await Ledger.find({ colid: a.colid, source: 'Attendance' }).lean(), since = R.today(), from = `${Number(since.slice(0, 4)) - 1}${since.slice(4, 7)}`, posts = await Post.find({ colid: a.colid, status: 'Posted', period: { $gte: from } }).lean(); if (!entries.length && !posts.length) return;
    const periods = new Set([...posts, ...entries].map(x => x.period)), want = new Map();
    for (const m of periods) {
      const p = period(m), mine = posts.filter(x => x.period === m); if (!mine.length) continue; const busy = new Set((await Slip.find({ colid: a.colid, period: m, empid: { $in: mine.map(x => x.empid) }, status: { $ne: 'Draft' } }).select('empid').lean()).map(s => key(s.empid))), open = mine.filter(x => !busy.has(x.empid)); if (!open.length) continue;
      const rows = map(await monthRows(a, p, open.map(x => x.empid)), r => r.empid);
      for (const x of open) { const row = rows.get(x.empid); if (!row) continue; const fine = row.variable.find(v => key(v.item) === key(FINE))?.amount || 0; for (const [item, group, amount, remarks] of [[LOP, 'Loss of pay', round(row.lossofpay || 0), `${row.unpaiddays} of ${p.days} days, ${p.label}`], [FINE, 'Other deductions', fine, `Late arrival, ${p.label}`]]) if (amount > 0) want.set(`${m}|${x.empid}|${item}`, { colid: a.colid, period: m, empid: x.empid, employee: row.employee, department: row.department, designation: row.designation, item, group, type: 'Deduction', amount: -amount, balance: -amount, paid: 0, date: R.dayOf(new Date(+new Date(x.at) + 330 * 60000)) || R.today(), duedate: p.end, source: 'Attendance', remarks, user: x.user }); }
    }
    const seen = new Set(), drop = [];
    for (const e of entries) { const k = `${e.period}|${e.empid}|${e.item}`, w = want.get(k); if (!w || seen.has(k)) { drop.push(e._id); continue; } seen.add(k); if (w.amount !== e.amount || w.remarks !== e.remarks) await Ledger.updateOne({ _id: e._id }, { $set: w }); }
    if (drop.length) await Ledger.deleteMany({ _id: { $in: drop } }); const add = [...want].filter(([k]) => !seen.has(k)).map(([, w]) => w); if (add.length) await Ledger.insertMany(add);
  }
  return { preview, post, undo, sync };
};
