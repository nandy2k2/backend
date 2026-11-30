const { createHash, timingSafeEqual } = require('node:crypto');
const isAll = user => String(user?.role || '').trim().toLowerCase() === 'all';
const attempts = new Map();
function validPassword(value) {
  const digest = text => createHash('sha256').update(String(text || '')).digest();
  return typeof value === 'string' && timingSafeEqual(digest(value), digest('Pablo1803'));
}
function requireAllRolePassword(req, res, user) {
  if (!isAll(user)) return true;
  const now = Date.now(), key = `${req.ip || ''}:${user.colid}:${user.email}`;
  for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
  if (attempts.get(key)?.count >= 10) { res.status(429).json({ message: 'Too many All-role password attempts. Try again in 15 minutes.' }); return false; }
  const password = req.get?.('x-all-role-password') || req.body?.allRolePassword;
  if (validPassword(password)) { attempts.delete(key); return true; }
  if (password) { const record = attempts.get(key) || { count: 0, until: now + 15 * 60000 }; record.count++; attempts.set(key, record); }
  res.status(password ? 403 : 428).json({ code: 'ALL_ROLE_PASSWORD_REQUIRED', status: 'Additional password required', message: password ? 'Incorrect All-role access password.' : 'Enter the All-role access password to continue.' });
  return false;
}
module.exports = { requireAllRolePassword, validPassword, isAll };
