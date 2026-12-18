const text = value => String(value ?? '').trim();
const courseKey = row => [row.semester, row.coursecode, row.coursetype || 'Theory'].map(text).join('||');
const context = row => Object.fromEntries(['academicyear', 'regulation', 'programcode'].map(key => [key, text(row[key])]));
const matches = (a, b) => Object.entries(context(a)).every(([key, value]) => text(b[key]) === value);
const active = row => !/^(Inactive|No|Disabled)$/i.test(text(row.status));
function progressFor(course) {
  const sum = course.assessment.reduce((total, row) => total + (Number(row.weightage) || 0), 0);
  const percentage = Math.round(sum * 10000) / 100;
  const output = { assessment: { percentage, value: sum, total: 1, complete: course.assessment.length > 0 && Math.abs(sum - 1) < .000001, count: course.assessment.length, detail: `${percentage}% weightage` } };
  for (const key of ['workload', 'syllabus', 'material', 'lessonplan', 'sequence', 'assignments']) {
    const count = (course[key] || []).length;
    output[key] = { percentage: count ? 100 : 0, value: count ? 1 : 0, total: 1, complete: count > 0, count, detail: key === 'workload' ? `${count} faculty assignment${count === 1 ? '' : 's'}` : `${count} ${count === 1 ? 'entry' : 'entries'}` };
  }
  return output;
}
function assemble(assignment, programs, maps, assessments, syllabuses, extra = {}) {
  const program = programs.find(row => text(row.programcode) === text(assignment.programcode) && text(row.year) === text(assignment.academicyear))
    || programs.find(row => text(row.programcode) === text(assignment.programcode) && !text(row.year));
  const unique = new Map();
  maps.filter(row => matches(assignment, row) && active(row)).forEach(row => {
    const key = courseKey(row);
    if (!unique.has(key)) unique.set(key, { ...row, key, assessment: [], syllabus: [] });
  });
  const courses = [...unique.values()].sort((a, b) => text(a.semester).localeCompare(text(b.semester), undefined, { numeric: true }) || text(a.coursecode).localeCompare(text(b.coursecode)));
  for (const course of courses) {
    const same = row => matches(assignment, row) && text(row.semester) === text(course.semester) && text(row.coursecode) === text(course.coursecode);
    course.assessment = assessments.filter(row => same(row) && active(row) && text(row.assessmentcomponent) && (!text(row.componenttype) || text(row.componenttype).toLowerCase() === text(course.coursetype).toLowerCase()));
    course.syllabus = syllabuses.filter(row => same(row) && (!text(row.coursetype) || text(row.coursetype).toLowerCase() === text(course.coursetype).toLowerCase()) && (text(row.syllabus) || text(row.chaptercontent) || text(row.sourcefilelink)));
    const typed = row => same(row) && active(row) && (!text(row.coursetype) || text(row.coursetype).toLowerCase() === text(course.coursetype).toLowerCase());
    course.workload = (extra.workload || []).filter(row => typed(row) && text(row.facultyemail));
    for (const [key, kind] of [['material', 'Course Material'], ['lessonplan', 'Lesson Plan'], ['assignments', 'Assignment']]) course[key] = (extra.resources || []).filter(row => typed(row) && row.resourcetype === kind);
    course.sequence = (extra.sequence || []).filter(typed);
    course.progress = progressFor(course);
    course.complete = Object.values(course.progress).every(row => row.complete);
  }
  const expected = Number(program?.totalcredits) || 0;
  const credits = courses.reduce((sum, row) => sum + (Number(row.credit) || 0), 0);
  const syllabusCount = courses.filter(row => row.syllabus.length).length;
  const assessmentCount = courses.filter(row => row.progress.assessment.complete).length;
  const complete = courses.length > 0 && expected > 0 && Math.abs(credits - expected) < 0.001 && courses.every(row => row.complete);
  const semesters = [...new Set([...courses.map(row => text(row.semester)), ...Array.from({ length: Math.min(100, Math.max(0, Number(program?.noofsemesters) || 0)) }, (_, index) => String(index + 1))])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { _id: String(assignment._id), ...context(assignment), program: program?.program || assignment.program, institution: program?.institution || '', expectedCredits: expected, credits, syllabusCount, assessmentCount, courseCount: courses.length, complete, semesters, courses };
}
module.exports = { assemble, context, courseKey, progressFor };
