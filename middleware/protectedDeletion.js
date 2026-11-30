const { timingSafeEqual, createHash } = require('node:crypto');
function protectedDeletionPath(path, method = 'POST') {
  path = String(path || '').split('?')[0].toLowerCase();
  if (method === 'OPTIONS' || !(/delete|remove|destroy|\/del(?:\/|$)|delusers|usersdel/.test(path) || method === 'DELETE')) return false;
  const ledger = /studentledger|ledgerstud|ledgerentry/.test(path);
  const attendance = /attendan|hrattendance|hr-biometric|biometric-attendance/.test(path) || /\/(?:deleteclass[^/]*|removeallowedipsds|deletesalarysettings?ds)/.test(path) || /^\/(?:api\/v\d+\/)?class(?:es|new|enr)?(?:\/|$)/.test(path);
  const timetable = /timetable|examschedule|wcolschedule/.test(path);
  const users = /(?:^|\/)(?:[^/]*delete(?:all|bulk|role|roleyr)?user[^/]*|ds1(?:bulk)?deleteuser|mbusers[^/]*|user(?:s|-|data|document|custom|profile|bank|consent)[^/]*|non-?student-user[^/]*|student-data-[^/]*|student-dynamic-filter[^/]*|student\/|studentmanagement\/|manage-(?:all-)?users\/)/.test(path)
    || /\/(?:deletestudent|deletestudentsprogramcode|deletestudents|deletestudentds)$/.test(path);
  return ledger || attendance || timetable || users;
}
function protectedDeletion(req, res, next) {
  if (!protectedDeletionPath(req.originalUrl || req.url, req.method)) return next();
  const password = req.get('x-delete-password');
  const expected = 'Pablo1803';
  const hash = value => createHash('sha256').update(String(value || '')).digest();
  if (!password || !timingSafeEqual(hash(password), hash(expected))) return res.status(password ? 403 : 428).json({ code: 'DELETE_PASSWORD_REQUIRED', message: password ? 'Incorrect deletion password. Nothing was deleted.' : 'Enter the deletion password to continue. Nothing was deleted.' });
  next();
}
module.exports = { protectedDeletionPath, protectedDeletion };
