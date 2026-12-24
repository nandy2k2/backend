const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const pages = path.join(__dirname, '../../ep3-main/src/pages'), read = f => fs.readFileSync(path.join(pages, f), 'utf8');
test('the section figures are behind the login guard and only on the coordinator dashboard', () => {
  const A = require('../controllers/academicCoordinator'), paths = r => r.stack.filter(l => l.route).map(l => l.route.path);
  assert(paths(A).includes('/sections')); assert(!paths(A.build({ faculty: true, page: '/x' })).includes('/sections'));
  const at = A.stack.findIndex(l => l.route?.path === '/sections'); assert(A.stack.slice(0, at).some(l => !l.route), 'guard comes first');
});
test('the dashboard shows the sections as cards, and AI help knows them', () => {
  assert.match(read('AcademicCoordinatorDashboard2.jsx'), /<CoordinatorSectionCards /); for (const f of ['StudentPromotions.jsx', 'TeachingSchemes.jsx', 'CoordinatorExams.jsx']) assert.doesNotMatch(read(f), /CardLink|EntryCard/);
  assert.match(JSON.stringify(require('../services/aiHelpKnowledge')), /three section cards with figures/);
});
