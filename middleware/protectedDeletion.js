const { validPassword } = require('../services/allRoleLogin');
const { scrypt, timingSafeEqual } = require('node:crypto');
const deriveKey = require('node:util').promisify(scrypt);
const { Password } = require('../Models/offerletter2ds');
const attempts = new Map();
function protectedDeletionPath(path, method = 'POST') {
  if (String(method).toUpperCase() === 'OPTIONS') return false;
  if (String(method).toUpperCase() === 'DELETE') return true;
  path = String(path || '').split('?')[0].toLowerCase();
  try { path = decodeURIComponent(path); } catch { /* The router rejects malformed paths. */ }
  // Viewing/searching/annotating deletion logs is not itself a deletion.
  path = path.replace(/\/delete-audit-log(?=\/|$)/g, '');
  return /delete|remove|destroy|delusers|usersdel|(?:^|\/)del(?:\/|$)/.test(path);
}
async function protectedDeletion(req, res, next) {
  if (!protectedDeletionPath(req.originalUrl || req.url, req.method)) return next();
  try {
    const actor = await require('../services/deleteAudit').actorFor();
    // A missing token cannot be used to hide a privileged user's actual role.
    if (!actor.colid || !actor.actoremail || !['Authenticated token', 'Server session'].includes(actor.identitysource)) return res.status(401).json({ message: 'A verified login is required for deletion. Please log in again.' });
    const privileged = /^(All|Sysadmin)$/i.test(String(actor.actorrole || '').trim());
    const now = Date.now(), key = `${req.ip || ''}:${actor.colid}:${actor.actoremail}`;
    for (const [key, record] of attempts) if (record.until <= now) attempts.delete(key);
    if (attempts.get(key)?.count >= 10) return res.status(429).json({ message: 'Too many incorrect deletion passwords. Try again in 15 minutes.' });
    const password = req.get('x-delete-password');
    let accepted = false;
    if (privileged) accepted = validPassword(password);
    else {
      const config = await Password.findOne({ colid: actor.colid, active: 'Yes' }).select('+passwordhash +salt').lean();
      if (!config) return res.status(403).json({ code: 'DELETE_ACCESS_PASSWORD_NOT_CONFIGURED', message: 'No active Access password is configured for this institution. Ask an administrator to configure Settings → Access password. Nothing was deleted.' });
      if (typeof password === 'string' && password.length >= 6 && password.length <= 256) {
        const stored = Buffer.from(config.passwordhash, 'hex');
        const supplied = await deriveKey(password, config.salt, 64);
        accepted = stored.length === supplied.length && timingSafeEqual(stored, supplied);
      }
    }
    if (accepted) { attempts.delete(key); return next(); }
    if (password) {
      const record = attempts.get(key) || { count: 0, until: now + 15 * 60000 };
      record.count++; attempts.set(key, record);
    }
    return res.status(password ? 403 : 428).json({ code: 'DELETE_PASSWORD_REQUIRED', message: password ? 'Incorrect deletion password. Nothing was deleted.' : privileged ? 'Enter the deletion password for All/Sysadmin access. Nothing was deleted.' : 'Enter the active Access password configured in Settings for this institution. Nothing was deleted.' });
  } catch {
    return res.status(503).json({ message: 'Unable to verify deletion permissions. Nothing was deleted.' });
  }
}
module.exports = { protectedDeletionPath, protectedDeletion };
