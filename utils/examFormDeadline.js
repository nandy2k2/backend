const { fineToday } = require('./conductExamFine');

function examFormDeadline(schedule, now = new Date()) {
  const date = schedule?.lastdate ? new Date(schedule.lastdate) : null;
  const deadline = date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
  if (!deadline) return { locked: true, deadline: '', message: 'Exam form last date is not configured. Please contact the administrator.' };
  const locked = fineToday(now) > deadline;
  return { locked, deadline, message: locked ? `Exam form filling is closed. The last date was ${deadline}.` : '' };
}

module.exports = { examFormDeadline };
