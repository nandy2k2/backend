// Rules for exam forms designed from the exam coordinator dashboards and matched to one exam (exam + examcode).
const text = v => String(v ?? '').trim();
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
const exact = v => new RegExp('^' + text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
const TYPES = ['Text', 'Number', 'Date', 'Dropdown', 'Textarea', 'Yes/No'];
const LIMITS = { sections: 20, fields: 150, documents: 30, options: 100 };
const yes = v => (/^(yes|true)$/i.test(text(v)) ? 'Yes' : 'No');
const optionsOf = v => (Array.isArray(v) ? v : text(v).split(',')).map(text).filter(Boolean);
const keyOf = label => text(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'field';
const list = v => (Array.isArray(v) ? v : []);
const fieldsOf = form => list(form?.tabs).flatMap(t => list(t.fields));

// The one condition that decides which forms belong to an exam. Used by the dashboards and by Programwise form 2b.
const matchExam = ({ colid, academicyear, programcode, exam, examcode }) => ({ colid, academicyear, programcode, examcode, exam: exact(exam) });

function design(body = {}, { existing = null, used = false } = {}) {
  const errors = {}, put = (key, message) => { if (!errors[key]) errors[key] = message; };
  const value = { formname: text(body.formname), status: same(body.status, 'Inactive') ? 'Inactive' : 'Active', instructions: text(body.instructions), tabs: [], documents: [] };
  if (!value.formname) put('formname', 'Enter the form name'); else if (value.formname.length > 120) put('formname', 'Keep the form name within 120 characters');
  if (value.instructions.length > 2000) put('instructions', 'Keep the instructions within 2,000 characters');
  const tabs = list(body.tabs), titles = new Set(), keys = new Set(), before = new Map(fieldsOf(existing).map(f => [f.fieldname, f]));
  if (tabs.length > LIMITS.sections) put('form', `A form can have at most ${LIMITS.sections} sections`);
  if (tabs.reduce((n, t) => n + list(t?.fields).length, 0) > LIMITS.fields) put('form', `A form can have at most ${LIMITS.fields} fields`);
  if (errors.form) return { value, errors };
  // Saved keys are reserved first, so a new field can never take the key of an existing one.
  const reserved = new Set(tabs.flatMap(t => list(t?.fields)).map(f => text(f?.fieldname)).filter(Boolean));
  tabs.forEach((tab, t) => {
    const title = text(tab?.title), at = `tabs.${t}`, labels = new Set(), out = { title, order: t + 1, fields: [] };
    if (!title) put(at, 'Enter the section name'); else if (title.length > 80) put(at, 'Keep the section name within 80 characters'); else if (titles.has(title.toLowerCase())) put(at, 'Another section has this name');
    titles.add(title.toLowerCase());
    list(tab?.fields).forEach((field, f) => {
      const label = text(field?.label), where = `${at}.fields.${f}`, fieldtype = text(field?.fieldtype) || 'Text';
      if (!label) put(where, 'Enter the question'); else if (label.length > 200) put(where, 'Keep the question within 200 characters'); else if (labels.has(label.toLowerCase())) put(where, 'This question is already in the section');
      labels.add(label.toLowerCase());
      if (!TYPES.includes(fieldtype)) put(where, 'Choose a valid field type');
      let fieldname = text(field?.fieldname);
      if (fieldname && !before.has(fieldname) && !/^[A-Za-z0-9_]{1,60}$/.test(fieldname)) put(where, 'The field key can have only letters, numbers and _');
      if (fieldname && keys.has(fieldname)) put(where, 'Two fields use the same key');
      if (!fieldname) { const base = keyOf(label); fieldname = base; for (let n = 2; keys.has(fieldname) || reserved.has(fieldname); n++) fieldname = `${base}_${n}`; }
      keys.add(fieldname);
      let options = '';
      if (fieldtype === 'Dropdown') {
        const items = optionsOf(field?.options);
        if (items.some(o => o.includes(','))) put(where, 'An option cannot contain a comma');
        if (items.length < 2) put(where, 'Add at least two options'); else if (new Set(items.map(o => o.toLowerCase())).size !== items.length) put(where, 'An option is repeated');
        if (items.length > LIMITS.options) put(where, `Add at most ${LIMITS.options} options`);
        options = items.join(',');
      }
      const old = before.get(fieldname);
      if (used && old && (text(old.fieldtype) || 'Text') !== fieldtype) put(where, 'Students have already answered this field, so its type cannot change');
      out.fields.push({ fieldname, label, fieldtype, required: yes(field?.required), options, order: f + 1 });
    });
    value.tabs.push(out);
  });
  const types = new Set();
  if (list(body.documents).length > LIMITS.documents) put('form', `A form can have at most ${LIMITS.documents} documents`);
  list(body.documents).forEach((doc, d) => {
    const documenttype = text(doc?.documenttype);
    if (!documenttype) put(`documents.${d}`, 'Enter the document name'); else if (documenttype.length > 100) put(`documents.${d}`, 'Keep the document name within 100 characters'); else if (types.has(documenttype.toLowerCase())) put(`documents.${d}`, 'This document is already in the list');
    types.add(documenttype.toLowerCase());
    value.documents.push({ documenttype, required: yes(doc?.required), order: d + 1 });
  });
  if (value.status === 'Active' && !keys.size && !value.documents.length) put('form', 'Add at least one field or document, or save the form as Inactive');
  if (used) {
    const lost = [...before.values()].filter(f => !keys.has(f.fieldname)).map(f => f.label);
    const docs = list(existing?.documents).map(d => d.documenttype).filter(name => !types.has(text(name).toLowerCase()));
    if (lost.length || docs.length) put('form', `Students have already submitted this form, so these cannot be removed or renamed: ${[...lost, ...docs].join(', ')}`);
  }
  return { value, errors };
}
// The form of a program without an exam serves every exam of that year and type. A form made for one exam comes first.
const programForm = ({ colid, academicyear, programcode, examtype }) => ({ colid, academicyear, programcode, examtype, examcode: { $in: [null, ''] } });

module.exports = { programForm, text, same, exact, design, matchExam, keyOf, optionsOf, TYPES, LIMITS };
