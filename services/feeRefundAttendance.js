const text = v => String(v ?? '').trim();
const SOURCES = [['attendance', 'Integrated LMS', 'status'], ['attendancenew', 'Attendance New', 'att'], ['neplmsattendanceds', 'NEP LMS', 'attendance']];
function normalize(row, source, statusField) {
  const value = row[statusField], mark = value === 1 || value === '1' ? 1 : value === 0 || value === '0' ? 0 : null;
  return { _id: `${source}:${row._id}`, source, academicyear: text(row.academicyear || row.year), programcode: text(row.programcode), semester: text(row.semester), course: text(row.course), coursecode: text(row.coursecode), type: text(row.type) || 'Regular', classid: text(row.classid), classdate: row.localclassdate || row.classdate || '', classtime: row.localclasstime || row.classtime || '', attendance: mark, status: mark === 1 ? 'Present' : mark === 0 ? 'Absent' : 'Unmarked', faculty: text(row.faculty), comments: text(row.comments) };
}
function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.source, row.academicyear, row.programcode, row.semester, row.coursecode || row.course, row.type]);
    if (!groups.has(key)) groups.set(key, { _id: key, source: row.source, academicyear: row.academicyear, programcode: row.programcode, semester: row.semester, course: row.course, coursecode: row.coursecode, type: row.type, total: 0, present: 0, absent: 0, unmarked: 0 });
    const g = groups.get(key); g.total++; if (row.attendance === 1) g.present++; else if (row.attendance === 0) g.absent++; else g.unmarked++;
  }
  return [...groups.values()].map(g => ({ ...g, percentage: g.present + g.absent ? Math.round(g.present / (g.present + g.absent) * 10000) / 100 : null })).sort((a, b) => `${a.academicyear}|${a.semester}|${a.coursecode}|${a.source}`.localeCompare(`${b.academicyear}|${b.semester}|${b.coursecode}|${b.source}`, undefined, { numeric: true }));
}
async function load(colid, student, { User, model }) {
  const warnings = [], rows = [];
  const safeRegno = text(student.regno) && await User.countDocuments({ colid, role: /^Student$/i, regno: student.regno }) === 1;
  const safeEmail = text(student.email) && await User.countDocuments({ colid, role: /^Student$/i, email: student.email }) === 1;
  if (!safeRegno) warnings.push('Enrollment number is missing or duplicated. Regno-only legacy attendance was excluded to avoid showing another student’s records.');
  let failures = 0, attempted = 0;
  await Promise.all(SOURCES.map(async ([name, source, field]) => {
    if (name !== 'neplmsattendanceds' && !safeRegno) return;
    attempted++;
    const identity = [{ studentid: student._id }];
    if (safeRegno) identity.push({ studentid: null, regno: student.regno });
    if (safeEmail) identity.push({ studentid: null, studentemail: student.email });
    const query = name === 'neplmsattendanceds' ? { colid, $or: identity } : { colid, regno: student.regno };
    try {
      const found = await model(name).find(query).select(`course coursecode classid classdate classtime localclassdate localclasstime academicyear year programcode semester type faculty comments ${field}`).lean();
      rows.push(...found.map(r => normalize(r, source, field)));
    } catch { failures++; warnings.push(`${source} attendance could not be loaded. Its records are not included.`); }
  }));
  if (failures === attempted) throw Error('Unable to load student attendance. Please try again');
  return { student: { _id: student._id, name: student.name, regno: student.regno, program: student.program, programcode: student.programcode }, records: rows, courses: summarize(rows), warnings };
}
module.exports = { SOURCES, normalize, summarize, load };
