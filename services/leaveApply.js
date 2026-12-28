// Menu Teacher > Leave apply: the same rules as HR > Apply leave, checked field by field.
const D = require('./onboardingDesk'), { text, key, day, daysBetween } = D;
const OPEN = ['Applied', 'In Approval', 'Approved'], show = d => text(d).split('-').reverse().join('-'), num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const inDays = n => `${n} day${n === 1 ? '' : 's'}`, words = v => (['string', 'number'].includes(typeof v) ? String(v).replace(/\r/g, '').trim() : '');
// Leave types say which roles may take them: All, or names with commas.
const allowed = (type, role) => { const l = text(type.roles || 'All').split(',').map(key).filter(Boolean); return !l.length || l.includes('all') || l.includes(key(role)); };
// The balance of the cycle, or else the latest one of that leave type.
const balanceOf = (balances, leavetype, cyclename) => { const own = balances.filter(b => key(b.leavetype) === key(leavetype)); return own.find(b => key(b.cyclename) === key(cyclename)) || own.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0] || null; };
// New joinee rule: the closest match of role and leave type, then the longest wait.
function waiting(rules, role, leavetype, joined, from) {
  const fits = (r, v) => key(r) === 'all' || key(r) === key(v), score = r => (key(r.role) === key(role) ? 2 : 0) + (key(r.leavetype) === key(leavetype) ? 2 : 0);
  const rule = rules.filter(r => fits(r.role, role) && fits(r.leavetype, leavetype)).sort((a, b) => score(b) - score(a) || num(b.coolingoffdays) - num(a.coolingoffdays))[0], wait = num(rule?.coolingoffdays); if (wait <= 0) return '';
  const start = D.dayOf(joined); if (!start) return 'Your joining date is not in your user record, so this leave cannot be checked. Ask HR to add it.';
  const done = from < start ? -1 : daysBetween(start, from) - 1; return done < wait ? `This leave can be taken ${inDays(wait)} after joining` : '';
}
// x: { types, cycles, rules, balances, applications, me, levels }. spent: days already used by other rows of the same file.
function check(b = {}, x, { hasFile, spent = 0 } = {}) {
  const errors = {}, from = day(b.fromdate), to = day(b.todate), cycle = x.cycles.find(c => key(c.cyclename) === key(b.cyclename)), type = x.types.find(t => key(t.leavetype) === key(b.leavetype)), link = words(b.documentlink);
  if (!cycle) errors.cyclename = text(b.cyclename) ? 'This leave cycle is not active' : 'Choose the leave cycle'; if (!type) errors.leavetype = text(b.leavetype) ? 'This leave type is not available for you' : 'Choose the leave type';
  if (!from) errors.fromdate = from === null ? 'From date is not a valid date' : 'Enter the from date'; if (!to) errors.todate = to === null ? 'To date is not a valid date' : 'Enter the to date'; else if (from && to < from) errors.todate = 'To date is before the from date'; else if (from && daysBetween(from, to) > 366) errors.todate = 'Apply for at most 366 days at a time';
  const reason = words(b.reason), employeecomment = words(b.employeecomment), days = from && to && !errors.todate ? daysBetween(from, to) : 0; if (!reason) errors.reason = 'Enter the reason'; else if (reason.length > 500) errors.reason = 'Write at most 500 letters'; if (employeecomment.length > 1000) errors.employeecomment = 'Write at most 1,000 letters';
  if (link && !/^https?:\/\/[^\s]+$/i.test(link)) errors.documentlink = 'Enter a full link that starts with https://'; else if (type && /^yes$/i.test(text(type.documentrequired)) && !link && !hasFile) errors.document = `${type.leavetype} needs a document`;
  const balance = type && cycle ? balanceOf(x.balances, type.leavetype, cycle.cyclename) : null;
  if (days) {
    const hit = x.applications.find(a => OPEN.includes(a.status) && a.fromdate <= to && a.todate >= from); if (hit) errors.fromdate = `You already have ${text(hit.leavetype)} from ${show(hit.fromdate)} to ${show(hit.todate)} (${hit.status})`;
    if (type && cycle && !errors.leavetype) { const wait = waiting(x.rules, x.me.role, type.leavetype, x.me.joiningdate, from), left = num(balance?.balance) - spent; if (wait) errors.leavetype = wait; else if (!balance) errors.leavetype = `You have no ${type.leavetype} balance. Ask HR to add it.`; else if (left < days) errors.leavetype = `Only ${inDays(Math.max(0, left))} of ${type.leavetype} left, and this is ${inDays(days)}`; }
  }
  if (!x.levels.length) errors.approver = 'Your leave approver is not set. Ask HR to set it in Leave Hierarchy.';
  return { value: { cyclename: cycle?.cyclename || '', leavetype: type?.leavetype || '', fromdate: from || '', todate: to || '', days, reason, employeecomment, documentlink: link }, errors, balance };
}
// plans: { classId: text } or one text for all classes.
function plans(classes, given) { const errors = {}, value = new Map(); for (const c of classes) { const id = String(c._id), t = words(typeof given === 'string' ? given : given && typeof given === 'object' ? given[id] : ''); if (!t) errors[`plan.${id}`] = 'Enter the plan for this class'; else if (t.length > 500) errors[`plan.${id}`] = 'Write at most 500 letters'; else value.set(id, t); } return { value, errors }; }
const canWithdraw = a => a.status === 'Applied' && (a.approvals || []).length > 0 && a.approvals.every(l => l.status === 'Pending');
module.exports = { OPEN, allowed, balanceOf, waiting, check, plans, canWithdraw, show, text, key };
