const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const R = require('../services/recruitRules'), read = f => fs.readFileSync(path.join(__dirname, f), 'utf8'), day = n => new Date(Date.now() + n * 864e5 + 198e5).toISOString().slice(0, 10);
test('stages: ready sets are valid and interview weights make 100', () => {
  for (const k of ['standard', 'technical', 'ugc']) { const s = R.makeStages(k); assert.equal(s.filter(x => x.kind === 'Interview').reduce((n, x) => n + x.weight, 0), 100, k); assert.deepEqual(R.cleanStages(s).errors, {}, k); }
  const s = R.makeStages('standard').map(x => ({ ...x, weight: x.kind === 'Interview' ? 40 : 0 })); assert(Object.keys(R.cleanStages(s).errors).length);
});
test('interview clash needs a shared person or place at the same time', () => {
  const a = { date: day(1), start: '10:00', end: '10:30', venue: 'Room 1', mode: 'In person', candidateid: 'c1', members: [{ email: 'x@y.z' }] }; assert(R.clash({ ...a, candidateid: 'c2', start: '10:15', end: '10:45' }, [a])); assert(!R.clash({ ...a, candidateid: 'c2', start: '10:30', end: '11:00' }, [a]));
});
test('ready letters use only known details', () => { assert.equal(R.READY_TEMPLATES.length, 4); for (const t of R.READY_TEMPLATES) assert.deepEqual(R.cleanTemplate(t).errors, {}, t.name); assert(Object.keys(R.cleanTemplate({ name: 'A', subject: 'B', body: 'Dear {{wrong}}, a long enough letter body.' }).errors).length); });
test('UGC tables add up to 100', () => { for (const t of Object.values(R.TABLES)) assert.equal(t.grad[0][1] + t.pg[0][1] + t.phd + t.netmax + t.publications + 10 + 3, 100, t.name); /* + 10 teaching experience + 3 awards */ });
test('menu, routes, help, AI help and access are in place', () => {
  const app = read('../../ep3-main/src/App.js'), menu = read('../../ep3-main/src/pages/menuall.js'), pages = require('../services/aiHelpPages.json'), help = read('../../ep3-main/src/pages/HelpDocumentationPages.jsx'), ai = read('../services/aiHelpKnowledge.js'), server = read('../app.js');
  for (const r of ['/recruitment-dashboard', '/recruitment-my-interviews']) { assert(app.includes(`path="${r}"`)); assert(menu.includes(`["${r}"`)); assert(pages.some(p => p.path === r)); } for (const r of ['/job-openings/:colid', '/job-apply/:publicid', '/job-offer/:token', '/recruitment-score/:token']) assert(app.includes(`path="${r}"`));
  assert(help.includes('Recruitment Dashboard: Offer Letter And Joining')); assert(ai.includes('recruitment_dashboard_new')); for (const p of ['/api/v2/recruitment-dashboard', '/api/v2/recruitment-panel', '/api/v2/public/recruitment']) assert(server.includes(p));
});
test('staff API refuses a request without login', async () => {
  const app = require('express')(); app.use('/r', require('../controllers/recruitDash')); const s = app.listen(0); try { const r = await fetch(`http://127.0.0.1:${s.address().port}/r/summary`); assert.equal(r.status, 401); } finally { s.close(); }
});
