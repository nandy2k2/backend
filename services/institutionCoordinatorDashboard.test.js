const test = require('node:test');
const assert = require('node:assert/strict');
const { assemble } = require('./institutionCoordinatorDashboard');
const assignment = { _id: 'A', academicyear: '2026-27', regulation: 'R', programcode: 'P', program: 'Program' };
const base = { ...assignment, semester: '1', coursecode: 'C', course: 'Course', coursetype: 'Theory', credit: 3 };
test('coverage deduplicates mapped courses and isolates year/regulation/type', () => {
  const result = assemble(assignment, [{ programcode: 'P', year: '2026-27', totalcredits: 5, noofsemesters: 2 }], [base, { ...base }, { ...base, coursetype: 'Practical', credit: 2 }, { ...base, regulation: 'old', credit: 99 }], [{ ...base, assessmentcomponent: 'Mid', componenttype: 'Theory', weightage: 1 }, { ...base, assessmentcomponent: 'Practical', componenttype: 'Practical', weightage: 1 }], [{ ...base, syllabus: 'Topic' }]);
  assert.equal(result.credits, 5); assert.equal(result.courseCount, 2);
  assert.equal(result.assessmentCount, 2); assert.equal(result.syllabusCount, 1);
  assert.equal(result.complete, false); assert.deepEqual(result.semesters, ['1', '2']);
});
test('complete requires matching credits and nonempty coverage for every course', () => {
  const program = [{ programcode: 'P', year: '2026-27', totalcredits: 3 }];
  const components = [{ ...base, assessmentcomponent: 'Mid', componenttype: 'Theory', weightage: 1 }];
  const syllabus = [{ ...base, syllabus: 'Topic' }];
  assert.equal(assemble(assignment, program, [base], components, syllabus).complete, false);
  const extra = { workload: [{ ...base, facultyemail: 'faculty@test' }], resources: ['Course Material', 'Lesson Plan', 'Assignment'].map(resourcetype => ({ ...base, resourcetype })), sequence: [{ ...base }] };
  assert.equal(assemble(assignment, program, [base], components, syllabus, extra).complete, true);
  assert.equal(assemble(assignment, [], [base], components, syllabus).complete, false);
  assert.equal(assemble(assignment, program, [{ ...base, credit: 4 }], components, syllabus).complete, false);
  assert.equal(assemble(assignment, program, [base], components, [{ ...base, syllabus: '' }]).syllabusCount, 0);
});
test('assessment progress requires exactly 100 percent; absent, inactive and unrelated records do not complete sections', () => {
  const components = [.2, .3].map(weightage => ({ ...base, assessmentcomponent: 'Test', componenttype: 'Theory', weightage }));
  const extra = { workload: [{ ...base, facultyemail: 'other@test', regulation: 'Old' }], resources: [{ ...base, resourcetype: 'Course Material', status: 'Inactive' }, { ...base, resourcetype: 'Assignment' }], sequence: [{ ...base, coursetype: 'Practical' }] };
  const row = assemble(assignment, [], [base], components, [], extra).courses[0];
  assert.equal(row.progress.assessment.percentage, 50); assert.equal(row.progress.assessment.complete, false);
  assert.equal(row.progress.workload.complete, false); assert.equal(row.progress.material.complete, false);
  assert.equal(row.progress.assignments.complete, true); assert.equal(row.progress.sequence.complete, false);
  const over = assemble(assignment, [], [base], [...components, { ...components[0], weightage: .8 }], []).courses[0];
  assert.equal(over.progress.assessment.percentage, 130); assert.equal(over.progress.assessment.complete, false);
});
