const hr = require('./hrManagement'),
  bio = require('./studentBiometric'),
  crypto = require('crypto');
const text = hr.text,
  day = bio.day,
  round = v => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const fields = ['employee', 'employeeemail', 'empid', 'role', 'institution', 'department', 'designation', 'status', 'stage', 'workflowname'];
const ledgerFields = ['employee', 'employeeemail', 'empid', 'department', 'role', 'month', 'year', 'paymentmode', 'paymenttype', 'referencenumber', 'item', 'description', 'amount', 'status1', 'entrykind', 'bank'];
const exact = v => new RegExp('^' + String(v || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
function dates(b, joiningdate) {
  const resignationdate = text(b.resignationdate),
    lastworkingdate = text(b.lastworkingdate);
  if (!day(resignationdate) || resignationdate.length !== 10 || !day(lastworkingdate) || lastworkingdate.length !== 10 || resignationdate > lastworkingdate || joiningdate && day(joiningdate) > lastworkingdate) throw Error('Enter valid resignation and last working dates. Last working date must not precede resignation or joining');
  return {
    resignationdate,
    lastworkingdate
  };
}
function choose(flows, person) {
  const rank = f => Number(!!f.roles?.length) + Number(!!f.institution) + Number(!!f.department);
  const result = flows.filter(f => f.active === 'Yes' && (!f.roles?.length || f.roles.includes(person.role)) && (!f.institution || f.institution === person.institution) && (!f.department || f.department === person.department)).sort((a, b) => rank(b) - rank(a));
  if (!result.length) throw Error('No active resignation approval workflow matches your role/institution/department. Contact HR');
  if (result.length > 1 && rank(result[0]) === rank(result[1])) throw Error('Multiple equally specific resignation workflows match. Contact HR to resolve the overlap');
  return result[0];
}
function filter(list = [], allowed = fields) {
  if (!Array.isArray(list) || list.length > 30) throw Error('Invalid filters');
  const and = [];
  for (const f of list) {
    if (!allowed.includes(f.field) || !Array.isArray(f.values) || !f.values.length || f.values.length > 200 || f.values.some(v => typeof v !== 'string' || v.length > 1000)) throw Error('Invalid dynamic filter');
    const values = f.field === 'amount' ? f.values.filter(v => v !== '').map(v => {
      if (!Number.isFinite(Number(v))) throw Error('Invalid amount filter');
      return Number(v);
    }) : f.values;
    and.push({
      [f.field]: {
        $in: f.values.includes('') ? [...values, null] : values
      }
    });
  }
  return and.length ? {
    $and: and
  } : {};
}
function decision(row, actorid, action, stage) {
  if (row.status !== 'Pending' || row.stage !== stage || row.levels[row.step]?.userid !== String(actorid) || String(row.employeeid) === String(actorid)) throw Error('This resignation is not assigned to you at this stage');
  if (!['Approved', 'Rejected'].includes(action)) throw Error('Choose Approve or Reject');
  if (action === 'Rejected') return {
    status: 'Rejected',
    stage: 'Completed',
    open: false,
    currentreviewerid: '',
    currentreviewer: ''
  };
  const step = row.step + 1;
  return step === row.levels.length ? {
    status: 'Approved',
    stage: 'Completed',
    approvedat: new Date(),
    currentreviewerid: '',
    currentreviewer: ''
  } : {
    status: 'Pending',
    stage: 'Workflow',
    step,
    currentreviewerid: row.levels[step].userid,
    currentreviewer: row.levels[step].email
  };
}
function ready(row) {
  return row.status === 'Approved' && row.levels?.length && row.levels.every((l, i) => row.history?.some(h => h.event === 'Reviewed' && h.attempt === row.attempt && h.level === i + 1 && h.actorid === l.userid && h.decision === 'Approved'));
}
function impact(r) {
  const amount = Number(r.amount || 0);
  if (r.entrykind) return amount;
  if (/^Paid$/i.test(r.status1 || '') && amount > 0) return 0;
  return amount;
}
function summary(rows) {
  const balance = round(rows.reduce((s, r) => s + impact(r), 0));
  return {
    balance,
    accruals: round(rows.reduce((s, r) => s + Math.max(0, impact(r)), 0)),
    deductionsAndPayments: round(rows.reduce((s, r) => s + Math.min(0, impact(r)), 0)),
    legacyPaid: round(rows.filter(r => !r.entrykind && /^Paid$/i.test(r.status1 || '') && Number(r.amount) > 0).reduce((s, r) => s + Number(r.amount), 0)),
    count: rows.length
  };
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function monthlySalary(structures, from, to) {
  bio.range(from, to);
  const groups = new Map();
  for (const r of structures) {
    const key = [r.structureid || r.structure, r.component, r.type].join('|');
    if (!text(r.component) || !Number.isFinite(Number(r.amount))) throw Error('Salary component has no valid name/amount');
    if (!/^(Earning|Earnings|Credit|Deduction|Debit)$/i.test(r.type || '')) throw Error('Salary component type must be Earning/Credit or Deduction/Debit');
    const items = groups.get(key) || [];
    items.push({
      ...r,
      effective: day(r.effectivedate) || '0001-01-01'
    });
    groups.set(key, items);
  }
  if (!groups.size) throw Error('No eligible salary structure components found');
  const totals = new Map();
  for (const [key, items] of groups) {
    items.sort((a, b) => b.effective.localeCompare(a.effective));
    if (new Set(items.map(r => r.effective)).size !== items.length) throw Error('Ambiguous salary versions for ' + items[0].component);
    for (let d = from; d <= to; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) {
      const r = items.find(r => r.effective <= d);
      if (!r) throw Error('No salary version covers ' + d + ' for ' + items[0].component);
      const date = new Date(d),
        days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate(),
        period = d.slice(0, 7),
        group = period + '|' + key + '|' + r._id;
      const amount = /^(Deduction|Debit)$/i.test(r.type) ? -Math.abs(Number(r.amount)) : Number(r.amount);
      const total = totals.get(group) || {
        key: group,
        period,
        component: r.component,
        type: r.type,
        sourceid: String(r._id),
        monthlyamount: amount,
        days: 0,
        daysinmonth: days,
        amount: 0
      };
      total.days++;
      total.amount += amount / days;
      totals.set(group, total);
    }
  }
  return [...totals.values()].map(r => ({
    ...r,
    amount: round(r.amount)
  }));
}
function payment(b) {
  if (!['NEFT', 'RTGS', 'IMPS', 'UPI', 'Cheque', 'Cash'].includes(b.mode)) throw Error('Select payment mode');
  const amount = Number(b.amount);
  if (!['number', 'string'].includes(typeof b.amount) || !Number.isFinite(amount) || amount <= 0 || amount > 1e10 || Math.abs(round(amount) - amount) > 1e-7) throw Error('Enter a positive payment amount with at most two decimals');
  const date = text(b.paymentdate);
  if (!day(date) || date.length !== 10 || date > day(new Date())) throw Error('Select an actual payment date, not a future date');
  const bank = text(b.bank),
    reference = text(b.reference);
  if (b.mode !== 'Cash' && (!bank || !reference)) throw Error('Bank and payment/cheque reference are required');
  if (bank.length > 300 || reference.length > 300) throw Error('Bank/reference must be up to 300 characters');
  const denominations = b.mode === 'Cash' ? b.denominations : [];
  if (!Array.isArray(denominations) || denominations.length > 30) throw Error('Enter valid cash denominations');
  const seen = new Set(),
    cash = denominations.map(r => {
      const denomination = Number(r.denomination),
        notes = Number(r.notes);
      if (!Number.isFinite(denomination) || denomination <= 0 || !Number.isInteger(notes) || notes <= 0 || notes > 1e7 || seen.has(denomination)) throw Error('Use unique positive denominations and whole note counts');
      seen.add(denomination);
      return {
        denomination,
        notes,
        amount: round(denomination * notes)
      };
    });
  if (b.mode === 'Cash' && (!cash.length || round(cash.reduce((s, r) => s + r.amount, 0)) !== amount)) throw Error('Cash denomination total must equal payment amount');
  return {
    amount: round(amount),
    mode: b.mode,
    reference,
    paymentdate: date,
    bank,
    denominations: cash,
    comments: text(b.comments).slice(0, 10000)
  };
}
module.exports = {
  text,
  day,
  round,
  exact,
  dates,
  choose,
  filter,
  fields,
  ledgerFields,
  decision,
  ready,
  impact,
  summary,
  hash,
  monthlySalary,
  payment,
  route: hr.route,
  documents: hr.documents,
  comment: hr.comment
};
