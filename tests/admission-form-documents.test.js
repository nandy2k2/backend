const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../utils/admissionDocuments'), Doc = require('../Models/admissionformdocument'), C = require('../controllers/admissiondynamiccontroller'), Field = require('../Models/admissionformfield');
const Application = require('../Models/admissionapplicationdynamic');
const rows = list => ({ select: () => rows(list), sort: () => rows(list), lean: async () => list });
const call = async (fn, req) => { let code = 200, data; const res = { status: c => { code = c; return res; }, json: d => { data = d; return res; } }; await fn({ query: {}, params: {}, ...req }, res); return { code, data }; };
const doc = (documentname, more) => ({ documentname, allowedfiletypes: 'pdf', ...more });

test('the editor list is cleaned, ordered and validated', () => {
  assert.equal(D.normaliseDocuments(undefined), null); assert.deepEqual(D.normaliseDocuments([]).map(d => [d.documentname, d.allowedfiletypes, d.status]), [['Photo', 'jpg,jpeg,png', 'Active']]);
  assert.equal(D.normaliseDocuments([doc('Photo', { allowedfiletypes: 'png', status: 'Inactive' })])[0].status, 'Active'); assert.deepEqual(D.normaliseDocuments([doc('ID')]).map(d => d.documentname), ['Photo', 'ID']);
  const out = D.normaliseDocuments([doc(' Photo ', { allowedfiletypes: 'pdf,.JPG', required: 'Yes' }), doc('Marksheet', { maxfilesize: '5', status: 'Inactive' })]);
  assert.deepEqual(out.map(d => [d.documentname, d.allowedfiletypes, d.maxfilesize, d.displayorder, d.required, d.status]), [['Photo', 'jpg', '', 10, 'Yes', 'Active'], ['Marksheet', 'pdf', '5 MB', 20, 'No', 'Inactive']]);
  assert.throws(() => D.normaliseDocuments([doc('')]), /enter a name/); assert.throws(() => D.normaliseDocuments([doc('ID'), doc('id ')]), /listed twice/);
  assert.throws(() => D.normaliseDocuments([doc('ID', { allowedfiletypes: '' })]), /at least one file type/); assert.throws(() => D.normaliseDocuments([doc('Photo')]), /image/);
  for (const maxfilesize of ['0', '11', 'big']) assert.throws(() => D.normaliseDocuments([doc('ID', { maxfilesize })]), /between 0 and 10/);
});
test('saving stays inside the form, swaps names safely and deletes only what the editor removed', async t => {
  const a = 'a'.repeat(24), b = 'b'.repeat(24), other = 'c'.repeat(24), gone = 'd'.repeat(24), writes = []; let deleted;
  t.mock.method(Doc, 'deleteMany', async q => { deleted = q; }); t.mock.method(Doc, 'bulkWrite', async ops => { writes.push(ops); });
  t.mock.method(Doc, 'find', q => { assert.deepEqual(q, { colid: 30, formid: 'ug' }); return rows([{ _id: a, documentname: 'One' }, { _id: b, documentname: 'Two' }, { _id: other, documentname: 'Added elsewhere' }]); });
  await D.saveDocuments(Doc, { colid: 30, form: { formid: 'ug', title: 'UG' }, user: 'x' }, D.normaliseDocuments([doc('Two', { _id: a }), doc('One', { _id: b }), doc('New')]), [gone, 'dtemp', { $ne: 1 }]);
  assert.deepEqual(deleted, { colid: 30, formid: 'ug', _id: { $in: [gone] } });
  writes[1].shift(); // Photo, always added
  assert.equal(writes[0].length, 2); assert.match(writes[0][0].updateOne.update.$set.documentname, /^~/);
  assert.deepEqual(writes[1].map(w => [w.updateOne.filter, w.updateOne.upsert]), [[{ colid: 30, formid: 'ug', _id: a }, false], [{ colid: 30, formid: 'ug', _id: b }, false], [{ colid: 30, formid: 'ug', documentname: 'New' }, true]]);
  assert(!JSON.stringify(writes).includes(other));
});
test('upload checks the document type and size; older sizes such as 500 KB are understood', async t => {
  t.mock.method(Doc, 'find', q => { assert.equal(q.colid, 30); return rows([doc('Marksheet', { maxfilesize: '500 KB' })]); });
  const up = (name, size, documenttype = 'marksheet') => D.uploadProblem(Doc, { colid: 30, formid: 'ug', documenttype }, { originalname: name, size });
  assert.match(await up('a.png', 10), /PDF/); assert.match(await up('a.pdf', 600 * 1024), /0.49 MB/); assert.equal(await up('a.PDF', 100), ''); assert.match(await up('a.png', 100, 'Something else'), /not asked for/); assert.equal(await up('a.png', 100, 'Photo'), ''); assert.match(await up('a.pdf', 100, 'Photo'), /JPG/);
  assert.equal(D.megabytes(''), 10); assert.equal(D.megabytes('50 MB'), 10);
  const r = await call(C.uploadApplicationDocument, { body: { colid: 30, formid: 'ug', documenttype: 'Marksheet', smartform: 'true' }, file: { originalname: 'a.png', size: 5 } }); assert.equal(r.code, 400); assert.match(r.data.msg, /PDF/);
});
test('smart form submit needs the required documents', async t => {
  t.mock.method(Application, 'exists', async () => null); t.mock.method(Application, 'findOne', async () => null); t.mock.method(Field, 'findOne', () => rows(null));
  t.mock.method(Doc, 'find', q => { assert.deepEqual(q, { colid: 30, formid: 'ug', status: 'Active', required: 'Yes' }); return rows([doc('Marksheet')]); });
  const body = { id: 'b1', smartform: true, colid: 30, formid: 'ug', email: 'n@x.in', phone: '9111111111', dateofbirth: '2000-01-01' };
  const bad = await call(C.submitDraftApplication, { body }); assert.equal(bad.code, 400); assert.match(bad.data.msg, /required documents: Marksheet/);
  assert.equal((await call(C.submitDraftApplication, { body: { ...body, documents: [{ documenttype: 'marksheet', url: 'u' }] } })).code, 404); // passed the document check
});
