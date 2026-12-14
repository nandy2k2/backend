const router = require('express').Router();
const jwt = require('jsonwebtoken');
const { Types } = require('mongoose');
const Event = require('../Models/deleteauditlogds');
const Record = require('../Models/deleteauditrecordds');
const session = require('../services/linkedInstitutionSession');
const page = '/delete-audit-log';
const textFields = 'actorname actoremail actorrole module model collection operation route method ipaddress recordids description notes source requestid outcome identitysource snapshotstatus'.split(' ');
const numericFields = ['deletedcount', 'capturedcount', 'colid'];
const dateFields = ['deletedat', 'createdAt', 'updatedAt'];
const fields = [...textFields, ...numericFields, ...dateFields, '_id'];
const fieldType = field => numericFields.includes(field) ? 'number' : dateFields.includes(field) ? 'date' : 'text';
const filterOperators = field => field === '_id' ? ['eq', 'ne', 'in', 'nin'] : fieldType(field) === 'text' ? ['eq', 'ne', 'contains', 'startsWith', 'endsWith', 'in', 'nin'] : ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'nin'];
const fail = message => { const error = Error(message); error.status = 400; throw error; };
const id = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function date(value, end = false) {
  if (typeof value !== 'string') fail('Invalid date');
  const only = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!only && !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) fail('Dates require an explicit timezone');
  const result = new Date(only ? `${value}T00:00:00+05:30` : value);
  if (!Number.isFinite(result.getTime()) || (only && new Date(result.getTime() + 19800000).toISOString().slice(0, 10) !== value)) fail('Invalid date');
  return only && end ? new Date(result.getTime() + 86400000 - 1) : result;
}
function number(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(Number(value))) fail('Invalid number');
  return Number(value);
}
function pagination(body = {}) {
  const page = body.page === undefined ? 1 : number(body.page);
  const pageSize = body.pageSize === undefined ? 50 : number(body.pageSize);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000 || !Number.isSafeInteger((page - 1) * pageSize)) fail('Invalid pagination (pageSize 1-1000)');
  return { page, pageSize };
}
function query(colid, body = {}) {
  const clauses = [{ colid }];
  if (body.filters !== undefined && (!Array.isArray(body.filters) || body.filters.length > 100)) fail('Invalid filters');
  for (const filter of body.filters || []) {
    if (!filter || !fields.includes(filter.field)) fail('Invalid filter field');
    const { field, operator, value } = filter;
    const numeric = numericFields.includes(field), dated = dateFields.includes(field);
    if (!filterOperators(field).includes(operator)) fail('Invalid filter operator');
    if (['contains', 'startsWith', 'endsWith'].includes(operator)) {
      if (numeric || dated || typeof value !== 'string') fail('Invalid text filter');
      clauses.push({ [field]: { $regex: `${operator === 'startsWith' ? '^' : ''}${escape(value)}${operator === 'endsWith' ? '$' : ''}`, $options: 'i' } });
    } else {
      const operators = { eq: '$eq', ne: '$ne', gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte', in: '$in', nin: '$nin' };
      if (!Object.hasOwn(operators, operator) || (!numeric && !dated && !['eq', 'ne', 'in', 'nin'].includes(operator))) fail('Invalid filter operator');
      const convert = v => {
        if (field === '_id') { if (!id(v)) fail('Invalid event ID'); return new Types.ObjectId(v); }
        if (numeric) return number(v);
        if (dated) return date(v);
        if (typeof v !== 'string') fail('Invalid text value');
        return v;
      };
      const list = ['in', 'nin'].includes(operator);
      if (list && (!Array.isArray(value) || value.length > 1000)) fail('Invalid filter values');
      clauses.push({ [field]: { [operators[operator]]: list ? value.map(convert) : convert(value) } });
    }
  }
  const bounds = {};
  if (body.fromdate) bounds.$gte = date(body.fromdate);
  if (body.todate) bounds.$lte = date(body.todate, true);
  if (bounds.$gte && bounds.$lte && bounds.$gte > bounds.$lte) fail('Invalid date range');
  if (Object.keys(bounds).length) clauses.push({ deletedat: bounds });
  return { $and: clauses };
}
const endpoint = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(error.status || 500).json({ message: error.status ? error.message : 'Audit report request failed' }); } };
router.use(async (req, res, next) => {
  let actor;
  try {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const identity = jwt.verify(token, process.env.JWT_SECRET);
    if (identity.purpose) throw Error('Not a login token');
    actor = await session.actor(identity);
    if (!actor || !Number.isSafeInteger(Number(actor.colid)) || Number(actor.colid) <= 0) throw Error('Invalid actor');
  } catch { return res.status(401).json({ message: 'Please log in again' }); }
  try {
    const scope = { colid: Number(actor.colid), userid: actor._id, role: actor.role };
    const sysadmin = /^Sysadmin$/i.test(String(actor.role || '').trim());
    if (!sysadmin) {
      const exclusion = await require('../Models/userPageExclusion').findOne(scope).lean();
      if (exclusion?.denied?.includes(page)) return res.status(403).json({ message: 'Audit report access required' });
    }
    const privileged = /^(All|Sysadmin)$/i.test(String(actor.role || '').trim());
    if (!privileged && !await require('../Models/menuaccessds').exists({ colid: scope.colid, role: actor.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, page)) return res.status(403).json({ message: 'Audit report access required' });
    req.auditActor = actor; req.auditColid = scope.colid; next();
  } catch { res.status(500).json({ message: 'Unable to verify audit report access' }); }
});
router.get('/options', endpoint(async (req, res) => {
  const options = {};
  for (const field of ['module', 'model', 'collection', 'operation', 'actorrole', 'source', 'outcome', 'method', 'snapshotstatus']) {
    options[field] = (await Event.aggregate([{ $match: { colid: req.auditColid, [field]: { $type: 'string', $ne: '' } } }, { $group: { _id: `$${field}` } }, { $sort: { _id: 1 } }, { $limit: 100 }])).map(row => row._id);
  }
  options.colid = [req.auditColid];
  const labels = { actorname: 'Actor name', actoremail: 'Actor email', actorrole: 'Actor role', deletedcount: 'Deleted count', capturedcount: 'Captured count', deletedat: 'Deleted at', ipaddress: 'IP address', recordids: 'Record IDs', requestid: 'Request ID', identitysource: 'Identity source', snapshotstatus: 'Snapshot status', colid: 'Institution ID', createdAt: 'Created at', updatedAt: 'Updated at', _id: 'Event ID' };
  res.json({ fields: fields.map(field => ({ field, label: labels[field] || field[0].toUpperCase() + field.slice(1), type: fieldType(field), operators: filterOperators(field) })), options, pageSize: 50, maxPageSize: 1000 });
}));
router.post('/search', endpoint(async (req, res) => {
  const { page, pageSize } = pagination(req.body);
  // Validate the complete request before moving record-ID predicates to the
  // snapshot collection. Event.recordids is only a bounded preview for the grid.
  query(req.auditColid, req.body);
  const recordFilters = (req.body.filters || []).filter(filter => filter.field === 'recordids');
  const match = query(req.auditColid, { ...req.body, filters: (req.body.filters || []).filter(filter => filter.field !== 'recordids') });
  const stages = [{ $match: match }];
  for (const [index, filter] of recordFilters.entries()) {
    const condition = query(req.auditColid, { filters: [filter] }).$and[1].recordids;
    const negative = ['ne', 'nin'].includes(filter.operator);
    const positive = negative ? { [filter.operator === 'ne' ? '$eq' : '$in']: filter.value } : condition;
    const key = `snapshotmatch${index}`;
    stages.push({ $lookup: { from: Record.collection.name, let: { auditEvent: '$_id' }, pipeline: [
      { $match: { colid: req.auditColid, $expr: { $eq: ['$eventid', '$$auditEvent'] }, recordid: positive } },
      { $limit: 1 }, { $project: { _id: 1 } }
    ], as: key } }, { $match: { $or: [
      { source: 'Manual', recordids: condition },
      { source: { $ne: 'Manual' }, [`${key}.0`]: { $exists: !negative } }
    ] } }, { $unset: key });
  }
  const [result] = await Event.aggregate([...stages, { $facet: {
    rows: [{ $sort: { deletedat: -1, _id: -1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize }],
    summary: [{ $group: { _id: null, events: { $sum: 1 }, records: { $sum: { $cond: [{ $and: [{ $eq: ['$source', 'Audit log maintenance'] }, { $eq: ['$operation', 'update'] }] }, 0, '$deletedcount'] } }, users: { $addToSet: '$actoremail' }, modules: { $addToSet: '$module' } } }],
    modules: [{ $group: { _id: '$module', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }],
    daily: [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$deletedat', timezone: 'Asia/Kolkata', onNull: null } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]
  } }]);
  const summary = result?.summary?.[0];
  const distinct = values => (values || []).filter(v => v !== null && v !== undefined && v !== '').length;
  res.json({ rows: result?.rows || [], total: summary?.events || 0, summary: { events: summary?.events || 0, records: summary?.records || 0, users: distinct(summary?.users), modules: distinct(summary?.modules) }, charts: { modules: (result?.modules || []).map(r => ({ name: r._id || '', count: r.count })), daily: (result?.daily || []).map(r => ({ name: r._id || '', count: r.count })) } });
}));
async function existing(colid, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || ids.some(value => !id(value))) fail('Invalid IDs');
  const unique = [...new Set(ids.map(value => value.toLowerCase()))];
  const rows = await Event.find({ colid, _id: { $in: unique } }).lean();
  if (rows.length !== unique.length) { const error = Error('Audit event not found in this institution'); error.status = 404; throw error; }
  return rows;
}
async function maintenance(req, action, rows, mutate) {
  const event = await require('../services/deleteAudit').recordMaintenance(req, action, rows);
  let count = 0, affected = 0;
  try {
    const result = await mutate();
    affected = action === 'delete' ? result.deletedCount : result ? 1 : 0;
    count = action === 'delete' ? affected : 0;
    await Event.updateOne({ _id: event._id, colid: req.auditColid }, { $set: { outcome: 'Completed', deletedcount: count, description: `${action}: ${affected} audit log record(s).` } });
    return result;
  } catch (error) {
    await Event.updateOne({ _id: event._id, colid: req.auditColid }, { $set: { outcome: affected ? 'Partially completed' : 'Failed', deletedcount: count } }).catch(() => {});
    throw error;
  }
}
router.post('/save', endpoint(async (req, res) => {
  const body = req.body || {}, updating = body.id !== undefined;
  const editable = ['description', 'notes'];
  if (updating) {
    const [row] = await existing(req.auditColid, [body.id]);
    const manualFields = ['module', 'model', 'collection', 'operation', 'deletedcount', 'deletedat', 'recordids', 'outcome'];
    const permitted = row.source === 'Manual' ? [...editable, ...manualFields] : editable;
    if (Object.keys(body).some(key => !['id', ...permitted].includes(key))) fail('Unsupported edit; automatic events permit only notes and description');
    const changes = {};
    for (const key of permitted) if (Object.hasOwn(body, key)) {
      if (key === 'deletedat') changes[key] = date(body[key]);
      else if (key === 'deletedcount') {
        changes[key] = number(body[key]);
        if (!Number.isSafeInteger(changes[key]) || changes[key] < 0) fail('Invalid deleted count');
      } else if (key === 'recordids') {
        if (!Array.isArray(body[key]) || body[key].length > 10000 || body[key].some(value => typeof value !== 'string')) fail('Invalid record IDs');
        changes[key] = body[key];
      } else {
        if (typeof body[key] !== 'string' || body[key].length > 20000 || (row.source === 'Manual' && ['module', 'operation', 'description'].includes(key) && !body[key].trim())) fail('Invalid edit value');
        changes[key] = body[key];
      }
    }
    if (!Object.keys(changes).length) fail('No changes supplied');
    return res.json({ row: await maintenance(req, 'update', [row], () => Event.findOneAndUpdate({ _id: body.id, colid: req.auditColid }, { $set: changes }, { new: true, runValidators: true }).lean()) });
  }
  const allowed = ['module', 'model', 'collection', 'operation', 'deletedcount', 'deletedat', 'recordids', 'description', 'notes', 'outcome'];
  if (Object.keys(body).some(key => !allowed.includes(key))) fail('Unsupported manual event field');
  const data = {};
  for (const key of allowed.filter(key => !['deletedcount', 'deletedat', 'recordids'].includes(key))) if (Object.hasOwn(body, key)) { if (typeof body[key] !== 'string' || body[key].length > 20000) fail('Invalid manual event field'); data[key] = body[key].trim(); }
  if (!data.module || !data.operation || !data.description) fail('Module, operation and description are required');
  data.deletedcount = number(body.deletedcount);
  if (!Number.isSafeInteger(data.deletedcount) || data.deletedcount < 0) fail('Invalid deleted count');
  data.deletedat = date(body.deletedat);
  if (body.recordids !== undefined && (!Array.isArray(body.recordids) || body.recordids.some(v => typeof v !== 'string') || body.recordids.length > 10000)) fail('Invalid record IDs');
  const actor = req.auditActor;
  res.json({ row: await Event.create({ ...data, recordids: body.recordids || [], colid: req.auditColid, actorname: actor.name || '', actoremail: actor.email, actorrole: actor.role, source: 'Manual', identitysource: 'Verified session', capturedcount: 0, route: req.originalUrl, method: req.method, ipaddress: req.ip }) });
}));
router.post('/delete', endpoint(async (req, res) => {
  if (!require('../services/allRoleLogin').validPassword(req.body?.password)) {
    return res.status(403).json({ message: 'Incorrect delete password' });
  }
  const rows = await existing(req.auditColid, req.body?.ids);
  const ids = rows.map(row => row._id);
  const result = await maintenance(req, 'delete', rows, () => Event.deleteMany({ colid: req.auditColid, _id: { $in: ids } }));
  // Only clean snapshots for events confirmed absent after a concurrent delete.
  const remaining = await Event.find({ colid: req.auditColid, _id: { $in: ids } }).lean();
  const present = new Set(remaining.map(row => String(row._id)));
  const removed = ids.filter(value => !present.has(String(value)));
  if (removed.length) await Record.deleteMany({ colid: req.auditColid, eventid: { $in: removed } });
  res.json({ deletedCount: result.deletedCount });
}));
router.get('/:id', endpoint(async (req, res) => {
  const { page, pageSize } = pagination(req.query);
  const [row] = await existing(req.auditColid, [req.params.id]);
  const match = { colid: req.auditColid, eventid: row._id };
  const totalRecords = await Record.countDocuments(match);
  const records = await Record.find(match).sort({ _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean();
  res.json({ row, records, totalRecords, page, pageSize });
}));
module.exports = router;
