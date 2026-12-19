const hr = require('./hrManagement');
const text = value => typeof value === 'string' ? value.trim() : '';
function beds(room, assignments = [], requests = []) {
  const count = Number(room.noofbeds);
  if (!Number.isInteger(count) || count < 1 || count > 10000) return [];
  const occupied = new Set([...assignments, ...requests].filter(row => String(row.roomid) === String(room._id)).map(row => Number(row.bedno)));
  return Array.from({ length: count }, (_, i) => i + 1).filter(bed => !occupied.has(bed));
}
function decision(row, actorid, action) {
  if (row.status !== 'Pending' || String(row.levels[row.step]?.userid) !== String(actorid) || String(row.studentid) === String(actorid)) throw Error('This application is not assigned to your current approval level');
  if (!['Approved', 'Rejected'].includes(action)) throw Error('Select Approve or Reject');
  if (action === 'Rejected') return { status: 'Rejected', currentreviewerid: '', currentreviewer: '' };
  const step = row.step + 1;
  if (step === row.levels.length) return { status: 'Approved', currentreviewerid: '', currentreviewer: '', approvedat: new Date() };
  return { status: 'Pending', step, currentreviewerid: row.levels[step].userid, currentreviewer: row.levels[step].email };
}
const identity = student => ({ $or: [{ studentid: student._id }, { studentemail: new RegExp('^' + String(student.email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') }] });
module.exports = { beds, decision, identity, text, route: hr.route };
