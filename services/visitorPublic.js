const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const text = v => typeof v === 'string' ? v.trim() : '';
const hash = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const secret = () => { if (!process.env.JWT_SECRET) throw Error('Visitor forms require server authentication configuration'); return process.env.JWT_SECRET; };
const mac = v => crypto.createHmac('sha256', secret()).update(v).digest('hex');
const sign = (purpose, data, expiresIn) => jwt.sign({ purpose, ...data }, secret(), { expiresIn });
function verify(token, purpose) {
  try { const data = jwt.verify(text(token), secret()); if (data.purpose !== purpose) throw Error(); return data; }
  catch { throw Object.assign(Error('The form session expired. Please complete the security check again.'), { status: 401 }); }
}
function challenge(formkey) {
  const a = crypto.randomInt(1, 10), b = crypto.randomInt(1, 10), nonce = crypto.randomBytes(16).toString('hex');
  return { question: `${a} + ${b} = ?`, token: sign('visitor-captcha', { formkey, nonce, proof: mac(`${nonce}:${a + b}`) }, '10m') };
}
function authorize(formkey, token, answer) {
  const data = verify(token, 'visitor-captcha');
  if (data.formkey !== formkey || !/^\d{1,2}$/.test(text(answer)) || mac(`${data.nonce}:${text(answer)}`) !== data.proof) throw Object.assign(Error('Incorrect security answer'), { status: 400 });
  return sign('visitor-form-session', { formkey, nonce: data.nonce }, '30m');
}
function formSession(token, key) { const d = verify(token, 'visitor-form-session'); if (d.formkey !== key) throw Object.assign(Error('Invalid form session'), { status: 403 }); return d; }
const receiptToken = (formid, nonce) => mac(`visitor-receipt:${formid}:${nonce}`);
function photoProof(url, colid, session) { return sign('visitor-photo', { url, colid, nonce: session.nonce, formkey: session.formkey }, '30m'); }
function photoUrl(body, form, session) {
  if (!body.photo) return '';
  const p = verify(body.photoproof, 'visitor-photo');
  if (p.url !== body.photo || Number(p.colid) !== Number(form.colid) || p.formkey !== form.publickey || p.nonce !== session.nonce) throw Object.assign(Error('Upload the photo again for this form'), { status: 400 });
  return p.url;
}
function publicPayload(body, form, host, session) {
  const out = {};
  const fields = ['visitorname', 'visitorphone', 'visitoremail', 'organization', 'visitoridtype', 'visitoridno', 'purpose', 'vehicletype', 'vehicleno', 'itemsbrought', 'remarks'];
  for (const f of fields) { out[f] = text(body[f]); if (out[f].length > (f === 'remarks' ? 3000 : 500)) throw Error('A form field is too long'); }
  if (!out.visitorname || !/^[+\d\s()-]{7,25}$/.test(out.visitorphone) || !/^\d{7,15}$/.test(out.visitorphone.replace(/\D/g, '')) || !out.purpose) throw Error('Visitor name, valid phone number and purpose are required');
  if (out.visitoremail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.visitoremail)) throw Error('Enter a valid email address');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(body.visitdate))) throw Error('Select a valid visit date');
  const visitdate = new Date(body.visitdate + 'T00:00:00+05:30');
  if (!Number.isFinite(visitdate.getTime()) || new Date(visitdate.getTime() + 19800000).toISOString().slice(0, 10) !== body.visitdate) throw Error('Select a valid visit date');
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  if (body.visitdate < today) throw Error('Visit date cannot be in the past');
  return { ...out, visitdate, colid: form.colid, publicformid: form._id, photo: photoUrl(body, form, session),
    gate: form.gate || '', whomtomeet: host.name, whomtomeetemail: host.email, department: host.department || '',
    approvalstatus: 'Pending', passstatus: 'Requested', status: 'Active', name: out.visitorname, user: 'Public visitor form' };
}
const institution = i => ({ institutionname: i?.institutionname || '', address: i?.address || '', logolink: i?.logolink || '' });
function publicRecord(r) {
  const fields = ['gatepassno', 'visitorname', 'visitdate', 'photo', 'organization', 'purpose', 'department', 'whomtomeet', 'gate', 'approvalstatus', 'approvedby', 'approvedat', 'approvalremarks', 'passstatus', 'intime', 'outtime'];
  return Object.fromEntries(fields.map(f => [f, r[f] ?? '']));
}
async function actor(req, paths) {
  let token, a;
  try {
    token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), secret());
    if (token.purpose) throw Error();
    a = await require('./linkedInstitutionSession').actor(token);
    if (!a || !a.colid || /^Student$/i.test(a.role) || a.status === 0 || /^yes$/i.test(a.isdisabled || '')) throw Error();
    const current = await require('../Models/user').findOne({ _id: a._id, colid: a.authenticationcolid || a.colid }).select('status isdisabled').lean();
    if (!current || current.status === 0 || /^yes$/i.test(current.isdisabled || '')) throw Error();
  } catch { throw Object.assign(Error('Please log in again'), { status: 401 }); }
  if (paths) {
    let allowed = /^Sysadmin$/i.test(a.role);
    for (const path of paths) {
      if (allowed) break;
      const denied = await require('../Models/userPageExclusion').exists({ colid: a.colid, userid: a._id, role: a.role, denied: path });
      if (!denied && (/^All$/i.test(a.role) || await require('../Models/menuaccessds').exists({ colid: a.colid, role: a.role, path, access: 'Allow' }) || await require('./additionalAccess').hasPage(a, path))) allowed = true;
    }
    if (!allowed) throw Object.assign(Error('Visitor management access required'), { status: 403 });
  }
  return a;
}
// These are process-local abuse limits, in addition to the signed security check.
const attempts = new Map();
function limit(req, kind, maximum) {
  const now = Date.now();
  for (const [key, item] of attempts) if (item.until < now) attempts.delete(key);
  const key = `${kind}:${req.ip}`;
  const item = attempts.get(key) || { count: 0, until: now + 10 * 60000 };
  if (item.count >= maximum || attempts.size > 20000) throw Object.assign(Error('Too many requests. Please try again later.'), { status: 429 });
  item.count++; attempts.set(key, item);
}
async function notify(row) {
  await require('../Models/userinboxnotification').create({ colid: row.colid, recipient: row.whomtomeetemail,
    title: 'Visitor approval requested', text: `${row.visitorname} has requested a visit.`, link: '/visitor-approval' });
}
module.exports = { text, hash, sign, verify, challenge, authorize, formSession, receiptToken, photoProof, publicPayload, institution, publicRecord, actor, limit, notify };
