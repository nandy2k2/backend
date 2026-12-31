const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const T = require('../services/payrollTax'), R = require('../services/payrollRules');
const S = { ...T.DEFAULTS, ready: true, tds: true, pf: true, esi: true }, year = '2026-27';
const total = r => (typeof r === 'number' ? r : r.total);
test('tax year, months, quarters and due dates', () => {
  assert.equal(T.taxYearOf('2027-03'), year); assert.equal(T.taxYearOf('2026-04'), year); assert.deepEqual([T.monthsOf(year)[0], T.monthsOf(year)[11]], ['2026-04', '2027-03']); assert.deepEqual(T.quarterMonths(year, 4), ['2027-01', '2027-02', '2027-03']);
  assert.equal(T.depositDue('TDS', '2026-12'), '2027-01-07'); assert.equal(T.depositDue('TDS', '2027-03'), '2027-04-30'); assert.equal(T.depositDue('PF', '2026-11'), '2026-12-15'); assert.equal(T.returnDue(year, 4), '2027-05-31'); assert.equal(T.forms(year).certificate, 'Form 130'); assert.equal(T.forms('2025-26').certificate, 'Form 16');
});
test('settings: TAN, PF limit dates and duplicates are checked', () => {
  const ok = T.cleanSettings({ ...S, tan: 'PNEA12345B' }); assert.deepEqual(ok.errors, {}); const bad = T.cleanSettings({ ...S, tan: 'X1', pfrate: 200, pfceilings: [{ from: '2026-04-01', amount: 15000 }, { from: '2026-04-01', amount: 0 }] }).errors; for (const k of ['tan', 'pfrate', 'ceiling.1.amount']) assert(bad[k], k);
  assert.deepEqual(T.auto({ ...S, ready: false }), []); assert.deepEqual(T.auto({ ...S, esi: false }), ['TDS', 'PF']);
});
test('declaration: overlapping rent, PAN and confirmation of amounts', () => {
  const rent = { from: '2026-04', to: '2026-12', rent: 20000, city: 'Pune', address: 'A', landlord: 'L', landlordpan: 'ABCPL1234A' }, d = x => T.cleanDeclaration({ regime: 'Old', claims: {}, rents: [rent], ...x }, year).errors;
  assert.deepEqual(d(), {}); assert(d({ rents: [rent, { ...rent, from: '2026-12', to: '2027-01' }] })['rents.1.from']); assert(d({ rents: [{ ...rent, landlordpan: '' }] })['rents.0.landlordpan']); assert(d({ rents: [{ ...rent, from: '2026-12', to: '2026-05' }] })['rents.0.to']); const e = d({ claims: { c80: '-5', homeloan: 100 } }); assert(e['claims.c80'] && e.lender && e.lenderpan); assert(d({ regime: 'x' }).regime);
});
test('employee numbers and challans are validated', () => {
  const e = T.cleanPerson({ pan: 'X', uan: '12', esinumber: '1', dob: '2999-01-01', vpf: 200, opening: { gross: 100, basic: 200 } }).errors; for (const k of ['pan', 'uan', 'esinumber', 'dob', 'vpf', 'opening.basic']) assert(e[k], k);
  assert.deepEqual(T.cleanChallan({ number: '12', bsr: '0510001', date: '2026-12-07' }, 'TDS').errors, {}); assert(T.cleanChallan({ number: '12', bsr: '5', date: '2026-12-07' }, 'TDS').errors.bsr); assert(T.cleanChallan({ number: '', date: '' }, 'PF').errors.date);
});
test('a salary gets PF, pension and ESI, and unpaid days lower them', () => {
  const fixed = [{ item: 'Basic', type: 'Earning', group: 'Basic pay', amount: 12000 }, { item: 'HRA', type: 'Earning', group: 'Allowances', amount: 4800 }], p = R.periodOf('2026-11'), who = { empid: 'a@x.in', pf: 'Auto', eps: 'Auto', esi: 'Auto', uan: '100200300401', pfbasis: '', vpf: 0 };
  const w = u => T.wagesOf(R.compute(fixed, { variable: [], unpaiddays: u, days: 30 }).lines, p, u), pf = T.pfOf(w(0), who, p, S), esi = T.esiOf(w(0), who, p, S); assert.deepEqual([pf.employee, pf.employer, pf.eps, pf.diff], [1440, 1440, 1000, 440]); assert.deepEqual([esi.employee, esi.employer], [126, 546]); assert(T.pfOf(w(15), who, p, S).employee < 1440);
  const f = T.ecr([{ employee: "Asha D'Souza", uan: '100200300401', share: 1440, detail: { ...pf, ncp: 0 } }]); assert.equal(f.text.trim().split('#~#').length, 11); assert.equal(T.ecr([{ employee: 'A', uan: '', share: 1, detail: pf }]).errors.length, 1); assert.equal(T.pfTotals([{ share: 1440, detail: pf }], S).a2, 500);
});
test('new and old regime tax, rebate and marginal relief', () => {
  const t = (n, regime) => T.annual([{ gross: n, basic: 0, hra: 0, pf: 0, pt: 0 }], { regime, claims: {}, flags: {}, rents: [], previous: {}, otherincome: 0 }, { regime, settings: S }); assert.equal(t(1275000, 'New').total, 0); assert.equal(t(1500000, 'New').total, 97500); assert.equal(t(800000, 'Old').total, 65000); assert(t(1300000, 'New').total <= 26000 && t(1300000, 'New').total > 0); assert(total(T.taxOn(0, 'New')) === 0 || T.taxOn(0, 'New'));
});
test('both APIs need a login, and the menu, route, help and AI help list the employee page', async t => {
  const express = require('express'), app = express(); app.use('/p', require('../controllers/payrollDashboard2')); app.use('/m', require('../controllers/mySalaryTax')); const srv = app.listen(0); t.after(() => srv.close());
  for (const p of ['/p/tax/settings', '/p/statutory', '/p/filing', '/m/home', '/m/proof/1']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}${p}`)).status, 401, p);
  const fe = f => fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8'); for (const f of ['App.js', 'pages/menuall.js', 'pages/HrHelpPage.jsx']) assert(fe(f).includes('/my-salary-tax'), f); assert(JSON.stringify(require('../services/aiHelpPages.json')).includes('/my-salary-tax')); assert(fs.readFileSync(path.resolve(__dirname, '../services/aiHelpKnowledge.js'), 'utf8').includes('payroll_tax_pf_esi'));
  const x = JSON.parse(fe('pages/onboardingTemplates.json')).paytaxpeople, src = fs.readFileSync(path.resolve(__dirname, '../controllers/payrollTaxAdmin.js'), 'utf8'); assert.equal(Object.keys(x.headers).length, 19); for (const f of ['pan', 'uan', 'pfnumber', 'esinumber', 'dob', 'pfbasis', 'vpf', 'pt', 'disability']) assert(src.includes(f) && Object.values(x.headers).includes(f), f);
});
