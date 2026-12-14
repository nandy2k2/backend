const {
  Request,
  Settlement,
  Posting,
  Allocation,
  Payment
} = require('../Models/hrresignationflowds');
const User = require('../Models/user'),
  Ledger = require('../Models/employeeledgernewds'),
  Structure = require('../Models/hrsalstructure');
const Expense = require('../Models/hrexpensesubmissionds'),
  Salary = require('../Models/hrsalary'),
  Sheet = require('../Models/salarypaymentsheetds');
const l = require('./hrResignation');
const profile = 'name email empid role institution department designation joiningdate status';
async function person(row, session) {
  const p = await User.findOne({
    _id: row.employeeid,
    colid: row.colid,
    role: {
      $not: /^Student$/i
    }
  }).select(profile).session(session).lean();
  if (!p?.email) throw Error('Employee account is unavailable');
  if (row.lastworkingdate && p.joiningdate && l.day(p.joiningdate) > row.lastworkingdate) throw Error('Joining date is after the approved last working date. Correct the employee/resignation records before settlement');
  if ((await User.countDocuments({
    colid: row.colid,
    email: l.exact(p.email),
    role: {
      $not: /^Student$/i
    }
  }).session(session)) !== 1) throw Error('Employee email is duplicated; resolve it before settlement');
  p.ids = [p.email];
  if (p.empid && (await User.countDocuments({
    colid: row.colid,
    empid: p.empid,
    role: {
      $not: /^Student$/i
    }
  }).session(session)) === 1) p.ids.push(p.empid);
  return p;
}
function ledgerScope(row, p) {
  return {
    colid: row.colid,
    $or: [{
      employeeid: row.employeeid
    }, {
      employeeid: null,
      employeeemail: l.exact(p.email)
    }, {
      employeeid: null,
      $and: [{
        $or: [{
          employeeemail: ''
        }, {
          employeeemail: null
        }]
      }, {
        empid: {
          $in: p.ids
        }
      }]
    }]
  };
}
async function ledger(row, p, session) {
  return Ledger.find(ledgerScope(row, p)).sort({
    paymentdate: -1,
    _id: -1
  }).session(session).lean();
}
async function approved(id, colid, session) {
  const row = await Request.findOne({
    _id: id,
    colid,
    status: 'Approved'
  }).session(session).lean();
  if (!row || !l.ready(row)) throw Error('Every resignation approval, including manager approval, must be completed');
  return row;
}
async function account(row, session) {
  const p = await person(row, session),
    rows = await ledger(row, p, session),
    settlement = await Settlement.findOne({
      colid: row.colid,
      resignationid: row._id
    }).session(session).lean(),
    payments = await Payment.find({
      colid: row.colid,
      resignationid: row._id
    }).sort({
      createdAt: 1
    }).session(session).lean();
  const structures = await Structure.find({
    colid: row.colid,
    empid: {
      $in: p.ids
    },
    $or: [{
      level: /^Active$/i
    }, {
      level: 'Archived',
      appraisalReplacedBy: {
        $exists: true
      }
    }]
  }).session(session).lean();
  const keys = [...new Map(structures.map(s => {
    const key = s.structureid ? 'id:' + s.structureid : 'name:' + (s.structure || '');
    return [key, {
      _id: key,
      name: s.structure || s.structureid || 'Salary structure'
    }];
  })).values()];
  return {
    row,
    employee: p,
    ledger: rows.map(r => ({
      ...r,
      settlementimpact: l.impact(r)
    })),
    summary: l.summary(rows),
    settlement,
    payments,
    structures,
    structureOptions: keys,
    salaryfrom: settlement?.salaryfrom || [row.lastworkingdate.slice(0, 7) + '-01', l.day(p.joiningdate)].filter(Boolean).sort().pop(),
    warnings: ['Legacy positive entries marked Paid are closed payments, not fresh dues. Select relevant salary payments as offsets in the salary preview. Other recorded due adjustments retain their signed amounts.', 'Review historical advances and outstanding deductions before recording settlement. This module records payments; it does not transfer funds or disable the employee.']
  };
}
async function salaryPreview(row, b, session) {
  const data = await account(row, session),
    from = l.text(b.from),
    to = row.lastworkingdate;
  require('./studentBiometric').range(from, to);
  if (data.employee.joiningdate && from < l.day(data.employee.joiningdate)) throw Error('Salary start date cannot precede joining date');
  const key = l.text(b.structurekey),
    structures = data.structures.filter(s => (s.structureid ? 'id:' + s.structureid : 'name:' + (s.structure || '')) === key);
  const components = l.monthlySalary(structures, from, to);
  const payrollsources = await pendingPayroll(row, { ...data, structures }, from, to, session);
  const allocated = new Set((await Allocation.find({
    colid: row.colid,
    ledgerid: {
      $in: data.ledger.map(r => r._id)
    }
  }).session(session).lean()).map(r => String(r.ledgerid)));
  const offsets = data.ledger.filter(r => !r.entrykind && Number(r.amount) > 0 && /^Paid$/i.test(r.status1 || '') && (/^Salary$/i.test(r.paymenttype || '') || /^Monthly Salary$/i.test(r.item || '')) && !allocated.has(String(r._id)));
  const selected = b.offsetids || [];
  if (!Array.isArray(selected) || selected.length > 1000 || new Set(selected).size !== selected.length || selected.some(id => !offsets.some(r => String(r._id) === id))) throw Error('Choose valid unallocated salary payment offsets');
  const paid = l.round(offsets.filter(r => selected.includes(String(r._id))).reduce((s, r) => s + Number(r.amount), 0)),
    gross = l.round(components.reduce((s, r) => s + r.amount, 0));
  const rows = offsets.map(r => ({
    ...r,
    suggested: l.day(r.paymentdate) >= from && l.day(r.paymentdate) <= to
  }));
  const plan = {
    from,
    to,
    structurekey: key,
    components,
    gross,
    paid,
    amount: l.round(gross - paid),
    offsetids: [...selected].sort(),
    offsets: rows,
    payrollsources
  };
  return {
    ...plan,
    hash: l.hash({
      from,
      to,
      key,
      components,
      payrollsources,
      offsets: offsets.filter(r => selected.includes(String(r._id))).map(r => [String(r._id), r.amount, r.updatedAt]),
      revision: row.revision
    })
  };
}
const entry = (row, p, a) => ({
  colid: row.colid,
  employeeid: row.employeeid,
  employee: p.name,
  employeeemail: p.email,
  empid: p.empid || p.email,
  department: p.department,
  role: p.role,
  resignationid: row._id,
  user: a.email
});
async function populateSalary(row, b, a, session) {
  require('./studentBiometric').range(b.from, row.lastworkingdate);
  const sourcekey = b.from + ':' + row.lastworkingdate,
    old = await Posting.findOne({
      colid: row.colid,
      employeeid: row.employeeid,
      kind: 'Salary',
      sourcekey
    }).session(session).lean();
  if (old) {
    if (String(old.resignationid) !== String(row._id)) throw Error('Salary period already belongs to another settlement');
    return {
      message: 'This salary period was already populated'
    };
  }
  if (await Posting.exists({
    colid: row.colid,
    employeeid: row.employeeid,
    kind: 'Salary',
    from: {
      $lte: row.lastworkingdate
    },
    to: {
      $gte: b.from
    }
  }).session(session)) throw Error('A salary settlement posting overlaps this period');
  const preview = await salaryPreview(row, b, session);
  if (preview.hash !== b.hash || b.reviewedpayments !== true) throw Error('Review the current salary preview and existing payment offsets before populating');
  const p = await person(row, session),
    current = await ledger(row, p, session);
  if (current.some(r => !r.resignationid && /^Due$/i.test(r.status1 || '') && /^Salary$/i.test(r.paymenttype || '') && (!r.periodfrom || r.periodfrom <= preview.to && r.periodto >= preview.from))) throw Error('An existing salary due entry may overlap this period. Review it before adding salary again');
  const [doc] = await Ledger.create([{
    ...entry(row, p, a),
    amount: preview.amount,
    entrykind: 'Accrual',
    paymenttype: 'Salary settlement accrual',
    status1: 'Due',
    item: 'Salary till last working date',
    description: 'Calendar-day salary ' + preview.from + ' to ' + preview.to + '; calculated ' + preview.gross + '; already-paid offsets ' + preview.paid,
    periodfrom: preview.from,
    periodto: preview.to,
    month: new Date(preview.to + 'T12:00:00Z').toLocaleString('en-US', {
      month: 'long',
      timeZone: 'Asia/Kolkata'
    }),
    year: preview.to.slice(0, 4),
    paymentdate: new Date(preview.to + 'T00:00:00+05:30'),
    settlementsource: 'Salary',
    comments: 'Reviewable salary structure proration; not a new payroll payment'
  }], {
    session
  });
  const [post] = await Posting.create([{
    colid: row.colid,
    resignationid: row._id,
    employeeid: row.employeeid,
    kind: 'Salary',
    sourcekey,
    from: preview.from,
    to: preview.to,
    ledgerids: [doc._id],
    offsetids: preview.offsetids,
    amount: preview.amount,
    snapshot: { ...preview, offsets: preview.offsets.filter(r => preview.offsetids.includes(String(r._id))) },
    actor: a.email
  }], {
    session
  });
  for (const source of preview.payrollsources) {
    const changed = await Salary.updateOne({ _id: source._id, colid: row.colid, amount: source.amount, paystatus: source.paystatus }, { $set: { amount: 0, paystatus: 'Settlement transferred', resignationsettlementid: row._id, resignationsettlementoriginalamount: source.amount, status1: 'Settlement transferred' } }, { session });
    if (!changed.modifiedCount) throw Error('Payroll changed during salary transfer. No settlement entries were committed');
  }
  if (preview.offsetids.length) await Allocation.create(preview.offsetids.map(id => ({
    colid: row.colid,
    ledgerid: id,
    resignationid: row._id,
    postingid: post._id
  })), {
    session
  });
  await Settlement.updateOne({
    colid: row.colid,
    resignationid: row._id
  }, {
    $set: {
      employeeid: row.employeeid,
      salaryfrom: preview.from,
      status: await settlementStatus(row, p, session)
    },
    $inc: {
      revision: 1
    },
    $push: {
      history: {
        event: 'Salary populated',
        actor: a.name,
        actorid: String(a._id),
        email: a.email,
        date: new Date(),
        snapshot: {
          postingid: String(post._id),
          ledgerid: String(doc._id),
          ...preview,
          offsets: preview.offsets.filter(r => preview.offsetids.includes(String(r._id)))
        }
      }
    }
  }, {
    upsert: true,
    session
  });
  return {
    message: 'Salary balance populated after deducting selected already-paid amounts'
  };
}
async function expenses(row, session) {
  const p = await person(row, session),
    claims = await Expense.find({
      colid: row.colid,
      employeeemail: l.exact(p.email)
    }).sort({
      submissiondate: -1
    }).session(session).lean(),
    result = [];
  for (const c of claims) {
    let reason = '',
      amount = 0;
    const source = await Salary.find({
      colid: row.colid,
      structureid: String(c._id),
      structure: 'HR Expense',
      empid: {
        $in: p.ids
      }
    }).session(session).lean();
    if (c.status !== 'Approved') reason = 'Not finally approved';else if (c.settlementposted === 'Yes' || (await Posting.exists({
      colid: row.colid,
      employeeid: row.employeeid,
      kind: 'Expense',
      sourcekey: String(c._id)
    }).session(session))) reason = 'Already transferred to settlement';else {
      for (const item of c.items || []) if ((item.itemstatus || c.status) === 'Approved') {
        const value = item.approvedamount === undefined || item.approvedamount === null ? item.amount : item.approvedamount;
        if (!Number.isFinite(Number(value)) || Number(value) < 0) throw Error('Expense has an invalid approved amount');
        amount += Number(value);
      }
      amount = l.round(amount);
      if (!(amount > 0)) reason = 'No positive approved amount';else if (source.some(s => !/^(Pending|Due|Unpaid)$/i.test(s.paystatus || ''))) reason = 'Payroll has paid or is processing this expense';else if (c.salaryposted === 'Yes' && !source.length) reason = 'Already posted to payroll; unpaid payroll source could not be verified';else if (await Ledger.exists({
        ...ledgerScope(row, p),
        referencenumber: String(c._id),
        status1: /^Paid$/i,
        amount: {
          $gt: 0
        }
      }).session(session)) reason = 'A paid ledger reference already exists';else for (const s of source) if (await Sheet.exists({
        colid: row.colid,
        month: s.month,
        year: s.year,
        status: {
          $not: /^Rejected$/i
        },
        rows: {
          $elemMatch: {
            empid: {
              $in: p.ids
            }
          }
        }
      }).session(session)) {
        reason = 'Expense is included in an existing salary payment sheet; resolve payroll first';
        break;
      }
    }
    result.push({
      ...c,
      approvedsettlementamount: amount,
      eligible: !reason,
      eligibility: reason || 'Approved and unpaid',
      sources: source.map(s => ({
        _id: String(s._id),
        amount: s.amount,
        paystatus: s.paystatus,
        updatedAt: s.updatedAt
      }))
    });
  }
  return {
    rows: result,
    hash: l.hash(result.map(c => [String(c._id), c.status, c.approvedsettlementamount, c.eligible, c.updatedAt, c.sources]))
  };
}
async function populateExpenses(row, b, a, session) {
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 100 || new Set(b.ids).size !== b.ids.length) throw Error('Select 1 to 100 distinct approved unpaid expenses');
  const preview = await expenses(row, session);
  if (preview.hash !== b.hash) throw Error('Expenses or payroll changed. Reload the expense list');
  const selected = b.ids.map(id => preview.rows.find(r => String(r._id) === id));
  if (selected.some(r => !r?.eligible)) throw Error('Only approved, unpaid, unposted expenses can be included');
  const p = await person(row, session);
  for (const c of selected) {
    const [doc] = await Ledger.create([{
      ...entry(row, p, a),
      amount: c.approvedsettlementamount,
      entrykind: 'Accrual',
      paymenttype: 'Expense settlement accrual',
      status1: 'Due',
      item: 'Approved HR expenses',
      description: 'Approved unpaid expense ' + c._id + ' transferred to final settlement',
      referencenumber: String(c._id),
      paymentdate: new Date(),
      month: new Date().toLocaleString('en-US', {
        month: 'long',
        timeZone: 'Asia/Kolkata'
      }),
      year: l.day(new Date()).slice(0, 4),
      settlementsource: 'Expense'
    }], {
      session
    });
    for (const s of c.sources) {
      const changed = await Salary.updateOne({
        _id: s._id,
        colid: row.colid,
        amount: s.amount,
        paystatus: s.paystatus
      }, {
        $set: {
          amount: 0,
          paystatus: 'Settlement transferred',
          resignationsettlementid: row._id,
          resignationsettlementoriginalamount: s.amount,
          status1: 'Settlement transferred'
        }
      }, {
        session
      });
      if (!changed.modifiedCount) throw Error('Expense payroll source changed during transfer');
    }
    const updated = await Expense.updateOne({
      _id: c._id,
      colid: row.colid,
      status: 'Approved',
      settlementposted: {
        $ne: 'Yes'
      },
      updatedAt: c.updatedAt
    }, {
      $set: {
        settlementposted: 'Yes',
        settlementresignationid: row._id,
        settlementledgerids: [doc._id],
        salaryposted: 'Yes'
      }
    }, {
      session
    });
    if (!updated.modifiedCount) throw Error('Expense changed during transfer');
    await Posting.create([{
      colid: row.colid,
      resignationid: row._id,
      employeeid: row.employeeid,
      kind: 'Expense',
      sourcekey: String(c._id),
      expenseid: c._id,
      ledgerids: [doc._id],
      amount: c.approvedsettlementamount,
      snapshot: c,
      actor: a.email
    }], {
      session
    });
  }
  await Settlement.updateOne({
    colid: row.colid,
    resignationid: row._id
  }, {
    $set: {
      employeeid: row.employeeid,
      status: await settlementStatus(row, p, session)
    },
    $inc: {
      revision: 1
    },
    $push: {
      history: {
        event: 'Expenses populated',
        actor: a.name,
        actorid: String(a._id),
        email: a.email,
        date: new Date(),
        snapshot: {
          expenseids: b.ids
        }
      }
    }
  }, {
    session,
    upsert: true
  });
  return {
    message: selected.length + ' approved unpaid expenses populated; payroll copies reserved against duplicate payment'
  };
}
async function pay(row, b, a, session) {
  const values = l.payment(b),
    requestkey = l.text(b.requestkey);
  if (!requestkey || requestkey.length > 100) throw Error('Missing payment identity');
  const payloadhash = l.hash(values),
    old = await Payment.findOne({
      colid: row.colid,
      resignationid: row._id,
      requestkey
    }).session(session).lean();
  if (old) {
    if (old.payloadhash !== payloadhash) throw Error('This payment request was already used with different values');
    return {
      message: 'Payment was already recorded',
      payment: old
    };
  }
  const p = await person(row, session),
    rows = await ledger(row, p, session),
    before = l.summary(rows);
  await assertIntegrity(row, rows, session);
  if (b.ledgerhash !== l.hash(rows.map(r => [String(r._id), r.amount, r.entrykind, r.status1, r.updatedAt]))) throw Error('Employee ledger changed. Reload before confirming payment');
  if (values.amount > before.balance + 0.001) throw Error('Payment exceeds the outstanding settlement balance');
  const [doc] = await Ledger.create([{
    ...entry(row, p, a),
    amount: -values.amount,
    entrykind: 'Payment',
    paymenttype: 'Final settlement',
    status1: 'Paid',
    paymentmode: values.mode,
    referencenumber: values.reference,
    bank: values.bank,
    paymentdate: new Date(values.paymentdate + 'T00:00:00+05:30'),
    month: new Date(values.paymentdate + 'T12:00:00Z').toLocaleString('en-US', {
      month: 'long',
      timeZone: 'Asia/Kolkata'
    }),
    year: values.paymentdate.slice(0, 4),
    item: 'Settlement amount paid',
    description: 'Settlement amount paid',
    comments: values.comments,
    denominations: values.denominations,
    settlementsource: 'Payment'
  }], {
    session
  });
  const after = l.round(before.balance - values.amount),
    [payment] = await Payment.create([{
      ...values,
      colid: row.colid,
      resignationid: row._id,
      employeeid: row.employeeid,
      requestkey,
      payloadhash,
      ledgerid: doc._id,
      balancebefore: before.balance,
      balanceafter: after,
      actor: a.email
    }], {
      session
    });
  await Settlement.updateOne({
    colid: row.colid,
    resignationid: row._id
  }, {
    $set: {
      employeeid: row.employeeid,
      status: Math.abs(after) < 0.005 ? 'Settled' : 'Partially paid'
    },
    $inc: {
      revision: 1
    },
    $push: {
      history: {
        event: 'Settlement payment recorded',
        actor: a.name,
        actorid: String(a._id),
        email: a.email,
        date: new Date(),
        snapshot: {
          paymentid: String(payment._id),
          ledgerid: String(doc._id),
          ...values,
          balancebefore: before.balance,
          balanceafter: after
        }
      }
    }
  }, {
    session,
    upsert: true
  });
  return {
    message: 'Settlement payment recorded as a negative employee ledger entry',
    payment
  };
}
function ledgerhash(rows) {
  return l.hash(rows.map(r => [String(r._id), r.amount, r.entrykind, r.status1, r.updatedAt]));
}
async function settlementStatus(row, p, session) {
  const balance = l.summary(await ledger(row, p, session)).balance;
  if (Math.abs(balance) < 0.005) return 'Settled';
  return await Payment.exists({ colid: row.colid, resignationid: row._id }).session(session) ? 'Partially paid' : 'Pending';
}
async function pendingPayroll(row, data, from, to, session) {
  const names = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const all = await Salary.find({ colid: row.colid, empid: { $in: data.employee.ids }, structure: { $ne: 'HR Expense' }, paystatus: /^(Pending|Due|Unpaid)$/i }).sort({ _id: 1 }).session(session).lean();
  const result = [], monthKeys = new Set();
  for (let d = from; d <= to; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) monthKeys.add(d.slice(0, 7));
  for (const source of all) {
    const index = names.findIndex(n => n.toLowerCase() === String(source.month || '').toLowerCase()), due = l.day(source.duedate);
    let period = /^\d{4}$/.test(source.year || '') && index >= 0 ? source.year + '-' + String(index + 1).padStart(2, '0') : due && index >= 0 && Number(due.slice(5, 7)) === index + 1 ? due.slice(0, 7) : '';
    if (!period) { if (index >= 0 && [...monthKeys].some(k => Number(k.slice(5,7)) === index + 1)) throw Error('Payroll year/period is ambiguous for ' + source.month + ' ' + source.year + '. Correct the payroll period before settlement'); continue; }
    if (!monthKeys.has(period)) continue;
    if (source.amount === undefined || source.amount === null || !Number.isFinite(Number(source.amount))) throw Error('Payroll component has no valid amount: ' + source.component);
    if (await Sheet.exists({ colid: row.colid, month: source.month, year: source.year, status: { $not: /^Rejected$/i }, rows: { $elemMatch: { empid: { $in: data.employee.ids } } } }).session(session)) throw Error('A salary payment sheet already contains this unpaid period. Resolve payroll before settlement');
    const covered = data.structures.some(s => s.component === source.component) || data.ledger.some(r => Number(r.amount) === Number(source.amount) && ((r.referencenumber && r.referencenumber === String(source._id)) || (r.comments && r.comments === source.comments)));
    if (!covered) throw Error('Pending payroll component ' + source.component + ' is not covered by the selected salary structure or an existing ledger adjustment. Review it before settlement');
    result.push({ _id: String(source._id), component: source.component, amount: source.amount, paystatus: source.paystatus, month: source.month, year: source.year });
  }
  return result;
}
async function assertIntegrity(row, rows, session) {
  const postings = await Posting.find({ colid: row.colid, resignationid: row._id }).session(session).lean();
  const payments = await Payment.find({ colid: row.colid, resignationid: row._id }).session(session).lean();
  const lookup = new Map(rows.map(r => [String(r._id), r]));
  for (const post of postings) {
    const entries = post.ledgerids.map(id => lookup.get(String(id)));
    if (entries.some(r => !r || String(r.resignationid) !== String(row._id)) || l.round(entries.reduce((s, r) => s + Number(r.amount), 0)) !== post.amount) throw Error('A settlement ledger posting was changed or deleted. Reconcile the audit trail before recording payment');
    for (const id of post.offsetids || []) {
      const original = post.snapshot?.offsets?.find(r => String(r._id) === String(id)), current = lookup.get(String(id));
      if (!original || !current || Number(original.amount) !== Number(current.amount) || !/^Paid$/i.test(current.status1 || '')) throw Error('A previously allocated salary payment was changed or deleted. Reconcile it before payment');
    }
  }
  for (const p of payments) {
    const entry = lookup.get(String(p.ledgerid));
    if (!entry || Number(entry.amount) !== -p.amount || entry.entrykind !== 'Payment' || String(entry.resignationid) !== String(row._id)) throw Error('A settlement payment ledger entry was changed or deleted. Review the audit trail before recording another payment');
  }
}
module.exports = {
  approved,
  person,
  ledger,
  ledgerScope,
  account,
  salaryPreview,
  populateSalary,
  expenses,
  populateExpenses,
  pay,
  ledgerhash,
  assertIntegrity
};
