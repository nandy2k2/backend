// Student search of Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2/students). Search words are sent in the
// body, so names and phone numbers do not end up in server logs.
const S = require('../services/studentProfile');
function attach(router, { run, oid }) {
  router.post('/students/search', run(async (req, res, a) => res.json(await S.search(a, req.body?.q))));
  router.get('/students/:id', run(async (req, res, a) => res.json(await S.profile(a, oid(req.params.id)))));
  return { summary: a => S.summary(a) };
}
module.exports = { attach };
