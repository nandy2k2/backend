const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Log = require('../Models/deleteauditlogds');
const Record = require('../Models/deleteauditrecordds');

const context = new AsyncLocalStorage();
const installed = Symbol.for('campus.deleteAudit.installed');
const internal = new Set([Log.collection.name, Record.collection.name]);
const secret = /password|passwd|secret|apikey|api_key|token|authenticator|totp|otp|private.?key|authorization|credential/i;
const clean = value => String(value ?? '').slice(0, 2000);

function softDeletion(update) {
  if (!update || Array.isArray(update)) return false;
  const values = update.$set || update;
  return values.isDeleted === true || values.isdeleted === true || values.deleted === true || /^deleted$/i.test(String(values.status || ''));
}

function redact(value, depth = 0) {
  if (depth > 30) return '[Depth limit]';
  if (typeof value === 'string') return value.length > 200000 ? value.slice(0, 200000) + ' [Truncated]' : value;
  if (!value || typeof value !== 'object' || value instanceof Date || value._bsontype) return value;
  if (Buffer.isBuffer(value)) return '[Binary data]';
  if (Array.isArray(value)) return value.map(item => redact(item, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, secret.test(key) ? '[REDACTED]' : redact(entry, depth + 1)]));
}

function deletionAuditContext(req, res, next) {
  // Keep the request reference: legacy session middleware is registered afterwards.
  const value = { req, requestid: randomUUID() };
  const raw = req.get('authorization') || req.get('x-auth-token');
  if (raw) {
    try {
      const identity = jwt.verify(String(raw).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
      // Purpose-specific public links are not staff login identities.
      if (identity.user && Number(identity.colid) && !identity.purpose) value.identity = identity;
    } catch { /* Existing endpoint authentication remains responsible for access. */ }
  }
  context.run(value, next);
}

async function actorFor(value = context.getStore()) {
  if (!value) return { actorname: 'System', actoremail: '', actorrole: 'System', identitysource: 'System', source: 'System' };
  if (!value.actor) value.actor = (async () => {
    if (value.identity) {
      const person = await require('./linkedInstitutionSession').actor(value.identity);
      return person ? { actorname: person.name, actoremail: person.email, actorrole: person.role, colid: person.colid, identitysource: 'Authenticated token', source: 'Automatic' }
        : { actorname: clean(value.identity.user), actoremail: clean(value.identity.user), actorrole: '', colid: Number(value.identity.colid), identitysource: 'Signed token; account unavailable', source: 'Automatic' };
    }
    const session = value.req.session;
    // Only server-owned session data is trusted, never body/query/header actor names.
    const email = session?.email || session?.user?.email || (typeof session?.user === 'string' ? session.user : '');
    if (email && Number(session.colid || session.user?.colid)) {
      const person = await require('../Models/user').findOne({ colid: Number(session.colid || session.user.colid), email }).select('name email role colid').lean();
      if (person) return { actorname: person.name, actoremail: person.email, actorrole: person.role, colid: person.colid, identitysource: 'Server session', source: 'Automatic' };
    }
    return { actorname: 'Unidentified requester', actoremail: '', actorrole: '', identitysource: 'Unauthenticated legacy request', source: 'Automatic' };
  })();
  return value.actor;
}

function moduleFor(name, route = '') {
  const text = `${name} ${route}`.toLowerCase();
  if (/deleteaudit/.test(text)) return 'Audit log';
  if (/university-setup|universitycontact/.test(text)) return 'University setup';
  if (/pageaccesspassword|offer-letter-2\/passwords/.test(text)) return 'Settings';
  if (/feeconfigurationnew|fee-configuration-new/.test(text)) return 'Fee configuration new';
  if (/studentledger|ledgerstud|counterfee|fees|refund|scholarship/.test(text)) return 'Fees';
  if (/examroll|conductexam|conduct-exam|exam-roll/.test(text)) return 'Conduct examination';
  if (/purchase/.test(text)) return 'Purchase 2';
  if (/crm|lead/.test(text)) return 'CRM 2';
  if (/library|bookissue|bookreturn/.test(text)) return 'Library';
  if (/hrleave|leaveapplication|leavebalance/.test(text)) return 'HR Leave';
  if (/payroll|salary|payslip/.test(text)) return 'HR Payroll';
  if (/journal|finance|costcenter/.test(text)) return 'Finance';
  if (/admission/.test(text)) return 'Admission';
  if (/recruitment|candidate|jobpost/.test(text)) return 'Recruitment';
  if (/attendance|attendan/.test(text)) return 'Attendance';
  if (/timetable/.test(text)) return 'Timetable';
  if (/neplms|lms|workload|syllabus/.test(text)) return 'Integrated LMS';
  if (/users?|student-data|nonstudent/.test(text)) return 'User management';
  return name;
}

function metadata(collection, operation, actor, value = context.getStore()) {
  const req = value?.req;
  const route = clean(req?.originalUrl || req?.url || '').split('?')[0];
  const model = Object.values(mongoose.models).find(entry => entry.collection?.name === collection)?.modelName || collection;
  return {
    ...actor, module: moduleFor(model, route), model, collection, operation, route,
    method: req?.method || 'SYSTEM', ipaddress: clean(req?.ip || req?.socket?.remoteAddress || ''),
    requestid: value?.requestid || randomUUID(), deletedat: new Date(), source: actor.source || 'Automatic'
  };
}

function readOptions(options) {
  return Object.fromEntries(['session', 'collation', 'hint', 'sort', 'let'].filter(key => options?.[key] !== undefined).map(key => [key, options[key]]));
}

async function* bulkCandidates(collection, operations, options) {
  const seen = new Set();
  for (const op of operations) {
    const deletion = op.deleteOne || op.deleteMany;
    if (!deletion) continue;
    const cursor = collection.find(deletion.filter || {}, readOptions({ ...options, ...deletion }));
    try {
      for await (const row of cursor) {
        if (seen.has(String(row._id))) continue;
        seen.add(String(row._id));
        yield row;
        if (op.deleteOne) break;
      }
    } finally { await cursor.close(); }
  }
}

async function capture(collection, operation, filter, options = {}, single = false, candidates) {
  const actor = await actorFor();
  const base = metadata(collection.collectionName, operation, actor);
  const logs = collection.s.db.collection(Log.collection.name);
  const records = collection.s.db.collection(Record.collection.name);
  const writeOptions = options.session ? { session: options.session } : {};
  const cursor = candidates || collection.find(filter || {}, readOptions(options));
  if (single && !candidates) cursor.limit(1);
  const groups = new Map();
  let batch = [];
  async function flush() {
    if (batch.length) { await records.insertMany(batch, writeOptions); batch = []; }
  }
  try {
    for await (const row of cursor) {
      const colid = Number(row.colid ?? actor.colid ?? filter?.colid) || 0;
      let entry = groups.get(colid);
      if (!entry) {
        const event = { ...base, _id: new mongoose.Types.ObjectId(), colid, deletedcount: 0, capturedcount: 0, recordids: [], outcome: 'Pending', createdAt: new Date(), updatedAt: new Date() };
        await logs.insertOne(event, writeOptions);
        entry = { event, count: 0 }; groups.set(colid, entry);
      }
      entry.count++;
      if (entry.event.recordids.length < 100) entry.event.recordids.push(String(row._id));
      batch.push({ _id: new mongoose.Types.ObjectId(), colid, eventid: entry.event._id, recordid: String(row._id), snapshot: redact(row), state: 'Captured', createdAt: new Date() });
      if (batch.length >= 100) await flush();
    }
    await flush();
    if (!groups.size) {
      const colid = Number(actor.colid || (typeof filter?.colid !== 'object' && filter?.colid)) || 0;
      const event = { ...base, _id: new mongoose.Types.ObjectId(), colid, deletedcount: 0, capturedcount: 0, recordids: [], outcome: 'Pending', createdAt: new Date(), updatedAt: new Date() };
      await logs.insertOne(event, writeOptions);
      groups.set(colid, { event, count: 0 });
    }
    for (const { event, count } of groups.values()) await logs.updateOne({ _id: event._id }, { $set: { capturedcount: count, recordids: event.recordids } }, writeOptions);
  } catch (error) {
    await logs.updateMany({ _id: { $in: [...groups.values()].map(item => item.event._id) } }, { $set: { outcome: 'Capture failed; deletion blocked', description: 'Audit snapshot could not be saved. No delete operation was executed.' } }, writeOptions).catch(() => {});
    throw Object.assign(new Error('Unable to save deletion audit. Nothing was deleted.'), { cause: error });
  } finally { if (cursor.close) await cursor.close(); }
  return { groups, logs, records, writeOptions, base };
}

async function finish(captureInfo, result, error) {
  const { groups, logs, records, writeOptions } = captureInfo;
  const document = result?._id ? result : result?.value;
  const reported = Number(result?.deletedCount ?? (captureInfo.base.operation.startsWith('softDelete:') ? result?.modifiedCount ?? (document ? 1 : 0) : document ? 1 : 0));
  const captured = [...groups.values()].reduce((sum, entry) => sum + entry.count, 0);
  for (const { event, count } of groups.values()) {
    if (event.operation === 'findOneAndDelete' && document?._id) {
      // The returned preimage is authoritative even if another writer changed
      // which document matched between the initial snapshot and the delete.
      event.colid = Number(document.colid ?? event.colid) || 0;
      event.recordids = [String(document._id)];
      await records.deleteMany({ eventid: event._id }, writeOptions);
      await records.insertOne({ _id: new mongoose.Types.ObjectId(), eventid: event._id, colid: event.colid, recordid: String(document._id), snapshot: redact(document), state: 'Deleted', createdAt: new Date() }, writeOptions);
    } else {
      await records.updateMany({ eventid: event._id }, { $set: { state: error ? 'Unconfirmed (failed or partial operation)' : reported === captured ? 'Deleted' : 'Pre-delete candidate; see confirmed count' } }, writeOptions);
    }
    // Multi-institution operations retain separate scoped snapshots. A mismatch is
    // explicit, rather than pretending every pre-delete snapshot was deleted.
    const deletedcount = groups.size === 1 ? reported : (reported === captured ? count : 0);
    await logs.updateOne({ _id: event._id }, { $set: {
      colid: event.colid, recordids: event.recordids,
      deletedcount, outcome: error ? (reported ? 'Partially completed' : 'Failed') : reported ? 'Completed' : 'No records deleted',
      snapshotstatus: reported === captured ? 'Deleted records' : 'Pre-delete candidates; concurrent changes or partial operation',
      description: error ? 'Database delete failed or partially completed; see outcome and confirmed count.' : `Deleted ${deletedcount} record(s) from ${event.model}.`,
      notes: groups.size > 1 && reported !== captured ? `Database reported ${reported} deletions across ${groups.size} institutions; per-institution count is unconfirmed.` : '',
      updatedAt: new Date()
    } }, writeOptions);
  }
}

function installDeleteAudit(Collection = mongoose.mongo.Collection) {
  const proto = Collection.prototype;
  if (proto[installed]) return;
  Object.defineProperty(proto, installed, { value: true });
  for (const method of ['deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace']) {
    const original = proto[method];
    proto[method] = async function (...args) {
      if (internal.has(this.collectionName)) return original.apply(this, args);
      const updating = /^(update|replace|findOneAndUpdate|findOneAndReplace)/.test(method);
      if (updating && !softDeletion(args[1])) return original.apply(this, args);
      const options = args[updating ? 2 : 1] || {};
      let filter = args[0], candidates;
      if (method === 'bulkWrite') {
        const deletes = (args[0] || []).filter(op => op.deleteOne || op.deleteMany);
        if (!deletes.length) return original.apply(this, args);
        filter = { $or: deletes.map(op => (op.deleteOne || op.deleteMany).filter || {}) };
        candidates = bulkCandidates(this, args[0], options);
      }
      const info = await capture(this, updating ? `softDelete:${method}` : method, filter, options, ['deleteOne', 'findOneAndDelete', 'updateOne', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace'].includes(method), candidates);
      let result;
      try { result = await original.apply(this, args); }
      catch (error) {
        await finish(info, error.result || {}, error);
        throw error;
      }
      await finish(info, result);
      return result;
    };
  }
}

async function recordMaintenance(req, action, rows) {
  const actor = req.auditActor ? { actorname: req.auditActor.name, actoremail: req.auditActor.email, actorrole: req.auditActor.role, colid: req.auditActor.colid, source: 'Automatic', identitysource: 'Authenticated token' } : await actorFor();
  if (!rows.length) return;
  const scope = Number(actor.colid || rows[0].colid);
  const event = await Log.create({ ...metadata(Log.collection.name, action, actor), colid: scope,
    source: 'Audit log maintenance', outcome: 'Maintenance requested', deletedcount: 0,
    capturedcount: rows.length, recordids: rows.slice(0, 100).map(row => String(row._id)),
    description: `${action}: ${rows.length} audit log record(s).` });
  await Record.insertMany(rows.map(row => ({ colid: scope, eventid: event._id, recordid: String(row._id), snapshot: redact(row), state: 'Before maintenance' })));
  return event;
}

module.exports = { installDeleteAudit, deletionAuditContext, recordMaintenance, redact, moduleFor, actorFor, context, capture, finish, softDeletion };
