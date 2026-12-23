const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const S = require('../services/coordinatorSetupRules'), templates = require('../../ep3-main/src/pages/onboardingTemplates.json');
const P = x => ({ year: '2026-27', program: 'BSc Physics', programcode: 'BSC', ...x }), errors = (x, c) => S.cleanProgram(P(x), c).errors;

test('Program master: required fields, year, repeated code, order of the years', () => {
  assert.deepEqual(errors({}), {}); assert.deepEqual(Object.keys(errors({ year: '', program: ' ', programcode: '' })).sort(), ['program', 'programcode', 'year']);
  for (const y of ['2026-28', '26-27', '2026-2028']) assert.match(errors({ year: y }).year, /2026-27/); for (const y of ['2026', '2026-2027', '2099-00']) assert.equal(S.validYear(y), true);
  const others = [{ year: '2026-27', programcode: 'bsc', program: 'Old' }]; assert.match(errors({}, { others }).programcode, /Old already uses/); assert.deepEqual(errors({ year: '2027-28' }, { others }), {});
  assert.deepEqual(errors({ totalcredits: 90 }, { others, before: P() }), {}, 'an old repeat does not stop an edit of something else');
  assert(errors({ introductionyear: '2026', discontinueyear: '2025' }).discontinueyear); assert(errors({ durationinyear: 3, maxallowedyear: 2 }).maxallowedyear); assert(errors({ durationinyear: 3, noofyears: 4 }).noofyears);
  assert(errors({ totalcredits: -1 }).totalcredits); assert(errors({ noofsemesters: 2.5 }).noofsemesters); assert(errors({ gender: 'x' }).gender); assert.equal(S.cleanProgram(P({ coursetype: 'odl' })).value.coursetype, 'ODL');
});
test('regulations and semesters: a repeated name is refused', () => { assert.match(S.cleanMaster('regulation', { name: 'r1' }, [{ name: 'R1' }]).errors.name, /already/); assert(S.cleanMaster('semester', {}).errors.name); assert.equal(S.cleanMaster('semester', { name: '1', active: 'Inactive' }).value.active, false); });
const row = x => ({ name: 'T100', kind: 'General', fullmarks: '100', component: 'Internal', componentmarks: '30', subcomponent: 'Test', set: 'Regular', subfullmarks: '30', scaledmarks: '30', questions: '3', ...x }), UE = { component: 'University', componentmarks: '70', subcomponent: 'Paper', subfullmarks: '100', scaledmarks: '70' };
test('marks structures from Excel: rows make one structure, and any error refuses all of it', () => {
  const ok = S.structuresFromRows([row(), row(UE)]); assert.deepEqual(ok.errors, {}); assert.deepEqual(ok.drafts[0].doc.components.map(c => [c.code, c.fullmarks, c.subcomponents[0].scaledmarks]), [['C1', 30, 30], ['C2', 70, 70]]);
  const short = S.structuresFromRows([row(), row({ ...UE, scaledmarks: '60' })]); assert.equal(short.drafts.length, 0); assert.match(short.errors[0], /scale to 60 of 70/); assert.equal(short.errors[0], short.errors[1]);
  assert.match(S.structuresFromRows([row()], ['t100']).errors[0], /already exists/); assert.match(S.structuresFromRows([row({ kind: 'Pharmacy' })]).errors[0], /E, M, I and V/); assert.match(S.structuresFromRows([row({ set: 'x' })]).errors[0], /Regular or Remedial/);
  const ph = S.structuresFromRows([row({ name: 'P', kind: 'Pharmacy', fullmarks: '30', component: 'e' })]); assert.deepEqual(ph.drafts[0].doc.components.map(c => c.code), ['E', 'M', 'I', 'V']);
});
test('templates carry samples that the server refuses until replaced', () => {
  for (const k of ['ac-programs', 'ac-structures', 'ac-masters']) { const t = templates[k]; assert(t.samples.length); for (const s of t.samples) for (const h of Object.keys(s)) assert(t.headers[h], `${k}: ${h}`); }
  const read = k => templates[k].samples.map(s => Object.fromEntries(Object.entries(s).map(([h, v]) => [templates[k].headers[h], v])));
  for (const r of read('ac-programs')) assert.deepEqual(S.cleanProgram(r).errors, {}); const st = read('ac-structures'); assert.match(S.structuresFromRows(st).errors[0], /sample row/); assert.deepEqual(S.structuresFromRows(st.map(r => ({ ...r, name: r.name.replace(/^Sample /, '') }))).errors, {});
});
test('the coordinator dashboard opens no old page, and AI help knows the setup screens', () => {
  const dir = path.join(__dirname, '../../ep3-main/src/pages'); for (const f of fs.readdirSync(dir).filter(x => /^Academic(Coordinator|Setup|Structures).*\.jsx$/.test(x) && !/test/.test(x))) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /MasterFrame|<iframe/, f);
  assert.match(JSON.stringify(require('../services/aiHelpKnowledge')), /Setup on Academic coordinator dashboard 2/);
});
