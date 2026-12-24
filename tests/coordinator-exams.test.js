const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
process.env.JWT_SECRET ||= 'test';
const jwt = require('jsonwebtoken'), R = require('../services/coordinatorExamRules'), X = require('../services/facultyExamRules'), ai = require('../services/examAi');
const M = n => require(`../Models/${n}`), read = f => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const q = (id, x) => ({ _id: id, questiontext: id, questiontype: 'MCQ', marks: 10, cos: ['CO1'], bloomlevels: ['Apply'], ...x }), exam = x => ({ _id: 'e1', examname: 'Mid', examcode: 'M1', academicyear: '2026-27', program: 'BSc', programcode: 'BSC', semester: '1', course: 'Optics', coursecode: 'P1', user: 'asha@x.in', username: 'Asha', status: 'Published', starttime: new Date(0), endtime: new Date(1), sections: [{ sectionname: 'A', questions: [q('q1'), q('q2', { cos: ['CO2'], bloomlevels: [] })] }], ...x });
const attempt = (regno, a, b, x) => ({ _id: regno, examid: 'e1', regno, submittime: new Date(), status: 'Graded', totalmarks: 20, marksobtained: a + b, answers: [['q1', a], ['q2', b]].map(([questionid, marksobtained]) => ({ _id: questionid, questionid, marksobtained, maxmarks: 10, gradingstatus: 'Graded' })), ...x });
const waiting = attempt('R3', 0, 0, { status: 'Submitted' }); waiting.answers[1].gradingstatus = 'Pending';

test('attainment: share of students above the pass mark decides the level, waiting responses are left out', () => {
  const d = R.attainment([exam()], [attempt('R1', 8, 2), attempt('R2', 6, 9), waiting], 'co'), by = Object.fromEntries(d.rows.map(r => [r.outcome, r])); assert.equal(d.waiting, 1); assert.deepEqual([by.CO1.share, by.CO1.level, by.CO1.count], [100, 'Level 3', 2]); assert.deepEqual([by.CO2.share, by.CO2.level], [50, 'Level 2']);
  const bloom = R.attainment([exam()], [attempt('R1', 8, 2)], 'bloom'); assert.deepEqual(bloom.rows.map(r => r.outcome), ['Apply', R.NONE]); assert.equal(R.outcomes([exam()], [attempt('R1', 8, 2)]).co.find(c => c.label === 'CO1').percentage, 80);
});
test('levels must not overlap or leave a gap', () => {
  assert.deepEqual(R.cleanLevels(R.LEVELS, 50).errors, {}); assert.match(R.cleanLevels([{ name: 'a', min: 0, max: 50 }, { name: 'b', min: 50, max: 100 }], 50).errors.levels, /overlap/); assert.match(R.cleanLevels([{ name: 'a', min: 0, max: 30 }, { name: 'b', min: 50, max: 100 }], 50).errors.levels, /gap/); assert(R.cleanLevels(R.LEVELS, 101).errors.threshold); assert.equal(R.levelOf(39.995, R.LEVELS), 'Level 1');
});
test('release: dates in order, a day alone is the whole day, the state follows the dates', () => {
  assert(R.cleanRelease({ startdate: '2027-02-02', enddate: '2027-02-01' }).errors.enddate); const day = R.cleanRelease({ startdate: '2027-02-01', enddate: '2027-02-01' }); assert.deepEqual(day.errors, {}); assert(R.cleanRelease({ active: 'perhaps' }).errors.active);
  assert.deepEqual([null, { active: 'No' }, { active: 'Yes' }, { active: 'Yes', startdate: new Date(9e12) }, { active: 'Yes', enddate: new Date(5) }].map(r => R.releaseState(r)), ['Not released', 'Hidden', 'Visible', 'Scheduled', 'Closed']);
});
test('Excel rows find one exam and one question', () => {
  const list = [exam(), exam({ _id: 'e2', coursecode: 'P2' })], row = { academicyear: '2026-27', examcode: 'm1' }; assert.match(R.findExam(row, list).error, /course code/); assert.equal(R.findExam({ ...row, coursecode: 'p2' }, list).exam._id, 'e2'); assert.equal(R.findExam({ ...row, examcode: 'SAMPLE-E1' }, list).error, R.SAMPLE); assert.match(R.findExam({ ...row, academicyear: '2025-26' }, list).error, /No exam/);
  const qs = R.questionsOf(exam()); assert.deepEqual(['1', 'Q2', '2.0', '3'].map(v => R.findQuestion(qs, v)?._id), ['q1', 'q2', 'q2', undefined]); assert.deepEqual(R.cleanMapping({ cos: 'co1', bloomlevels: 'apply' }, ['CO1']).value, { cos: ['CO1'], bloomlevels: ['Apply'] }); assert(R.cleanMapping({ cos: 'CO9' }, ['CO1']).errors.cos); assert(R.cleanMark({ maxmarks: 5 }, 6).error); assert(R.cleanMark({ maxmarks: 5 }, '').error);
});
test('a new exam code never repeats one of another person', () => {
  const v = X.cleanExam({ examname: 'E', starttime: '2027-01-10 10:00', endtime: '2027-01-10 12:00', durationminutes: 60, questions: [] }, { course: { coursecode: 'P1', academicyear: '2026-27' }, codes: ['P1-E1'] }).value; assert.notEqual(v.examcode, 'P1-E1'); assert(X.cleanExam({ examname: 'E', examcode: 'p1-e1', starttime: '2027-01-10 10:00', endtime: '2027-01-10 12:00', durationminutes: 60, questions: [] }, { course: { coursecode: 'P1' }, codes: ['P1-E1'] }).errors.examcode);
});
test('AI: every provider needs its model, only the chosen provider is asked, no other is tried', async t => {
  assert(ai.choice({ provider: 'Bard' }).errors.provider); assert(ai.choice({ provider: 'claude' }).errors.model); assert(ai.choice({ provider: 'Ollama' }).errors.ollamaConfigId); assert.deepEqual(ai.choice({ provider: 'OpenAI', model: 'gpt-5' }).errors, {});
  const rows = [{ type: 'Gemini', apikey: 'g', active: 'Yes' }, { type: 'ChatGPT', apikey: 'one', active: 'Yes' }, { type: 'ChatGPT', apikey: 'two', active: 'Yes', default: 'Yes' }]; t.mock.method(M('aiconfigurationds'), 'find', f => { assert.equal(f.colid, 7); return { sort: () => ({ lean: async () => rows }) }; });
  const asked = [], old = ai.deps.cloud; t.after(() => { ai.deps.cloud = old; }); ai.deps.cloud = async (key, o) => { asked.push([key, o.provider, o.model, o.messages[0].text]); return '```json\n[{"questionid":"a1","marksobtained":3}]\n```'; };
  assert.deepEqual(await ai.marks(7, { provider: 'OpenAI', model: 'gpt-5' }, [{ _id: 'a1', questiontext: 'Why?', answertext: 'Because', maxmarks: 5 }], ''), [{ questionid: 'a1', marksobtained: 3 }]); assert.deepEqual(asked[0].slice(0, 3), ['two', 'OpenAI', 'gpt-5']);
  await assert.rejects(ai.ask(7, { provider: 'Claude', model: 'claude-sonnet-5-6' }, 's', 'm'), /no active Claude key/); assert.equal(asked.length, 1); assert.throws(() => ai.parse('Sorry'), /expected form/);
});
test('the API: a login is needed, and a limited coordinator cannot reach other programs', async t => {
  const express = require('express'), app = express(); app.use(express.json()); app.use('/c', require('../controllers/academicCoordinator')); const server = app.listen(0); t.after(() => server.close()); await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/c`; for (const p of ['/online/counts', '/online/groups', '/online/release', '/online/activity', '/online/outcomes', '/exams']) assert.equal((await fetch(url + p)).status, 401, p); assert.equal((await fetch(`${url}/exams/save`, { method: 'POST' })).status, 401);
  const own = read('backend-main/controllers/coordinatorExams.js'); assert(!/onlineexamds'\)\.find\(\{ colid[^}]*\}\)/.test(own)); assert(/F\.seen\(a, x\)/.test(own)); assert(jwt);
});
test('updates of an exam keep its owner', () => {
  const s = read('backend-main/controllers/facultyExams.js'); for (const l of s.split('\n').filter(x => /Exam\.(updateOne|findOneAndUpdate)/.test(x))) assert(!/\$set: \{[^}]*user/.test(l), l.slice(0, 120)); assert(/user: owner\.email, username: owner\.name/.test(s));
});
test('the section opens no old page; help and AI help cover every card', () => {
  const page = read('ep3-main/src/pages/CoordinatorExams.jsx'), model = read('ep3-main/src/pages/coordinatorExamModel.js'), help = read('ep3-main/src/help/academicCoordinator.json'), know = read('backend-main/services/aiHelpKnowledge.js'); assert(!/MasterFrame|<iframe|window\.open|href=/.test(page));
  for (const name of ['Online examination', 'Course group exam', 'Online exam responses', 'Online exam report', 'Online examination report', 'Online examination details', 'Online details CO Bloom', 'Bloom CO summary', 'CO attainment', 'Bloom attainment', 'Exam publish admin', 'Transfer marks 2']) { assert(model.includes(`'${name}'`), name); assert(help.includes(name), `help: ${name}`); assert(know.includes(name), `AI help: ${name}`); }
});
