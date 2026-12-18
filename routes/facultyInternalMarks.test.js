const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./facultyInternalMarks');
const Workload = require('../Models/workloadassignmentds');
const Assessment = require('../Models/assessmentcomponentds');
const Dates = require('../Models/facultyinternalmarksdatesds');
const controller = require('../controllers/conductexamcomponentallocationctlrds');
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
const actor = { colid: 30, email: 'faculty@test', name: 'Faculty' };
const course = { academicyear: '2026', regulation: 'R', programcode: 'P', semester: '1', coursecode: 'C' };
test('unassigned course cannot load assessment components', async () => {
  const original = Workload.exists;
  Workload.exists = async filter => { assert.equal(filter.colid, 30); assert.ok(filter.facultyemail.test(actor.email)); return null; };
  try {
    const res = response(); await handler('/components')({ actor, query: course }, res);
    assert.equal(res.code, 403); assert.match(res.body.message, /not assigned/);
  } finally { Workload.exists = original; }
});
test('save is blocked when faculty dates are missing', async () => {
  const originals = [Workload.exists, Assessment.findOne, Dates.findOne];
  Workload.exists = async () => true;
  Assessment.findOne = () => ({ lean: async () => course });
  Dates.findOne = () => ({ lean: async () => null });
  try {
    const res = response(); await handler('/save')({ actor, body: { assessmentid: 'id', examcode: 'E' } }, res);
    assert.equal(res.code, 403); assert.equal(res.body.allowed, false);
  } finally { [Workload.exists, Assessment.findOne, Dates.findOne] = originals; }
});
test('assigned course and open dates retain existing marks save handler', async () => {
  const originals = [Workload.exists, Assessment.findOne, Dates.findOne, controller.saveInternalMarks];
  Workload.exists = async () => true;
  Assessment.findOne = () => ({ lean: async () => course });
  Dates.findOne = () => ({ lean: async () => ({ startdate: '2000-01-01', enddate: '2099-12-31' }) });
  controller.saveInternalMarks = async (req, res) => res.json({ saved: true });
  try {
    const res = response(); await handler('/save')({ actor, body: { assessmentid: 'id', examcode: 'E' } }, res);
    assert.equal(res.body.saved, true);
  } finally { [Workload.exists, Assessment.findOne, Dates.findOne, controller.saveInternalMarks] = originals; }
});
