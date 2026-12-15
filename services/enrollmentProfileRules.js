const crypto = require('node:crypto');
const secret = /password|secret|token|authenticator|otp|apikey|enrollmentprofilerevision/i;
const locked = new Set(['_id', '__v', 'colid', 'role', 'email', 'googleemail', 'regno', 'rollno', 'scholarnumber', 'biometricid', 'program', 'programcode', 'regulation', 'academicyear', 'admissionyear', 'semester', 'section', 'status', 'status1', 'isdisabled', 'excluded', 'lastlogin', 'user', 'addedby', 'profileapprovalstatus', 'profileapprovalcomments', 'scholarshipapplicationrevision', 'feecategorytransferrevision', 'feecategory', 'quota', 'scholarship']);
const text = v => String(v ?? '').trim();
const plain = v => v instanceof Date ? v.toISOString() : v === undefined ? null : v;
const equal = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));
function fieldCatalog(User, custom) {
  const fields = Object.entries(User.schema.paths).filter(([name]) => name !== 'customFields' && !name.startsWith('customFields.')).map(([field, path]) => ({ field, label: field, source: 'user', type: path.enumValues?.length ? 'select' : path.instance === 'Number' ? 'number' : path.instance === 'Date' || field === 'dob' ? 'date' : 'text', options: path.enumValues || [], hidden: secret.test(field), protected: secret.test(field) || locked.has(field) || !['String', 'Number', 'Date', 'Boolean'].includes(path.instance) }));
  for (const c of custom) {
    if (!c.fieldname || /[.$]/.test(c.fieldname) || ['__proto__', 'constructor', 'prototype'].includes(c.fieldname)) continue;
    fields.push({ field: `customFields.${c.fieldname}`, label: c.label || c.fieldname, source: 'custom', type: ['number', 'date', 'select', 'textarea'].includes(c.type) ? c.type : 'text', options: c.options || [], hidden: false, protected: /^no$/i.test(c.isactive || '') });
  }
  return fields;
}
function policies(catalog, saved = []) {
  const map = new Map(saved.map(f => [f.field, f]));
  return catalog.map(c => {
    const p = map.get(c.field), display = !c.hidden && (p ? p.display === true : !c.protected);
    return { ...c, display, editable: display && !c.protected && p?.editable === true };
  });
}
function valueAt(user, field) { return plain(field.startsWith('customFields.') ? user.customFields?.[field.slice(13)] : user[field]); }
function castValue(meta, value) {
  if (meta.type === 'number') { if (value === '' || value === null) return null; if (typeof value === 'boolean' || !Number.isFinite(Number(value))) throw Error(`Invalid number for ${meta.label}`); return Number(value); }
  if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw Error(`Invalid value for ${meta.label}`);
  const str = value == null ? '' : String(value);
  if (str.length > 20000) throw Error(`${meta.label} is too long`);
  if (meta.type === 'date' && str) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str) || new Date(str).toISOString().slice(0, 10) !== str) throw Error(`Invalid date for ${meta.label}`);
    return meta.source === 'user' && meta.field !== 'dob' ? new Date(str).toISOString() : str;
  }
  if (meta.options?.length && str && !meta.options.includes(str)) throw Error(`Select a valid ${meta.label}`);
  return str;
}
function changesFor(user, input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 300) throw Error('Invalid profile changes');
  const result = [];
  for (const [field, v] of Object.entries(input)) {
    const meta = fields.find(f => f.field === field);
    if (!meta?.display || !meta.editable || meta.protected) throw Error(`Field cannot be edited: ${field}`);
    const oldvalue = valueAt(user, field), newvalue = castValue(meta, v);
    if (!equal(oldvalue, newvalue)) result.push({ field, label: meta.label, oldvalue, newvalue });
  }
  return result;
}
function selectWorkflow(rows, owner, kind) {
  const compatible = rows.filter(w => w.active && w.role === owner.role && w.kind === kind && (!w.academicyear || w.academicyear === owner.academicyear) && (!w.programcode || w.programcode === owner.programcode));
  const score = w => Number(Boolean(w.programcode)) * 2 + Number(Boolean(w.academicyear));
  const best = Math.max(-1, ...compatible.map(score));
  const levels = compatible.filter(w => score(w) === best).sort((a, b) => a.level - b.level);
  if (!levels.length || new Set(levels.map(w => w.level)).size !== levels.length) throw Error(`Ask the administrator to configure a unique programwise ${kind.toLowerCase()} approval workflow`);
  if (levels.some(w => String(w.approverid) === String(owner._id))) throw Error('An applicant cannot approve their own profile request');
  return { kind, index: 0, status: 'Pending', levels: levels.map(w => ({ level: w.level, approverid: w.approverid, approvername: w.approvername, approveremail: w.approveremail, decision: 'Pending' })) };
}
function review(request, actor, kind, action, comments) {
  if (request.status !== 'Pending') throw Error('This request is already finalized');
  if (!['Approve', 'Reject'].includes(action)) throw Error('Select Approve or Reject');
  if (action === 'Reject' && !text(comments)) throw Error('Rejection comments are required');
  const tracks = JSON.parse(JSON.stringify(request.tracks));
  const track = tracks.find(t => t.kind === kind);
  if (!track || track.status !== 'Pending' || String(track.levels[track.index].approverid) !== String(actor._id) || String(actor._id) === String(request.ownerid)) throw Error('This approval stage is not assigned to you');
  const level = track.levels[track.index];
  Object.assign(level, { decision: action === 'Approve' ? 'Approved' : 'Rejected', comments: text(comments), decidedAt: new Date().toISOString(), decidedby: actor.email });
  if (action === 'Reject') track.status = 'Rejected';
  else if (track.index + 1 === track.levels.length) track.status = 'Approved';
  else track.index++;
  return { tracks, status: action === 'Reject' ? 'Rejected' : tracks.every(t => t.status === 'Approved') ? 'Approved' : 'Pending' };
}
const fingerprint = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
module.exports = { text, plain, equal, fieldCatalog, policies, valueAt, castValue, changesFor, selectWorkflow, review, fingerprint };
