// Documents an admission form asks for (Form documents records, admissionformdocument), used by the CRM 2 form editor
// and by the Smart admission form (smartform: true). Other admission forms are not affected.
// Photo is always asked for, even when a form has no list; every other document must be on the form's own active list.
const MAX_MB = 10, PHOTO = /^(passport[\s-]*(size[\s-]*)?)?photo(graph)?$/i, IMAGES = ['jpg', 'jpeg', 'png'];
const text = v => String(v ?? '').trim();
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
const fail = message => Object.assign(new Error(message), { status: 400 });
const typesOf = v => [...new Set((Array.isArray(v) ? v : text(v).split(/[,;\s]+/)).map(t => text(t).replace(/^\./, '').toLowerCase()).filter(Boolean))];
// "5", "5 MB" and "500 KB" are all accepted; blank or unreadable means the general limit.
const megabytes = v => { const m = /^(\d+(?:\.\d+)?)\s*(kb|mb)?$/i.exec(text(v)); const n = m ? Number(m[1]) / (/kb/i.test(m[2] || '') ? 1024 : 1) : 0; return n > 0 ? Math.min(n, MAX_MB) : MAX_MB; };

// Rows from the editor, in display order. Undefined means the caller does not manage documents.
function normaliseDocuments(input) {
  if (input === undefined) return null;
  if (!Array.isArray(input)) throw fail('The document list is invalid');
  if (input.length > 100) throw fail('A form can ask for up to 100 documents');
  const seen = new Set(), photo = input.some(d => PHOTO.test(text(d?.documentname))) ? [] : [{ documentname: 'Photo', allowedfiletypes: IMAGES }];
  return [...photo, ...input].map((d, i) => {
    const documentname = text(d?.documentname), key = documentname.toLowerCase();
    if (!documentname) throw fail(`Document ${i + 1}: enter a name`);
    if (documentname.length > 100) throw fail(`${documentname.slice(0, 40)}: the document name is too long`);
    if (seen.has(key)) throw fail(`The document "${documentname}" is listed twice`);
    seen.add(key);
    let types = typesOf(d.allowedfiletypes);
    if (types.some(t => !/^[a-z0-9]{1,8}$/.test(t))) throw fail(`${documentname}: check the file types`);
    if (PHOTO.test(documentname)) types = types.filter(t => IMAGES.includes(t));
    if (!types.length) throw fail(`${documentname}: choose at least one ${PHOTO.test(documentname) ? 'image (JPG or PNG)' : 'file type'}`);
    const size = text(d.maxfilesize).replace(/\s*mb$/i, '');
    if (size && !(Number(size) > 0 && Number(size) <= MAX_MB)) throw fail(`${documentname}: the largest size must be between 0 and ${MAX_MB} MB`);
    return { _id: text(d._id), documentname, description: text(d.description).slice(0, 500), required: /^yes$/i.test(text(d.required)) ? 'Yes' : 'No', allowedfiletypes: types.join(','), maxfilesize: size ? `${Number(size)} MB` : '', displayorder: (i + 1) * 10, status: /^inactive$/i.test(text(d.status)) && !PHOTO.test(documentname) ? 'Inactive' : 'Active' };
  });
}
// Saves the editor's list for one form. Only documents taken out in the editor (removed) are deleted, so one added
// meanwhile on the Form documents page is kept. Files applicants already uploaded are never touched.
async function saveDocuments(Model, { colid, form, user }, rows, removed = []) {
  const scope = { colid, formid: form.formid }, isId = id => /^[a-f\d]{24}$/i.test(text(id));
  const ids = (Array.isArray(removed) ? removed : []).map(text).filter(isId);
  if (ids.length) await Model.deleteMany({ ...scope, _id: { $in: ids } });
  const existing = await Model.find(scope).select('documentname').lean(), byId = new Map(existing.map(d => [String(d._id), d]));
  const target = r => byId.get(r._id) || existing.find(d => same(d.documentname, r.documentname) && !rows.some(o => o._id === String(d._id)));
  const plan = rows.map(({ _id, ...r }) => ({ found: target({ _id, ...r }), set: { ...r, ...scope, formname: form.title, user } }));
  // Names are unique per form: renamed documents step aside first, so two names can be swapped.
  const renamed = plan.filter(p => p.found && p.found.documentname !== p.set.documentname);
  if (renamed.length) await Model.bulkWrite(renamed.map(p => ({ updateOne: { filter: { ...scope, _id: p.found._id }, update: { $set: { documentname: `~${p.found._id}` } } } })));
  if (plan.length) await Model.bulkWrite(plan.map(p => ({ updateOne: { filter: p.found ? { ...scope, _id: p.found._id } : { ...scope, documentname: p.set.documentname }, update: { $set: p.set }, upsert: !p.found } })));
}
const fileProblem = (doc, file) => {
  const types = typesOf(doc.allowedfiletypes), ext = (/\.([a-z0-9]+)$/i.exec(text(file.originalname)) || [])[1]?.toLowerCase(), limit = megabytes(doc.maxfilesize);
  if (types.length && !types.includes(ext)) return `${doc.documentname}: upload a ${types.join(', ').toUpperCase()} file`;
  return file.size > limit * 1024 * 1024 ? `${doc.documentname}: the file must be ${Number(limit.toFixed(2))} MB or smaller` : '';
};
async function uploadProblem(Model, { colid, formid, documenttype }, file) {
  const doc = (await Model.find({ colid, formid, status: 'Active' }).lean()).find(d => same(d.documentname, documenttype));
  if (doc) return fileProblem(PHOTO.test(text(doc.documentname)) ? { ...doc, allowedfiletypes: IMAGES } : doc, file);
  return PHOTO.test(text(documenttype)) ? fileProblem({ documentname: 'Photo', allowedfiletypes: IMAGES }, file) : `${text(documenttype)} is not asked for on this form. Reload the page to see the current list`;
}
async function missingDocuments(Model, { colid, formid }, uploaded) {
  const docs = await Model.find({ colid, formid, status: 'Active', required: 'Yes' }).sort({ displayorder: 1 }).lean();
  const missing = docs.filter(d => !(uploaded || []).some(u => same(u?.documenttype, d.documentname))).map(d => d.documentname);
  return missing.length ? `Upload the required documents: ${missing.join(', ')}` : '';
}
module.exports = { PHOTO, MAX_MB, megabytes, normaliseDocuments, saveDocuments, fileProblem, uploadProblem, missingDocuments };
