const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const logic = require('../utils/assignmentPlagiarismReview');
const text = (start, count) => Array.from({ length: count }, (_, i) => 'word' + (start + i)).join(' ');
const submission = { _id: 'target', assignmentid: 'assignment', regno: 'R1', email: 'student@test', comments: text(0, 40) };
function model(peers, total = peers.length) {
  return { queries: [], async countDocuments(q) { this.queries.push(q); return total; }, find(q) {
    this.queries.push(q); let limit;
    return { select() { return this; }, sort() { return this; }, limit(n) { limit = n; return this; }, lean: async () => peers.slice(0, limit) };
  } };
}
const extract = async s => ({ content: s.comments || '', attachmentStatus: 'No attachment', truncated: false });
const review = (peers, extra = {}) => logic.reviewSubmission({ submission, assignment: {}, colid: 30, checkedby: 'faculty@test', Model: model(peers), extract, ...extra });
test('identical text gives 100%; punctuation/case normalize without AI estimation', async () => {
  const result = await review([{ _id: 'peer', comments: submission.comments.toUpperCase().replaceAll(' ', ', ') }]);
  assert.equal(result.percentage, 100); assert.equal(result.matchedWords, 40); assert.equal(result.checkedby, 'faculty@test'); assert.equal(result.status, 'Completed');
});
test('partial matching measures target word coverage, not document count', async () => {
  const result = await review([{ _id: 'peer', comments: text(0, 20) + ' ' + text(100, 30) }]);
  assert.equal(result.percentage, 50); assert.equal(result.matchedWords, 20);
});
test('overlapping matches from several submissions count once', async () => {
  const result = await review([{ _id: 'p1', comments: text(0, 25) }, { _id: 'p2', comments: text(15, 25) }, { _id: 'p3', comments: text(0, 40) }]);
  assert.equal(result.percentage, 100); assert.equal(result.matchedWords, 40); assert.equal(result.comparedReferences, 3);
});
test('assignment prompt text is excluded and cannot create a similarity penalty', async () => {
  const result = await review([{ _id: 'peer', comments: text(0, 10) + ' ' + text(100, 30) }], { assignment: { description: text(0, 10) } });
  assert.equal(result.excludedPromptWords, 10); assert.equal(result.eligibleWords, 30); assert.equal(result.percentage, 0);
  const insufficient = await review([], { assignment: { description: submission.comments } }); assert.equal(insufficient.percentage, null); assert.equal(insufficient.status, 'Insufficient readable content');
});
test('unavailable evidence differs from a measured zero', async () => {
  const empty = await review([]); assert.equal(empty.percentage, null); assert.equal(empty.status, 'No comparable submissions');
  const noMatch = await review([{ _id: 'p', comments: text(100, 40) }]); assert.equal(noMatch.percentage, 0); assert.equal(noMatch.status, 'Completed');
});
test('corpus query is assignment/tenant scoped and excludes this student and submission', async () => {
  const Model = model([{ _id: 'p', comments: text(0, 40) }]); await review([], { Model });
  const q = Model.queries[0]; assert.equal(q.colid, 30); assert.equal(q.assignmentid, 'assignment'); assert.equal(q._id.$ne, 'target'); assert.equal(q.$and[0].regno.$ne, 'R1'); assert.equal(q.$and[1].email.$not.test('STUDENT@test'), true);
});
test('truncated corpus, failed files and readable comments are reported as partial', async () => {
  const result = await review([{ _id: 'p', comments: text(0, 40) }], { Model: model([{ _id: 'p', comments: text(0, 40) }], 100), extract: async s => ({ content: s.comments, attachmentStatus: 'Attachment not inspected', truncated: true }) });
  assert.equal(result.percentage, 100); assert.equal(result.partial, true); assert.equal(result.status, 'Partial comparison'); assert.equal(result.totalReferences, 100); assert.equal(result.comparedReferences, 1);
});
test('unreadable peers never produce a fabricated zero', async () => {
  const result = await review([{ _id: 'p', comments: '' }]); assert.equal(result.percentage, null); assert.equal(result.unreadableReferences, 1);
});
test('matching evidence is an exact excerpt of target text; source output is bounded', async () => {
  const result = await review(Array.from({ length: 10 }, (_, i) => ({ _id: 'p' + i, comments: text(0, 40) })));
  assert.equal(result.sources.length, 5); assert.ok(result.sources.every(s => s.excerpts.every(e => submission.comments.includes(e))));
});
test('read failures are explicit and no unsafe external fetch is attempted', async () => {
  const result = await review([], { extract: async () => { throw Error('AWS unavailable'); } }); assert.equal(result.status, 'Check failed'); assert.equal(result.percentage, null);
});
const Submission = require('../Models/neplmsassignmentsubmissionds'), Resource = require('../Models/neplmsresourceds'), Config = require('../Models/aiconfigurationds');
const access = require('../utils/assignmentReviewAccess'), controller = require('../controllers/neplmsctlrds');
const originals = [Submission.findOne, Submission.findOneAndUpdate, Resource.findOne, Config.findOne, access.actor, access.authorize, logic.reviewSubmission, global.fetch];
afterEach(() => { [Submission.findOne, Submission.findOneAndUpdate, Resource.findOne, Config.findOne, access.actor, access.authorize, logic.reviewSubmission, global.fetch] = originals; });
function evaluationMocks({ stale = false, forbid = false } = {}) {
  const record = { ...submission, fullmarks: 10, updatedAt: new Date('2026-12-14T00:00:00Z') }; let saved;
  access.actor = async () => ({ _id: 'faculty', colid: 30, name: 'Faculty', email: 'faculty@test' });
  access.authorize = async () => { if (forbid) throw Object.assign(Error('Not assigned'), { status: 403 }); };
  Submission.findOne = async q => { assert.equal(q.colid, 30); return record; };
  Resource.findOne = q => { assert.equal(q.colid, 30); return { lean: async () => ({ fullmarks: 10, facultyemail: 'faculty@test' }) }; };
  Config.findOne = () => ({ sort() { return this; }, lean: async () => ({ apikey: 'mock' }) });
  global.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ marks: 8, comments: 'Meets rubric' }) }] } }] }) });
  logic.reviewSubmission = async () => ({ checked: true, percentage: 100, status: 'Completed' });
  Submission.findOneAndUpdate = async (q, op) => { assert.equal(q.colid, 30); assert.equal(q.updatedAt, record.updatedAt); saved = op.$set; return stale ? null : { ...record, ...saved }; };
  return { get saved() { return saved; } };
}
const response = () => ({ code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
test('controller saves percentage/report as additional fields without changing marks based on similarity', async () => {
  const h = evaluationMocks(), res = response(); await controller.aiEvaluateAssignmentSubmission({ body: { id: 'target', checkPlagiarism: true } }, res);
  assert.equal(res.code, 200); assert.equal(h.saved.plagiarismpercentage, 100); assert.equal(h.saved.marks, 8); assert.equal(h.saved.facultycomments, 'Meets rubric'); assert.equal(h.saved.gradedby, 'Faculty'); assert.equal(h.saved.plagiarismreview.checked, true);
});
test('stale evaluations cannot overwrite changed submissions', async () => {
  evaluationMocks({ stale: true }); const res = response(); await controller.aiEvaluateAssignmentSubmission({ body: { id: 'target', checkPlagiarism: true } }, res); assert.equal(res.code, 409);
});
test('unauthorized faculty cannot compare other students or start evaluation', async () => {
  const h = evaluationMocks({ forbid: true }), res = response(); await controller.aiEvaluateAssignmentSubmission({ body: { id: 'target', checkPlagiarism: true } }, res); assert.equal(res.code, 403); assert.equal(h.saved, undefined);
});
