const router = require('express').Router(),
  jwt = require('jsonwebtoken'),
  mongoose = require('mongoose'),
  multer = require('multer');
const {
  Workflow,
  Request,
  Settlement,
  Posting,
  Allocation,
  Payment,
  Lock
} = require('../Models/hrresignationflowds');
const User = require('../Models/user'),
  Hierarchy = require('../Models/organizationhierarchyds'),
  Ledger = require('../Models/employeeledgernewds');
const l = require('../services/hrResignation'),
  finance = require('../services/hrResignationSettlement');
const paths = {
    self: '/hr-resignation-request',
    workflow: '/hr-resignation-workflow',
    manager: '/hr-resignation-manager-approval',
    review: '/hr-resignation-approval',
    settlement: '/hr-resignation-settlement',
    ledger: '/employeeledgernew',
    ledgerSelf: '/myemployeeledger'
  },
  views = Object.keys(paths);
const profile = 'name email empid role institution department designation joiningdate status isdisabled';
const id = v => {
  if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw Error('Select a valid record');
  return v;
};
const conflict = () => Object.assign(Error('The record changed or was already processed. Reload before continuing.'), {
  status: 409
});
async function tx(fn) {
  const s = await mongoose.startSession();
  try {
    return await s.withTransaction(() => fn(s));
  } finally {
    await s.endSession();
  }
}
async function can(a, k) {
  if (/^Sysadmin$/i.test(a.role)) return true;
  if (await require('../Models/userPageExclusion').exists({
    colid: a.colid,
    userid: a._id,
    role: a.role,
    denied: paths[k]
  })) return false;
  return /^All$/i.test(a.role) || (await require('../Models/menuaccessds').exists({
    colid: a.colid,
    role: a.role,
    path: paths[k],
    access: 'Allow'
  })) || (await require('../services/additionalAccess').hasPage(a, paths[k]));
}
const wrap = (keys, fn) => async (req, res) => {
  let token;
  try {
    token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
  } catch {
    return res.sendStatus(401);
  }
  try {
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const p = await User.findOne({
      _id: login._id,
      colid: login.authenticationcolid || login.colid
    }).select(profile).lean();
    if (!p || /^Student$/i.test(p.role) || p.status === 0 || /^yes$/i.test(p.isdisabled || '')) return res.sendStatus(403);
    const a = {
        ...p,
        colid: login.colid
      },
      view = l.text(req.query.view || req.body?.view);
    if (view && !keys.includes(view)) return res.sendStatus(403);
    req.allowed = [];
    for (const k of view ? [view] : keys) {
      if (['self', 'ledgerSelf'].includes(k) && Number(login.authenticationcolid || login.colid) !== Number(login.colid)) continue;
      if (await can(a, k)) req.allowed.push(k);
    }
    if (!req.allowed.length) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    await fn(req, res, a);
  } catch (e) {
    res.status(e.code === 11000 || e.name === 'VersionError' || e.status === 409 ? 409 : 400).json({
      message: e.code === 11000 ? 'A request or settlement posting already exists. Reload to avoid a duplicate.' : e.message
    });
  }
};
const event = (a, name, extra = {}) => ({
  event: name,
  actorid: String(a._id),
  actor: a.name,
  email: a.email,
  date: new Date(),
  ...extra
});
async function notify(a, recipient, title, link) {
  try {
    await require('../Models/userinboxnotification').create({
      colid: a.colid,
      recipient,
      title,
      text: 'An HR resignation request was updated. Open the protected page for details.',
      link
    });
  } catch {/* Application history is authoritative. */}
}
async function lock(a, employeeid, session) {
  await Lock.updateOne({
    colid: a.colid,
    employeeid
  }, {
    $inc: {
      version: 1
    }
  }, {
    session
  });
}
async function initialize(a, employeeid) {
  await Lock.init();
  await Lock.updateOne({
    colid: a.colid,
    employeeid
  }, {
    $setOnInsert: {
      version: 0
    }
  }, {
    upsert: true
  });
}
function scope(a, view) {
  return {
    colid: a.colid,
    ...(view === 'self' ? {
      employeeid: a._id
    } : view === 'settlement' ? {
      status: 'Approved'
    } : {
      $or: [{
        currentreviewerid: String(a._id)
      }, {
        'history.actorid': String(a._id)
      }]
    })
  };
}
router.get('/workflow-options', wrap(['workflow'], async (req, res, a) => {
  const q = {
    colid: a.colid,
    role: {
      $not: /^Student$/i
    }
  };
  const values = {};
  for (const f of ['role', 'institution', 'department']) values[f] = (await User.distinct(f, q)).filter(Boolean).sort();
  res.json(values);
}));
router.get('/approvers', wrap(['workflow'], async (req, res, a) => {
  const search = new RegExp(l.text(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  res.json(await User.find({
    colid: a.colid,
    role: {
      $not: /^Student$/i
    },
    $or: [{
      name: search
    }, {
      email: search
    }]
  }).select('name email').sort({
    name: 1
  }).limit(50).lean());
}));
router.get('/workflows', wrap(['workflow'], async (req, res, a) => res.json(await Workflow.find({
  colid: a.colid
}).sort({
  name: 1
}).lean())));
router.post('/workflow', wrap(['workflow'], async (req, res, a) => {
  const b = req.body,
    name = l.text(b.name);
  if (!name || name.length > 200 || !['Yes', 'No'].includes(b.active) || !Array.isArray(b.levels) || !b.levels.length || b.levels.length > 15 || !Array.isArray(b.roles) || b.roles.length > 100 || b.roles.some(r => typeof r !== 'string' || r.length > 200 || /^Student$/i.test(r))) throw Error('Enter a name, status, non-student roles and 1 to 15 ordered approvers');
  b.levels.forEach(p => id(p.userid));
  const people = await User.find({
      colid: a.colid,
      _id: {
        $in: b.levels.map(p => p.userid)
      }
    }).select(profile).lean(),
    values = {
      name,
      roles: [...new Set(b.roles)],
      institution: l.text(b.institution),
      department: l.text(b.department),
      active: b.active,
      levels: l.route({
        levels: b.levels
      }, people, '')
    };
  let row;
  if (b.id) {
    row = await Workflow.findOneAndUpdate({
      _id: id(b.id),
      colid: a.colid,
      revision: b.revision
    }, {
      $set: values,
      $inc: {
        revision: 1
      }
    }, {
      new: true,
      runValidators: true
    });
    if (!row) throw conflict();
  } else row = await Workflow.create({
    colid: a.colid,
    ...values
  });
  res.json({
    message: 'Resignation workflow saved. Manager approval is always first.',
    row
  });
}));
router.post('/workflows/delete', wrap(['workflow'], async (req, res, a) => {
  const ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw Error('Select 1 to 100 workflows');
  ids.forEach(id);
  await tx(async s => {
    if (await Request.exists({
      colid: a.colid,
      workflowid: {
        $in: ids
      }
    }).session(s)) throw Error('Referenced workflows must be deactivated, not deleted');
    await Workflow.deleteMany({
      colid: a.colid,
      _id: {
        $in: ids
      }
    }, {
      session: s
    });
  });
  res.json({
    message: 'Unused workflows deleted'
  });
}));
router.get('/mine', wrap(['self'], async (req, res, a) => res.json({
  employee: a,
  rows: await Request.find(scope(a, 'self')).select('-history -levels').sort({
    createdAt: -1
  }).lean()
})));
router.post('/submit', wrap(['self'], async (req, res, a) => {
  const b = req.body,
    dates = l.dates(b, a.joiningdate),
    comments = l.text(b.comments),
    documents = l.documents(b.documents),
    key = l.text(b.requestkey);
  if (!comments || comments.length > 10000 || documents.length > 10 || !key || key.length > 100) throw Error('Enter comments, valid request identity and up to 10 documents');
  await initialize(a, a._id);
  await Request.init();
  let result,
    existing = false;
  await tx(async s => {
    await lock(a, a._id, s);
    let row = b.id ? await Request.findOne({
      _id: id(b.id),
      colid: a.colid,
      employeeid: a._id
    }).session(s) : null;
    if (b.id && (!row || row.status !== 'Rejected' || row.revision !== b.revision)) throw conflict();
    if (!row) {
      const duplicate = await Request.findOne({
        colid: a.colid,
        employeeid: a._id,
        requestkey: key
      }).session(s);
      if (duplicate) {
        result = duplicate;
        existing = true;
        return;
      }
    }
    if (await Request.exists({
      colid: a.colid,
      employeeid: a._id,
      open: true,
      ...(row ? {
        _id: {
          $ne: row._id
        }
      } : {})
    }).session(s)) throw Error('You already have a pending or approved resignation');
    const flows = await Workflow.find({
        colid: a.colid,
        active: 'Yes'
      }).session(s).lean(),
      flow = l.choose(flows, a);
    const links = await Hierarchy.find({
        colid: a.colid,
        employeeemail: l.exact(a.email),
        status: /^Active$/i
      }).session(s).lean(),
      emails = [...new Set(links.map(r => l.text(r.manageremail).toLowerCase()).filter(Boolean))];
    if (emails.length !== 1) throw Error('Exactly one active manager must be mapped in Organization hierarchy');
    const managers = await User.find({
      colid: a.colid,
      email: l.exact(emails[0]),
      role: {
        $not: /^Student$/i
      }
    }).select(profile).limit(2).session(s).lean();
    if (managers.length !== 1 || managers[0].status === 0 || /^yes$/i.test(managers[0].isdisabled || '') || String(managers[0]._id) === String(a._id)) throw Error('Your manager must be a different enabled employee with a unique email');
    const people = await User.find({
        colid: a.colid,
        _id: {
          $in: flow.levels.map(p => p.userid)
        }
      }).select(profile).session(s).lean(),
      manager = managers[0],
      configured = l.route(flow, people, a._id),
      levels = [{
        userid: String(manager._id),
        name: manager.name,
        email: manager.email,
        title: 'Manager approval',
        stage: 'Manager'
      }, ...configured.filter(p => p.userid !== String(manager._id)).map(p => ({
        ...p,
        stage: 'Workflow'
      }))];
    row = row || new Request({
      colid: a.colid,
      employeeid: a._id,
      requestkey: key
    });
    Object.assign(row, Object.fromEntries(['empid', 'role', 'institution', 'department', 'designation', 'joiningdate'].map(f => [f, a[f]])), {
      employee: a.name,
      employeeemail: a.email,
      ...dates,
      proposedresignationdate: dates.resignationdate,
      proposedlastworkingdate: dates.lastworkingdate,
      comments,
      documents,
      status: 'Pending',
      stage: 'Manager',
      open: true,
      workflowid: flow._id,
      workflowname: flow.name,
      levels,
      step: 0,
      currentreviewerid: levels[0].userid,
      currentreviewer: levels[0].email,
      submittedat: new Date()
    });
    row.attempt++;
    row.revision++;
    row.history.push(event(a, 'Submitted', {
      attempt: row.attempt,
      snapshot: {
        ...dates,
        comments,
        documents,
        levels
      }
    }));
    await Workflow.updateOne({
      _id: flow._id,
      colid: a.colid,
      revision: flow.revision
    }, {
      $inc: {
        locks: 1
      }
    }, {
      session: s
    });
    await row.save({
      session: s
    });
    result = row;
  });
  if (!existing) await notify(a, result.currentreviewer, 'Resignation awaiting manager approval', paths.manager);
  res.json({
    message: existing ? 'Request already submitted' : 'Resignation submitted to your manager',
    row: result
  });
}));
router.get('/options', wrap(['manager', 'review', 'settlement'], async (req, res, a) => {
  const view = l.text(req.query.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const options = {};
  for (const f of l.fields) options[f] = (await Request.distinct(f, scope(a, view))).filter(Boolean);
  res.json(options);
}));
router.post('/search', wrap(['manager', 'review', 'settlement'], async (req, res, a) => {
  const b = req.body,
    view = l.text(b.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const q = {
    $and: [scope(a, view), l.filter(b.filters)]
  };
  if (b.from || b.to) {
    require('../services/studentBiometric').range(b.from, b.to);
    q.$and.push({
      resignationdate: {
        $gte: b.from,
        $lte: b.to
      }
    });
  }
  if (view !== 'settlement') {
    const stage = view === 'manager' ? 'Manager' : 'Workflow';
    if (b.tab === 'Pending') q.$and.push({
      status: 'Pending',
      stage,
      currentreviewerid: String(a._id)
    });else if (['Approved', 'Rejected'].includes(b.tab)) q.$and.push({
      $expr: {
        $anyElementTrue: [{
          $map: {
            input: '$history',
            as: 'h',
            in: {
              $and: [{
                $eq: ['$$h.event', 'Reviewed']
              }, {
                $eq: ['$$h.actorid', String(a._id)]
              }, {
                $eq: ['$$h.stage', stage]
              }, {
                $eq: ['$$h.decision', b.tab]
              }, {
                $eq: ['$$h.attempt', '$attempt']
              }]
            }
          }
        }]
      }
    });else throw Error('Select Pending, Approved or Rejected');
  }
  const page = Math.max(0, Math.floor(Number(b.page) || 0));
  res.json({
    rows: await Request.find(q).select('-history -levels').sort({
      submittedat: -1
    }).skip(page * 25).limit(25).lean(),
    total: await Request.countDocuments(q)
  });
}));
router.get('/requests/:id', wrap(['self', 'manager', 'review'], async (req, res, a) => {
  const view = l.text(req.query.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const row = await Request.findOne({
    _id: id(req.params.id),
    ...scope(a, view)
  }).lean();
  if (!row) throw Error('Request not available to you');
  const stage = view === 'manager' ? 'Manager' : 'Workflow';
  res.json({
    row,
    canreview: view !== 'self' && row.status === 'Pending' && row.stage === stage && row.currentreviewerid === String(a._id) && String(row.employeeid) !== String(a._id)
  });
}));
router.post('/requests/:id/review', wrap(['manager', 'review'], async (req, res, a) => {
  const b = req.body,
    view = l.text(b.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  let result;
  await tx(async s => {
    const row = await Request.findOne({
      _id: id(req.params.id),
      colid: a.colid
    }).session(s);
    if (!row || row.revision !== b.revision) throw conflict();
    const next = l.decision(row.toObject(), a._id, b.decision, view === 'manager' ? 'Manager' : 'Workflow'),
      dates = l.dates(b, row.joiningdate),
      comment = l.comment(b, b.decision === 'Rejected');
    row.history.push(event(a, 'Reviewed', {
      ...comment,
      decision: b.decision,
      stage: row.stage,
      level: row.step + 1,
      attempt: row.attempt,
      snapshot: {
        before: {
          resignationdate: row.resignationdate,
          lastworkingdate: row.lastworkingdate
        },
        after: dates
      }
    }));
    Object.assign(row, dates, next);
    row.revision++;
    if (row.status === 'Approved' && !l.ready(row)) throw Error('Every resignation level must approve');
    await row.save({
      session: s
    });
    result = row;
  });
  await notify(a, result.status === 'Pending' ? result.currentreviewer : result.employeeemail, 'Resignation ' + result.status.toLowerCase(), result.status === 'Pending' ? paths.review : paths.self);
  res.json({
    message: 'Resignation review recorded',
    row: result
  });
}));
router.get('/requests/:id/settlement', wrap(['settlement'], async (req, res, a) => {
  const row = await finance.approved(id(req.params.id), a.colid),
    data = await finance.account(row);
  delete data.structures;
  res.json({
    ...data,
    ledgerhash: finance.ledgerhash(data.ledger)
  });
}));
router.post('/requests/:id/salary-preview', wrap(['settlement'], async (req, res, a) => res.json(await finance.salaryPreview(await finance.approved(id(req.params.id), a.colid), req.body))));
router.get('/requests/:id/expenses', wrap(['settlement'], async (req, res, a) => res.json(await finance.expenses(await finance.approved(id(req.params.id), a.colid)))));
for (const [path, fn] of [['populate-salary', finance.populateSalary], ['populate-expenses', finance.populateExpenses], ['payment', finance.pay]]) router.post('/requests/:id/' + path, wrap(['settlement'], async (req, res, a) => {
  const current = await finance.approved(id(req.params.id), a.colid);
  await initialize(a, current.employeeid);
  if (path === 'populate-salary') await Allocation.init();
  await Settlement.init();
  await Posting.init();
  await Payment.init();
  let result;
  await tx(async s => {
    await lock(a, current.employeeid, s);
    const row = await finance.approved(req.params.id, a.colid, s);
    result = await fn(row, req.body, a, s);
  });
  res.json(result);
}));
router.get('/requests/:id/letter', wrap(['settlement', 'self'], async (req, res, a) => {
  const view = l.text(req.query.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const row = await finance.approved(id(req.params.id), a.colid);
  if (view === 'self' && String(row.employeeid) !== String(a._id)) return res.sendStatus(403);
  const employee = await finance.person(row);
  if (!employee.joiningdate || l.day(employee.joiningdate) > row.lastworkingdate) throw Error('Add a valid joining date in User master before generating employment letters');
  const type = l.text(req.query.type);
  if (!['Relieving', 'Experience'].includes(type)) throw Error('Choose letter type');
  if (type === 'Experience' && row.lastworkingdate > l.day(new Date())) throw Error('Experience letter is available after the last working date');
  res.json({
    row,
    employee,
    type,
    institution: await require('../Models/insdetails').findOne({
      colid: a.colid
    }).select('institutionname address logolink').lean(),
    issuedon: l.day(new Date())
  });
}));
async function ledgerScope(a, key) {
  if (key === 'ledger') return {
    colid: a.colid
  };
  const p = await finance.person({
    employeeid: a._id,
    colid: a.colid
  });
  return finance.ledgerScope({
    employeeid: a._id,
    colid: a.colid
  }, p);
}
router.get('/ledger/options', wrap(['ledger', 'ledgerSelf'], async (req, res, a) => {
  const view = l.text(req.query.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const field = l.text(req.query.field);
  if (!l.ledgerFields.includes(field)) throw Error('Invalid ledger field');
  const search = l.text(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rows = await Ledger.aggregate([{
    $match: await ledgerScope(a, view)
  }, {
    $project: {
      value: {
        $convert: {
          input: '$' + field,
          to: 'string',
          onNull: '',
          onError: ''
        }
      }
    }
  }, {
    $match: {
      value: {
        $regex: search,
        $options: 'i'
      }
    }
  }, {
    $group: {
      _id: '$value'
    }
  }, {
    $sort: {
      _id: 1
    }
  }, {
    $limit: 100
  }]);
  res.json(rows.map(r => r._id));
}));
router.post('/ledger/search', wrap(['ledger', 'ledgerSelf'], async (req, res, a) => {
  const b = req.body,
    view = l.text(b.view);
  if (!req.allowed.includes(view)) return res.sendStatus(403);
  const q = {
    $and: [await ledgerScope(a, view), l.filter(b.filters, l.ledgerFields)]
  };
  if (b.fromdate || b.todate) {
    require('../services/studentBiometric').range(b.fromdate, b.todate);
    q.$and.push({
      paymentdate: {
        $gte: new Date(b.fromdate + 'T00:00:00+05:30'),
        $lt: new Date(new Date(b.todate + 'T00:00:00+05:30').getTime() + 86400000)
      }
    });
  }
  const data = await Ledger.find(q).sort({
      paymentdate: -1,
      employee: 1
    }).lean(),
    group = f => Object.values(data.reduce((acc, r) => {
      const name = f === 'month' ? [r.month, r.year].filter(Boolean).join(' ') : r[f] || 'NA';
      acc[name] = acc[name] || {
        name,
        amount: 0,
        count: 0
      };
      acc[name].amount = l.round(acc[name].amount + Number(r.amount || 0));
      acc[name].count++;
      return acc;
    }, {}));
  res.json({
    data,
    summary: {
      total: l.round(data.reduce((s, r) => s + Number(r.amount || 0), 0)),
      count: data.length,
      byMonth: group('month'),
      byPaymentMode: group('paymentmode')
    }
  });
}));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024
  }
}).single('file');
router.post('/upload', wrap(['self', 'manager', 'review'], async (req, res, a) => {
  await new Promise((resolve, reject) => upload(req, res, e => e ? reject(e) : resolve()));
  const f = req.file,
    types = {
      'application/pdf': '.pdf',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx'
    };
  if (!f || !types[f.mimetype]) throw Error('Upload PDF, Word, PNG or JPG up to 20 MB');
  const c = await require('../Models/awsconfig').findOne({
    colid: a.colid,
    type: /^aws$/i,
    default: /^yes$/i
  }).lean();
  if (!c?.bucket || !c.region || !c.username || !c.password) throw Error('Configure default AWS storage');
  const key = a.colid + '/hr-resignation/' + require('crypto').randomUUID() + types[f.mimetype];
  await new (require('aws-sdk').S3)({
    region: c.region,
    accessKeyId: c.username,
    secretAccessKey: c.password
  }).putObject({
    Bucket: c.bucket,
    Key: key,
    Body: f.buffer,
    ContentType: f.mimetype
  }).promise();
  res.json({
    name: f.originalname,
    url: 'https://' + c.bucket + '.s3.' + c.region + '.amazonaws.com/' + key
  });
}));
module.exports = router;
