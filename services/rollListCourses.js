const clean = value => String(value ?? '').trim();
function semesterKey(value) {
  const term = clean(value).split('/')[0].trim().toUpperCase();
  const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
  return String(roman[term] || (/^\d+$/.test(term) ? Number(term) : term));
}
function courseData(raw) {
  const data = Object.fromEntries(['branch', 'semester', 'course', 'coursecode'].map(field => [field, clean(raw[field])]));
  data.semester = semesterKey(data.semester);
  if (Object.values(data).some(value => !value)) throw new Error('Branch, semester, course and course code are required');
  for (const field of ['theory', 'practical', 'iap', 'iat']) {
    const value = clean(raw[field] || 'No');
    if (!/^(yes|no)$/i.test(value)) throw new Error(`${field} must be Yes or No`);
    data[field] = /^yes$/i.test(value) ? 'Yes' : 'No';
  }
  if (!['theory', 'practical', 'iap', 'iat'].some(field => data[field] === 'Yes')) throw new Error('Enable at least one component');
  return data;
}
function courseSubjects(courses) {
  return courses.flatMap(row => [['theory', 'Th'], ['practical', 'Pr'], ['iap', 'IAP'], ['iat', 'IAT']].filter(([field]) => row[field] === 'Yes').map(([, type]) => ({ course: row.course, coursecode: row.coursecode, type })));
}
module.exports = { semesterKey, courseData, courseSubjects };
