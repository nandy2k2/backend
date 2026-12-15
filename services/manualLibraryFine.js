function dates(now = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const yesterday = new Date(Date.parse(`${day}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return { day, yesterday, due: new Date(`${yesterday}T00:00:00+05:30`) };
}
function amount(value) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+(\.\d{1,2})?$/.test(String(value)) || !Number.isSafeInteger(Math.round(Number(value) * 100)) || Number(value) <= 0) throw Error('Enter a positive amount with no more than two decimal places');
  return Math.round(Number(value) * 100) / 100;
}
function payload(student, actor, value, key, now = new Date()) {
  const fine = amount(value);
  if (!student.regno || !student.name || !student.academicyear) throw Error('Student enrollment number, name and academic year are required in User master');
  return { colid: actor.colid, name: actor.name || actor.email, user: actor.email, student: student.name, regno: student.regno, academicyear: student.academicyear, admissionyear: student.admissionyear, institution: student.institution, program: student.program, programcode: student.programcode, semester: student.semester, regulation: student.regulation, feegroup: 'Library fine', feecategory: 'Library fine', feeitem: 'Library fine', amount: fine, balance: fine, paid: 0, concession: 0, duedate: dates(now).due, classdate: now, status: 'Added', feeid: `LIBFINE-${key}`, libraryfinekey: key, comments: 'Manual library fine' };
}
module.exports = { dates, amount, payload };
