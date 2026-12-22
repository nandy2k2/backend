const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const T = require('../services/ayurvedaDummyContent'), S = require('../services/ayurvedaDummyData'), E = require('../services/ayurvedaExamRules'), C = require('../services/preExamAyurvedaConductRules');

test('dummy question papers are complete, with four different options and one right answer', () => {
  for (const c of T.COURSES.filter(x => !x.practical)) {
    const p = T.paperFor(c); C.cleanQuestions(p.questions, true); assert.equal(p.key.length, 20);
    p.questions.slice(0, 20).forEach((q, i) => { assert.equal(new Set(q.options).size, 4, `${c.course} ${q.no}`); assert.ok(q.options['ABCD'.indexOf(p.key[i])]); });
  }
});
test('dummy marks fit the pattern and add up', () => {
  for (const [total, mcq] of [[28, 5], [43, 8], [67, 12], [82, 16]]) assert.equal(E.cleanEntry({ answers: T.answersFor(total, mcq) }, E.defaultPattern, 'question').total, total);
  assert.throws(() => T.answersFor(100, 5), /do not fit/);
  assert.deepEqual(T.omrAnswers(['A', 'D'], 1), ['A', 'A']);
});
test('academic year starts in June', () => { assert.equal(S.academicYear('2026-12-22'), '2026-27'); assert.equal(S.academicYear('2026-03-01'), '2025-26'); });
test('handlers are called with the acting user, and a refusal stops the step', async () => {
  const router = require('express').Router(); router.use((req, res) => res.sendStatus(401));
  router.post('/:page/x/:id', async (req, res) => (req.body.bad ? res.status(409).json({ message: 'Refused' }) : res.json({ page: req.params.page, id: req.params.id, colid: req.actor.colid })));
  assert.deepEqual(await S.call(router, { colid: 7 }, 'post', '/p/x/5', {}), { page: 'p', id: '5', colid: 7 });
  await assert.rejects(S.call(router, { colid: 7 }, 'post', '/p/x/5', { bad: 1 }), /Refused/);
  await assert.rejects(S.call(router, {}, 'get', '/none'), /No page handler/);
});
test('page is mounted, limited to All and Sysadmin, in the Settings menu and in help', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), route = '/settings-ayurveda-exam-dummy-data', c = read('controllers/ayurvedaDummyData.js');
  assert.match(read('app.js'), /ayurveda-exam-dummy-data/); assert.match(c, /\^\(All\|Sysadmin\)\$/); assert.doesNotMatch(c + read('services/ayurvedaDummyData.js'), /req\.body\??\.colid|User\.(create|update|insert|delete|save)|\.deps\.send|password/i);
  for (const f of ['../ep3-main/src/App.js', '../ep3-main/src/pages/menuall.js', '../ep3-main/src/pages/HelpDocumentationPages.jsx', 'services/aiHelpKnowledge.js']) assert.ok(read(f).includes(route), f);
});
