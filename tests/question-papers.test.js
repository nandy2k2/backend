const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const Q = require('../services/questionPaperRules'), X = require('../services/facultyExamRules'), R = require('../services/academicCoordinatorRules');
const mcq = x => ({ type: 'MCQ', text: 'Unit of force?', marks: 1, options: [{ text: 'Newton', iscorrect: true }, { text: 'Watt' }], ...x }), errors = (kind, q, ctx) => Q.cleanQuestion(kind, q, ctx).errors;
const paper = [{ _id: 's1', name: 'Section A', type: 'MCQ', questions: [{ _id: 'q1', text: 'Unit of  force?', table: [] }] }];

test('sections: a name, once in a paper, of a type the paper takes', () => {
  assert(Q.cleanSection('exam', { name: ' ' }).errors.name); assert.match(Q.cleanSection('exam', { name: 'section a', type: 'MCQ' }, paper).errors.name, /already/); assert.deepEqual(Q.cleanSection('exam', { name: 'Section B', type: 'Descriptive', instructions: 'Any five' }, paper), { value: { name: 'Section B', type: 'Descriptive', instructions: 'Any five' }, errors: {} });
  assert(Q.cleanSection('quiz', { name: 'B', type: 'Descriptive' }).errors.type);
});
test('questions: text, marks, options, links and outcomes are checked', () => {
  assert.deepEqual(errors('exam', mcq()), {}); assert.deepEqual(Object.keys(errors('exam', { type: 'MCQ', text: '', marks: 0, image: 'javascript:1', cos: ['CO9'], bloom: ['Think'] }, { cos: [{ conumber: 'CO1' }] })).sort(), ['bloom', 'cos', 'image', 'marks', 'options', 'text']);
  const two = mcq({ options: [{ text: 'a', iscorrect: true }, { text: 'b', iscorrect: true }] }); assert.match(errors('exam', two).options, /only one/); assert.deepEqual(errors('quiz', two), {}); assert.match(errors('exam', mcq({ options: [{ text: 'a' }, { text: 'b' }, { text: '', iscorrect: true }] })).options, /empty/);
  assert.match(errors('quiz', { type: 'Descriptive', text: 'x', marks: 1 }).type, /only MCQ/); assert(errors('exam', mcq({ drawing: 'data:text/html;base64,AA' })).drawing); assert(errors('exam', mcq({ table: Array(31).fill(['a']) })).table);
});
test('questions: the same question twice is refused, with a picture it is allowed', () => {
  assert.match(errors('exam', mcq(), { sections: paper }).text, /already in Section A/); assert.deepEqual(errors('exam', mcq(), { sections: paper, id: 'q1' }), {}); assert.deepEqual(errors('exam', mcq({ image: 'https://x.in/a.png' }), { sections: paper }), {});
});
test('editing keeps what the screen does not show, in the fields of each kind', () => {
  const old = { _id: 'q', questiontext: 'Old', questionhtml: '<b>Old</b>', attachments: [{ url: 'u' }], options: [{ _id: 'o1', optiontext: 'Newton' }] }, d = Q.questionDoc('exam', Q.cleanQuestion('exam', mcq({ table: [['a'], ['b', 'c']] }), { old }).value, old);
  assert.equal(d._id, 'q'); assert.equal(d.questionhtml, ''); assert.equal(d.attachments.length, 1); assert.equal(d.options[0]._id, 'o1'); assert.deepEqual(d.tabledata, [['a', ''], ['b', 'c']]);
  const quiz = Q.questionDoc('quiz', Q.cleanQuestion('quiz', mcq({ link: 'https://x.in/v' })).value, { imageName: 'n.png' }); assert.deepEqual([quiz.question, quiz.score, quiz.videoLink, quiz.imageName], ['Unit of force?', 1, 'https://x.in/v', 'n.png']);
  const cos = [{ conumber: 'CO1', co: 'Know' }], w = Q.questionDoc('descriptive', Q.cleanQuestion('descriptive', { type: 'Descriptive', text: 'Explain', marks: 5, cos: ['co1'], bloom: ['apply'] }, { cos }).value, null, cos); assert.deepEqual([w.conumber, w.co, w.bloomlevel, w.marks], ['CO1', 'Know', 'Apply', 5]);
});
test('Excel: rows go to their section, new sections are added, repeats and samples are refused', () => {
  const row = (question, x) => ({ question, questiontype: 'MCQ', marks: 1, optiona: 'a', optionb: 'b', correct: 'B', ...x }), { rows, fresh } = Q.checkRows('exam', [row('One'), row('one'), row('Unit of force?'), row('Sample: x'), row('Why?', { section: 'Part 2', questiontype: 'Written', correct: '' }), row('How?', { section: 'part 2', correct: '1' })], { sections: paper, cos: [], target: paper[0] });
  assert.deepEqual(rows.map(r => !!r.error), [false, true, true, true, false, false]); assert.equal(rows[0].section, 'Section A'); assert.deepEqual(rows[0].value.options.map(o => o.iscorrect), [false, true]); assert.deepEqual(fresh, ['Part 2']); assert.equal(rows[4].value.type, 'Descriptive'); assert.equal(rows[5].value.options[0].iscorrect, true);
  assert.match(Q.checkRows('quiz', [row('Two', { questiontype: 'Descriptive' })], { sections: paper, cos: [] }).rows[0].error, /only MCQ/);
});
test('the other editors keep empty sections, and an inactive quiz may wait for its questions', () => {
  const old = { status: 'Draft', sections: [{ _id: 'a', sectionname: 'A', sectiontype: 'Descriptive', instructions: 'i', questions: [] }] }, v = X.cleanExam({ examname: 'E', starttime: '2027-01-10 10:00', endtime: '2027-01-10 12:00', durationminutes: 60, questions: [] }, { old, course: { coursecode: 'P1' } }); assert.deepEqual(v.errors, {}); assert.equal(v.value.sections[0].instructions, 'i');
  const quiz = { title: 'Q', startdatetime: '2027-01-10 10:00', enddatetime: '2027-01-10 11:00', questions: [] }, t = { teachers: [{ email: 'a@x.in' }] }; assert(R.clean('quiz', quiz, t).errors.questions); assert.deepEqual(R.clean('quiz', { ...quiz, status: 'Inactive' }, t).errors, {});
});
test('both dashboards have the screen, the help and AI help cover it', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8'); for (const f of ['AcademicCoordinatorDashboard2', 'FacultyDashboard3', 'FacultyExams']) assert(read(`ep3-main/src/pages/${f}.jsx`).includes("from './QuestionPaper'"), f);
  for (const f of ['academicCoordinator', 'facultyDashboard']) assert(/Add section/.test(read(`ep3-main/src/help/${f}.json`)), f); assert((read('backend-main/services/aiHelpKnowledge.js').match(/Save and open questions/g) || []).length >= 2);
});
