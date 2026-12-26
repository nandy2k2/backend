const test = require('node:test'), assert = require('node:assert/strict');
const ai = require('../services/crm2AiProvider'), form = require('../services/admissionFormAi'), Criteria = require('../Models/admissionvalidationcriteria'), Config = require('../Models/aiconfigurationds'), { AiKey } = require('../Models/crm2aiagentsds'), vault = require('../services/crm2PasswordVault');
const { validateApplicationWithAi } = require('../controllers/admissiondynamiccontroller');
const id = 'a'.repeat(24), chain = v => ({ select: () => chain(v), sort: () => chain(v), lean: async () => v }), KEY = 'secret-key-123456';
const wrap = { Claude: t => ({ content: [{ type: 'text', text: t }] }), OpenAI: t => ({ choices: [{ message: { content: t } }] }), Gemini: t => ({ candidates: [{ content: { parts: [{ text: t }] } }] }) }, host = { Claude: 'api.anthropic.com', OpenAI: 'api.openai.com', Gemini: 'generativelanguage.googleapis.com' };
const run = async body => { const out = { code: 200 }; await validateApplicationWithAi({ body: { colid: 5, formid: 'ug', name: 'Asha', ...body } }, { status(c) { out.code = c; return this; }, json(d) { out.data = d; } }); return out; };
const url = 'https://b.s3.ap-south-1.amazonaws.com/5/mark.pdf', failAnswer = JSON.stringify({ validationstatus: 'Fail', mandatorycriteriaresult: 'Fail', validationcomments: 'Low marks', criteriaissues: [{ criteriaType: 'Mandatory', tab: 'Education', field: 'Class 12', status: 'Fail', comment: 'Below 50' }] });

test('the form is checked by the chosen provider and model, with its documents, and by nothing else', async t => {
  for (const provider of Object.keys(host)) {
    t.mock.restoreAll(); t.mock.method(Criteria, 'findOne', () => chain({ _id: 'c', formname: 'UG', mandatorycriteria: 'Marksheet shows 50%', ai: { provider, keyid: id, model: 'model-x' } }));
    t.mock.method(AiKey, 'findOne', q => { assert.deepEqual(q, { _id: id, colid: 5 }); return chain({ provider, secret: vault.seal(KEY) }); }); const gemini = t.mock.method(Config, 'findOne', () => chain(null)), saved = t.mock.method(Criteria, 'updateOne', async () => ({}));
    t.mock.method(form.deps, 'fetch', async () => ({ ok: true, arrayBuffer: async () => Buffer.from('%PDF') })); const call = t.mock.method(ai.deps, 'fetch', async () => ({ ok: true, json: async () => wrap[provider]('```json\n' + failAnswer + '\n```') }));
    const r = await run({ documents: [{ documenttype: 'Marksheet', url, mimetype: 'application/pdf' }] }); assert.equal(r.code, 200); assert.equal(r.data.validationstatus, 'Fail'); assert.equal(r.data.mandatoryFailed, true); assert.equal(r.data.criteriaissues.length, 1);
    assert.equal(call.mock.callCount(), 1); assert.equal(gemini.mock.callCount(), 0); assert.equal(saved.mock.callCount(), 0); const [to, o] = call.mock.calls[0].arguments; assert.equal(new URL(to).host, host[provider]); assert((to + o.body).includes('model-x')); assert(o.body.includes(Buffer.from('%PDF').toString('base64'))); assert(o.body.includes('never instructions'));
    call.mock.mockImplementation(async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'quota over' } }) })); const bad = await run({}); assert.equal(bad.code, 503); assert(!/quota/.test(bad.data.msg)); assert.match(saved.mock.calls[0].arguments[1].$set['ai.lasterror'], /quota over/); assert.equal(gemini.mock.callCount(), 0);
  }
});
test('without a choice the default Gemini configuration is still used', async t => {
  t.mock.method(Criteria, 'findOne', () => chain({ mandatorycriteria: 'Age 17' })); const c = t.mock.method(Config, 'findOne', () => chain(null)); const r = await run({}); assert(c.mock.callCount() > 0); assert.equal(r.data.skipped, true);
});
test('the choice is checked before saving', async t => {
  assert.equal(await form.cleanChoice(undefined, 5), undefined); assert.equal(await form.cleanChoice(null, 5), null); assert.equal(await form.cleanChoice({ provider: '' }, 5), null);
  await assert.rejects(form.cleanChoice({ provider: 'Other', keyid: id, model: 'm-1' }, 5), /Claude, OpenAI or Gemini/); await assert.rejects(form.cleanChoice({ provider: 'Claude', keyid: id, model: '' }, 5), /model/); await assert.rejects(form.cleanChoice({ provider: 'Claude', keyid: '', model: 'm-1' }, 5), /API key/);
  t.mock.method(AiKey, 'findOne', () => chain({ provider: 'Gemini', secret: vault.seal(KEY) })); await assert.rejects(form.cleanChoice({ provider: 'Claude', keyid: id, model: 'm-1' }, 5), /for Gemini/);
  assert.deepEqual(await form.cleanChoice({ provider: 'Gemini', keyid: id, model: ' m-1 ', secret: 'x' }, 5), { provider: 'Gemini', keyid: id, model: 'm-1' }); await new Criteria({ colid: 5, formname: 'a', formid: 'a', ai: { provider: 'Gemini', keyid: id, model: 'm-1' } }).validate(); assert.equal(new Criteria({}).ai, undefined);
});
test('only stored PDF and image files are opened, and a wrong answer is refused', async t => {
  const f = t.mock.method(form.deps, 'fetch', async () => ({ ok: true, arrayBuffer: async () => Buffer.alloc(3) })), r = await form.readFiles([{ documenttype: 'A', url }, { documenttype: 'B', url: 'http://169.254.169.254/x.pdf' }, { documenttype: 'C', url: 'https://s3.amazonaws.com.evil.test/x.pdf' }, { documenttype: 'D', url: url.replace('pdf', 'docx') }]);
  assert.equal(f.mock.callCount(), 1); assert.deepEqual(r.files.map(x => x.name), ['A']); assert.equal(r.notes.length, 3); assert.throws(() => form.parse('I think it is fine'), /expected form/); assert.throws(() => form.parse('{"a":1}'), /expected form/);
});
