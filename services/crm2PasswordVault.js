// Reversible, encrypted copy of a CRM 2 lead portal password so authorised staff can view it.
// Login still checks the scrypt hash; this copy is AES-256-GCM encrypted with CRM2_PASSWORD_KEY
// (falls back to a key derived from JWT_SECRET). If the key changes, old copies can no longer be opened.
const crypto = require('node:crypto');
const key = () => crypto.createHash('sha256').update(String(process.env.CRM2_PASSWORD_KEY || `${process.env.JWT_SECRET || ''}:crm2-lead-password`)).digest();
function seal(password) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(password), 'utf8'), cipher.final()]);
  return `v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${data.toString('hex')}`;
}
function open(vault) {
  const [v, iv, tag, data] = String(vault || '').split(':');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'hex')), decipher.final()]).toString('utf8');
  } catch { return null; }
}
// What staff can see about a stored password: 'Set' (viewable), 'Encrypted' (hash only) or 'Not set'.
function reveal(lead) {
  if (!lead?.password) return { state: 'Not set', password: null };
  if (!String(lead.password).startsWith('scrypt:')) return { state: 'Set', password: String(lead.password) };
  const plain = open(lead.passwordvault);
  return plain === null ? { state: 'Encrypted', password: null } : { state: 'Set', password: plain };
}
module.exports = { seal, open, reveal };
