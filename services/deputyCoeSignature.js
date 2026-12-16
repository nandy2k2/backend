const User = require('../Models/user');
const Signature = require('../Models/usersignatureds');
const role = /^deputy\s*(?:coe|controller\s+of\s+examinations?)$/i;
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
module.exports = async colid => {
  const users = await User.find({ colid, role }).select('email').lean();
  const emails = [...new Set(users.map(user => String(user.email || '').trim()).filter(Boolean))];
  if (!emails.length) return null;
  return Signature.findOne({ colid, useremail: { $in: emails.map(email => new RegExp(`^${escape(email)}$`, 'i')) }, status: { $ne: 'Inactive' }, signaturelink: /^https?:\/\//i }).sort({ updatedAt: -1, createdAt: -1, _id: -1 }).select('username useremail signaturelink').lean();
};
