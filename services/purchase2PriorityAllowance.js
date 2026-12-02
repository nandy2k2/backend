const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function priorityFilter(colid, email, priority, now = new Date(), id) {
  const filter = { colid, requestedbyemail: new RegExp('^' + escape(String(email).trim()) + '$', 'i'), priority, ...(id ? { _id: { $ne: id } } : {}) };
  if (priority === 'Urgent') {
    const start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    filter.createdAt = { $gte: start, $lt: new Date(start.getTime() + 7 * 86400000) };
  } else filter.status = { $nin: ['Completed', 'PO Generated', 'Rejected', 'Cancelled', 'Canceled', 'Closed'] };
  return filter;
}
async function allowance(Model, colid, email) {
  if (!String(email || '').trim()) throw Error('Requester email is required');
  const now = new Date();
  const counts = await Promise.all(['Urgent', 'Critical'].map(priority => Model.countDocuments(priorityFilter(colid, email, priority, now))));
  return { Normal: { limit: null, remaining: null }, Urgent: { limit: 5, used: counts[0], remaining: Math.max(0, 5 - counts[0]) }, Critical: { limit: 2, used: counts[1], remaining: Math.max(0, 2 - counts[1]) } };
}
module.exports = { priorityFilter, allowance };
