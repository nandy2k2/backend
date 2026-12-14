const jwt = require('jsonwebtoken');
const denied = (status, message) => Object.assign(Error(message), { status });
async function actor(req) {
  let token;
  try { token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); }
  catch { throw denied(401, 'Log in again before checking plagiarism'); }
  if (token.purpose || typeof token.user !== 'string') throw denied(401, 'A verified login is required');
  const login = await require('../services/linkedInstitutionSession').actor(token);
  if (!login) throw denied(401, 'A verified login is required');
  const user = await require('../Models/user').findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled').lean();
  if (!user || /^Student$/i.test(user.role) || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) throw denied(403, 'Faculty or administrator access is required');
  if (req.body.colid && Number(req.body.colid) !== Number(login.colid)) throw denied(403, 'Institution scope does not match your login');
  return { ...user, colid: login.colid };
}
async function authorize(user, assignment) {
  if (/^Sysadmin$/i.test(user.role)) return;
  const owned = String(assignment.facultyemail || '').toLowerCase() === String(user.email || '').toLowerCase();
  for (const path of owned ? ['/neplmscourseworkspace', '/neplmsadminresources'] : ['/neplmsadminresources']) {
    if (await require('../Models/userPageExclusion').exists({ colid: user.colid, userid: user._id, role: user.role, denied: path })) continue;
    if (/^All$/i.test(user.role) || owned && path === '/neplmscourseworkspace' ||
      await require('../Models/menuaccessds').exists({ colid: user.colid, role: user.role, path, access: 'Allow' }) ||
      await require('../services/additionalAccess').hasPage(user, path)) return;
  }
  throw denied(403, 'Only the assignment faculty or an authorized resource administrator may check plagiarism');
}
module.exports = { actor, authorize };
