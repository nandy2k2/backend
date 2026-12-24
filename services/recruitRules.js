// Rules of the Recruitment dashboard: forms, validation criteria, jobs, stages, UGC scoring, interviews and letters. No database here.
const { randomBytes } = require('node:crypto');
const text = v => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim()), key = v => text(v).toLowerCase(), list = v => (Array.isArray(v) ? v : []);
const line = v => text(v).replace(/\s+/g, ' '), round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (message, status = 400, extra) => Object.assign(new Error(message), { status, extra });
const checked = ({ value, errors }) => { if (Object.keys(errors).length) throw fail(errors.form || 'Correct the fields marked in red', 400, { errors }); return value; };
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;.<>]{2,}$/, id8 = () => randomBytes(5).toString('hex'), token = () => randomBytes(24).toString('hex');
const today = (now = new Date()) => new Date(+now + 19800000).toISOString().slice(0, 10), hour = (now = new Date()) => new Date(+now + 19800000).getUTCHours();
const dayOf = v => { const t = text(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return ''; const d = new Date(`${t}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === t && t > '1900-01-01' && t < '2100-01-01' ? t : ''; };
const showDay = v => (dayOf(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '');
const phoneOf = v => { const d = text(v).replace(/[\s()+.-]/g, ''); if (!/^\d+$/.test(d)) return ''; const ten = d.replace(/^(?:91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(ten) ? ten : d.length >= 8 && d.length <= 15 && d.length !== 10 ? d : ''; };
const ageOn = (dob, on = today()) => { const a = dob.split('-').map(Number), b = on.split('-').map(Number); return b[0] - a[0] - (b[1] < a[1] || (b[1] === a[1] && b[2] < a[2]) ? 1 : 0); };

/* ---------- forms ---------- */
const TYPES = ['Text', 'Textarea', 'Number', 'Date', 'Dropdown', 'Yes/No'];
const USER_MAPS = { fathername: "Father's name", mothername: "Mother's name", dob: 'Date of birth', gender: 'Gender', category: 'Category', nationality: 'Nationality', address: 'Address', permanentaddress: 'Permanent address', city: 'City', district: 'District', state: 'State', country: 'Country', pincode: 'PIN code', contact: 'Second phone', pan: 'PAN', aadhar: 'Aadhaar number', skills: 'Skills', specialization1: 'Specialisation' };
const UGC_MAPS = { 'ugc.grad': ['Graduation %', 'Number'], 'ugc.pg': ["Master's degree %", 'Number'], 'ugc.mphil': ['M.Phil. %', 'Number'], 'ugc.phd': ['Ph.D. awarded', 'Yes/No'], 'ugc.net': ['NET / JRF / SET', 'Dropdown'], 'ugc.publications': ['Research publications', 'Number'], 'ugc.experience': ['Teaching experience in years', 'Number'], 'ugc.award': ['Highest award', 'Dropdown'], 'ugc.pwd': ['Person with disability', 'Yes/No'], 'ugc.research': ['Research score', 'Number'] };
const FILE_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const OPS = { Number: ['min', 'max'], Date: ['minage', 'maxage', 'after', 'before'], Dropdown: ['oneof', 'notoneof'], 'Yes/No': ['oneof'], Text: ['contains'], Textarea: ['contains'] };
const fieldsOf = f => list(f?.sections).flatMap(s => list(s.fields));
const mapsOf = f => Object.fromEntries(fieldsOf(f).filter(x => x.mapto).map(x => [x.mapto, x]));
const keyOf = label => key(label).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'field';

function cleanForm(b = {}, { existing = null, used = false } = {}) {
  const errors = {}, put = (k, m) => { if (!errors[k]) errors[k] = m; }, before = new Map(fieldsOf(existing).map(f => [f.key, f]));
  const v = { name: line(b.name), status: b.status === 'Inactive' ? 'Inactive' : 'Active', instructions: text(b.instructions), sections: [], documents: [], criteria: [] }; v.namekey = v.name.toLowerCase();
  if (!v.name) put('name', 'Enter the form name'); else if (v.name.length > 120) put('name', 'Keep the form name within 120 characters'); if (v.instructions.length > 3000) put('instructions', 'Keep the instructions within 3,000 characters');
  const all = list(b.sections).flatMap(s => list(s?.fields)); if (list(b.sections).length > 20 || all.length > 150) throw fail('A form can have at most 20 sections and 150 fields');
  const reserved = new Set(all.map(f => text(f?.key)).filter(k => before.has(k))), keys = new Set(), titles = new Set(), maps = new Set(), labels = new Set(['name', 'full name', 'email', 'mobile']);
  list(b.sections).forEach((s, i) => {
    const title = line(s?.title), at = `sections.${i}`; if (!title) put(at, 'Enter the section name'); else if (title.length > 80) put(at, 'Keep the section name within 80 characters'); else if (titles.has(key(title))) put(at, 'Another section has this name'); titles.add(key(title));
    v.sections.push({ title, fields: list(s?.fields).map((f, j) => {
      const where = `${at}.fields.${j}`, label = line(f?.label), type = text(f?.type), mapto = text(f?.mapto), options = type === 'Dropdown' ? list(f?.options).map(line).filter(Boolean) : [];
      if (!label) put(where, 'Enter the question'); else if (label.length > 200) put(where, 'Keep the question within 200 characters'); else if (labels.has(key(label))) put(where, ['name', 'full name', 'email', 'mobile'].includes(key(label)) ? 'Name, email and mobile are always asked, so this is not needed' : 'This question is already in the form'); labels.add(key(label));
      if (!TYPES.includes(type)) put(where, 'Choose the type'); if (type === 'Dropdown') { if (options.length < 2) put(where, 'Add at least two options'); else if (new Set(options.map(key)).size !== options.length) put(where, 'An option is repeated'); else if (options.length > 100 || options.some(o => o.length > 150)) put(where, 'Add at most 100 options of up to 150 characters'); }
      if (mapto) { if (!USER_MAPS[mapto] && !UGC_MAPS[mapto]) put(where, 'Choose where the answer is saved'); else if (maps.has(mapto)) put(where, 'Another question is already used for this detail'); else if (UGC_MAPS[mapto] && UGC_MAPS[mapto][1] !== type) put(where, `${UGC_MAPS[mapto][0]} must be of type ${UGC_MAPS[mapto][1]}`); else if (mapto === 'dob' && type !== 'Date') put(where, 'Date of birth must be of type Date'); maps.add(mapto); }
      let k = text(f?.key); if (!before.has(k) || keys.has(k)) { const base = keyOf(label); k = base; for (let n = 2; keys.has(k) || reserved.has(k); n++) k = `${base}_${n}`; } keys.add(k);
      if (used && before.has(k) && before.get(k).type !== type) put(where, 'Candidates have already answered this, so its type cannot change'); if (text(f?.help).length > 200) put(where, 'Keep the hint within 200 characters');
      // The screen refers to new fields by its own id in the criteria.
      return { key: k, uid: text(f?.uid), label, type, required: f?.required === true, options, help: line(f?.help), mapto };
    }) });
  });
  if (!all.length) put('form', 'Add at least one question');
  const docs = new Set(); if (list(b.documents).length > 20) throw fail('A form can have at most 20 documents');
  list(b.documents).forEach((d, i) => { const at = `documents.${i}`, name = line(d?.name), types = [...new Set(list(d?.types))].filter(t => FILE_TYPES[t]), maxmb = Number(d?.maxmb); if (!name) put(at, 'Enter the document name'); else if (name.length > 100) put(at, 'Keep the document name within 100 characters'); else if (docs.has(key(name))) put(at, 'This document is already in the list'); docs.add(key(name)); if (!types.length) put(at, 'Choose at least one file type'); if (!(maxmb >= 1 && maxmb <= 10)) put(at, 'Largest size must be 1 to 10 MB'); if (/^photo(graph)?$/i.test(name) && types.some(t => !['jpg', 'png'].includes(t))) put(at, 'A photo can only be JPG or PNG'); v.documents.push({ name, required: d?.required === true, types, maxmb, help: line(d?.help).slice(0, 200) }); });
  const fields = v.sections.flatMap(s => s.fields), seen = new Map(); if (list(b.criteria).length > 50) throw fail('A form can have at most 50 validation rules');
  list(b.criteria).forEach((c, i) => {
    const at = `criteria.${i}`, f = fields.find(x => x.key === text(c?.field) || (x.uid && x.uid === text(c?.field))), op = text(c?.op), action = c?.action === 'Flag' ? 'Flag' : 'Block'; let value = text(c?.value);
    if (!f) { put(at, 'Choose the question'); return; } if (!OPS[f.type]?.includes(op)) { put(at, 'Choose the condition'); return; }
    if (['min', 'max'].includes(op)) { if (value === '' || !Number.isFinite(Number(value))) put(at, 'Enter a number'); else value = String(Number(value)); }
    else if (['minage', 'maxage'].includes(op)) { if (!/^\d{1,3}$/.test(value) || Number(value) < 1 || Number(value) > 120) put(at, 'Enter an age from 1 to 120'); }
    else if (['after', 'before'].includes(op)) { if (!dayOf(value)) put(at, 'Enter a date'); }
    else if (f.type === 'Dropdown' || f.type === 'Yes/No') { const allowed = f.type === 'Yes/No' ? ['Yes', 'No'] : f.options, pick = value.split('|').map(text).filter(Boolean).map(x => allowed.find(o => key(o) === key(x))); if (!pick.length || pick.includes(undefined)) put(at, 'Choose from the options of the question'); else if (pick.length >= allowed.length) put(at, 'This allows or refuses every answer'); value = pick.join('|'); }
    else if (!value) put(at, 'Enter the word to look for');
    const same = `${f.key}|${op}`; if (seen.has(same)) put(at, 'This condition is already added for the question'); seen.set(same, value);
    for (const [lo, hi] of [['min', 'max'], ['minage', 'maxage']]) { const a = seen.get(`${f.key}|${lo}`), z = seen.get(`${f.key}|${hi}`); if ([lo, hi].includes(op) && a !== undefined && z !== undefined && Number(a) > Number(z)) put(at, 'The minimum is more than the maximum'); }
    if (['after', 'before'].includes(op)) { const a = seen.get(`${f.key}|after`), z = seen.get(`${f.key}|before`); if (a && z && a > z) put(at, 'No date can satisfy both conditions'); }
    v.criteria.push({ field: f.key, op, value, action, message: line(c?.message).slice(0, 200) });
  });
  if (used) { const lost = [...before.values()].filter(f => !keys.has(f.key)).map(f => f.label); if (lost.length) put('form', `Candidates have already applied with this form, so these cannot be removed: ${lost.join(', ')}`); }
  v.sections.forEach(s => s.fields.forEach(f => delete f.uid)); return { value: v, errors };
}
const ruleText = (c, f) => { const pick = () => c.value.split('|').join(' or '), label = f?.label || 'Answer'; return { min: `${label} must be ${c.value} or more`, max: `${label} must be ${c.value} or less`, minage: `Age must be ${c.value} years or more`, maxage: `Age must be ${c.value} years or less`, after: `${label} must be on or after ${showDay(c.value)}`, before: `${label} must be on or before ${showDay(c.value)}`, oneof: `${label} must be ${pick()}`, notoneof: `${label} cannot be ${pick()}`, contains: `${label} must mention "${c.value}"` }[c.op]; };
const passes = (c, value, on) => ({ min: () => Number(value) >= Number(c.value), max: () => Number(value) <= Number(c.value), minage: () => ageOn(value, on) >= Number(c.value), maxage: () => ageOn(value, on) <= Number(c.value), after: () => value >= c.value, before: () => value <= c.value, oneof: () => c.value.split('|').includes(value), notoneof: () => !c.value.split('|').includes(value), contains: () => key(value).includes(key(c.value)) }[c.op]?.() ?? true);

// Name, email and mobile are always asked. An optional question left empty is not checked by the criteria.
function cleanApplication(form, b = {}, { on = today() } = {}) {
  const errors = {}, answers = {}, flags = [], a = b.answers && typeof b.answers === 'object' ? b.answers : {}, value = { name: line(b.name), email: key(b.email), phone: phoneOf(b.phone) };
  if (!value.name) errors.name = 'Enter the full name'; else if (value.name.length > 120 || !/\p{L}/u.test(value.name)) errors.name = 'Enter a valid name';
  if (!text(b.email)) errors.email = 'Enter the email'; else if (!EMAIL.test(value.email) || value.email.length > 150) errors.email = 'Enter a valid email'; else if (/@example\.com$/.test(value.email) && b.sample !== true) errors.email = 'This is the sample email. Enter the real one';
  if (!text(b.phone)) errors.phone = 'Enter the mobile number'; else if (!value.phone) errors.phone = 'Enter a valid mobile number, 10 digits in India';
  for (const f of fieldsOf(form)) {
    let v = text(a[f.key]); if (!v) { if (f.required) errors[f.key] = `${f.label} is required`; continue; }
    if (f.type === 'Number') { const n = Number(v.replace(/,/g, '')); if (!Number.isFinite(n)) errors[f.key] = 'Enter a number'; else if (['ugc.grad', 'ugc.pg', 'ugc.mphil'].includes(f.mapto) && (n < 0 || n > 100)) errors[f.key] = 'Enter a percentage from 0 to 100'; else if (/^ugc\./.test(f.mapto || '') && n < 0) errors[f.key] = 'Enter 0 or more'; else v = String(n); }
    else if (f.type === 'Date') { if (!dayOf(v)) errors[f.key] = 'Enter a valid date'; else if (f.mapto === 'dob' && v >= on) errors[f.key] = 'Date of birth must be in the past'; }
    else if (f.type === 'Dropdown' || f.type === 'Yes/No') { const o = (f.type === 'Yes/No' ? ['Yes', 'No'] : f.options).find(x => key(x) === key(v)); if (!o) errors[f.key] = 'Choose from the list'; else v = o; }
    else if (v.length > (f.type === 'Textarea' ? 5000 : 500)) errors[f.key] = `Keep this within ${f.type === 'Textarea' ? '5,000' : '500'} characters`;
    else if (f.mapto === 'pan' && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(v)) errors[f.key] = 'PAN has 10 characters, like ABCDE1234F'; else if (f.mapto === 'aadhar' && !/^\d{12}$/.test(v.replace(/[\s-]/g, ''))) errors[f.key] = 'Aadhaar has 12 digits'; else if (f.mapto === 'pincode' && !/^[A-Za-z\d][A-Za-z\d -]{2,9}$/.test(v)) errors[f.key] = 'Enter a valid PIN code';
    answers[f.key] = v;
  }
  for (const c of list(form?.criteria)) { const v = answers[c.field]; if (!v || errors[c.field] || passes(c, v, on)) continue; const m = c.message || ruleText(c, fieldsOf(form).find(f => f.key === c.field)); if (c.action === 'Flag') flags.push(m); else errors[c.field] = m; }
  return { value: { ...value, answers, flags }, errors };
}
const SIGN = { pdf: b => b.subarray(0, 1024).includes('%PDF'), jpg: b => b[0] === 0xff && b[1] === 0xd8, png: b => b.subarray(0, 4).toString('hex') === '89504e47', docx: b => b.subarray(0, 2).toString() === 'PK' };
// files: [{ name (document name), originalname, buffer }]. The content is checked, not only the file name.
function cleanFiles(form, files, { required = true } = {}) {
  const errors = {}, out = [], by = new Map(files.map(f => [f.name, f]));
  for (const d of list(form?.documents)) {
    const f = by.get(d.name); if (!f) { if (d.required && required) errors[d.name] = `Upload ${d.name}`; continue; }
    let ext = (/\.([a-z0-9]+)$/i.exec(f.originalname || '') || [])[1]?.toLowerCase(); if (ext === 'jpeg') ext = 'jpg';
    if (!d.types.includes(ext) || !SIGN[ext]?.(f.buffer)) errors[d.name] = `Upload a ${d.types.join(', ').toUpperCase()} file`; else if (f.buffer.length > d.maxmb * 1048576) errors[d.name] = `The file must be ${d.maxmb} MB or smaller`; else out.push({ name: d.name, filename: line(f.originalname).replace(/[\\/]/g, '_').slice(-150), mime: FILE_TYPES[ext], size: f.buffer.length, buffer: f.buffer });
  }
  if (files.some(f => !list(form?.documents).some(d => d.name === f.name))) throw fail('A file does not belong to this form. Reload the page and try again.');
  return { value: out, errors };
}

/* ---------- UGC norms: UGC Regulations 2018, clause 4.1 and Appendix II, Tables 3A and 3B ---------- */
const TABLES = {
  university: { name: 'Table 3A (Universities)', grad: [[80, 15], [60, 13], [55, 10], [45, 5]], pg: [[80, 25], [60, 23], [55, 20]], mphil: [[60, 7], [55, 5]], phd: 30, net: { JRF: 7, NET: 5, SET: 3 }, publications: 10, research: 30, netmax: 7 },
  college: { name: 'Table 3B (Colleges)', grad: [[80, 21], [60, 19], [55, 16], [45, 10]], pg: [[80, 25], [60, 23], [55, 20]], mphil: [[60, 7], [55, 5]], phd: 25, net: { JRF: 10, NET: 8, SET: 5 }, publications: 6, research: 25, netmax: 10 }
};
const POSTS = {
  'Assistant Professor': { pg: 55, phdornet: true, scored: true }, 'Associate Professor': { pg: 55, phd: true, experience: 8, publications: 7, research: 75 },
  Professor: { pg: 55, phd: true, experience: 10, publications: 10, research: 120 }, 'College Principal': { pg: 55, phd: true, experience: 15, publications: 10, research: 110 }
};
const UGC_NEEDS = { 'Assistant Professor': ['ugc.grad', 'ugc.pg', 'ugc.phd', 'ugc.net', 'ugc.publications', 'ugc.experience'], other: ['ugc.pg', 'ugc.phd', 'ugc.experience', 'ugc.publications', 'ugc.research'] };
const needsFor = post => UGC_NEEDS[post] || UGC_NEEDS.other;
const netOf = v => (/jrf/i.test(v) ? 'JRF' : /\bnet\b/i.test(v) ? 'NET' : /\bsl?et\b/i.test(v) ? 'SET' : ''), awardOf = v => (/national/i.test(v) ? 3 : /state/i.test(v) ? 2 : 0);
const band = (rows, n) => rows.find(([min]) => n >= min)?.[1] || 0;
const relaxedCategory = v => { const c = key(v).replace(/[^a-z]/g, ''); return /^(sc|st)$|^scheduled/.test(c) || (/^(obc|otherbackward)/.test(c) && !/creamy/.test(c)) || /noncreamy|ncl/.test(c); };
function ugcScore(ugc, form, answers) {
  if (!ugc?.enabled) return null; const maps = mapsOf(form), get = m => (maps[m] ? text(answers[maps[m].key]) : ''), n = m => Number(get(m)) || 0, T = TABLES[ugc.table] || TABLES.university;
  const relaxed = relaxedCategory(get('category')) || get('ugc.pwd') === 'Yes', phd = get('ugc.phd') === 'Yes', net = netOf(get('ugc.net')), minpg = Math.max(0, ugc.pg - (relaxed ? 5 : 0)), reasons = [];
  if (n('ugc.pg') < minpg) reasons.push(`Master's degree is ${n('ugc.pg')}%, at least ${minpg}% is needed`);
  if (ugc.post === 'Assistant Professor') { if (ugc.phdonly ? !phd : !phd && !net) reasons.push(ugc.phdonly ? 'Ph.D. is needed' : 'NET, SET or Ph.D. is needed'); }
  else { if (!phd) reasons.push('Ph.D. is needed'); for (const [k, label] of [['experience', 'years of experience'], ['publications', 'research publications'], ['research', 'research score']]) if (n(`ugc.${k}`) < ugc[k]) reasons.push(`${n(`ugc.${k}`)} ${label}, at least ${ugc[k]} needed`); }
  const out = { eligible: !reasons.length, reasons, relaxed }; if (ugc.post !== 'Assistant Professor') return out;
  const pg = n('ugc.pg'), mphil = band(T.mphil, n('ugc.mphil')), degree = phd ? T.phd : 0;
  const parts = [['Graduation', band(T.grad, n('ugc.grad'))], ["Master's degree", pg >= 55 ? band(T.pg, pg) : relaxed && pg >= 50 ? 20 : 0], ['M.Phil. and Ph.D.', Math.min(T.research, mphil + degree)], ['NET / JRF / SET', T.net[net] || 0], ['Publications', Math.min(T.publications, Math.floor(n('ugc.publications')) * 2)], ['Experience', round(Math.min(10, n('ugc.experience') * 2))], ['Awards', awardOf(get('ugc.award'))]];
  const score = round(parts.reduce((s, [, m]) => s + m, 0)); if (ugc.minscore && score < ugc.minscore) out.below = true;
  return { ...out, score, parts, table: T.name };
}

/* ---------- jobs ---------- */
const EMPLOYMENT = ['Permanent', 'Temporary', 'Contract', 'Visiting', 'Part time', 'Internship'], JOB_STATUS = ['Draft', 'Open', 'Closed'], SCHEDULES = ['Manual', 'Daily', 'Weekly', 'After last date'];
const STAGES = { standard: [['Document check', 'Review', 0, 'Check certificates and eligibility'], ['Interview', 'Interview', 100, 'Interview by the panel']], technical: [['Document check', 'Review', 0, 'Check certificates and eligibility'], ['Technical round', 'Interview', 60, 'Subject or skill test by the panel'], ['HR interview', 'Interview', 40, 'Salary, joining and conduct']], ugc: [['Scrutiny of documents', 'Review', 0, 'Verify degrees, NET / Ph.D., publications and experience'], ['Academic score verification', 'Review', 0, 'Check the academic score under Appendix II'], ['Seminar or demonstration', 'Review', 0, 'Class demonstration or seminar'], ['Selection committee interview', 'Interview', 100, 'Selection is based only on the interview']] };
const makeStages = kind => STAGES[kind].map(([name, k, weight, note]) => ({ id: id8(), name, kind: k, weight, note }));
function cleanJob(b = {}, form) {
  const errors = {}, put = (k, m) => { if (!errors[k]) errors[k] = m; }, v = {}; for (const k of ['title', 'code', 'department', 'designation', 'employment', 'location', 'qualification', 'experience', 'salary']) v[k] = line(b[k]);
  v.code = v.code.toUpperCase(); v.codekey = v.code.toLowerCase(); v.description = text(b.description); v.status = text(b.status) || 'Draft'; v.formid = text(b.formid); v.vacancies = Number(b.vacancies); v.opendate = dayOf(b.opendate); v.closedate = dayOf(b.closedate);
  for (const [k, l, max] of [['title', 'job title', 150], ['code', 'job code', 30], ['department', 'department', 120], ['designation', 'designation', 120]]) if (!v[k]) put(k, `Enter the ${l}`); else if (v[k].length > max) put(k, `Keep this within ${max} characters`);
  if (v.code && !/^[A-Z0-9][A-Z0-9/_-]*$/.test(v.code)) put('code', 'Use only letters, numbers, / _ and -'); for (const k of ['location', 'qualification', 'experience', 'salary']) if (v[k].length > 300) put(k, 'Keep this within 300 characters');
  if (!EMPLOYMENT.includes(v.employment)) put('employment', 'Choose the type of employment'); if (!Number.isInteger(v.vacancies) || v.vacancies < 1 || v.vacancies > 1000) put('vacancies', 'Enter 1 to 1,000'); if (!JOB_STATUS.includes(v.status)) put('status', 'Choose the status');
  if (!v.opendate) put('opendate', 'Enter the opening date'); if (!v.closedate) put('closedate', 'Enter the last date'); else if (v.opendate && v.closedate < v.opendate) put('closedate', 'The last date is before the opening date'); if (v.description.length > 20000) put('description', 'Keep the description within 20,000 characters');
  if (v.status === 'Open') { if (!v.description) put('description', 'Add a description before opening the job'); if (!v.formid) put('formid', 'Choose the application form before opening the job'); else if (form && form.status !== 'Active') put('formid', 'This form is inactive'); if (v.closedate && v.closedate < today()) put('closedate', 'The last date is over. Change it to open the job'); } if (v.formid && !form) put('formid', 'This form no longer exists');
  const u = b.ugc || {}; if (u.enabled === true) {
    const P = POSTS[u.post]; if (!P) put('ugcpost', 'Choose the UGC post'); else {
      v.ugc = { enabled: true, post: u.post, table: u.table === 'college' ? 'college' : 'university', pg: u.pg === undefined || u.pg === '' ? P.pg : Number(u.pg) }; if (!(v.ugc.pg >= 0 && v.ugc.pg <= 100)) put('ugcpg', 'Enter 0 to 100');
      if (P.scored) { v.ugc.phdonly = u.phdonly === true; v.ugc.minscore = text(u.minscore) === '' ? 0 : Number(u.minscore); if (!(v.ugc.minscore >= 0 && v.ugc.minscore <= 100)) put('ugcminscore', 'Enter 0 to 100'); }
      else for (const k of ['experience', 'publications', 'research']) { v.ugc[k] = text(u[k]) === '' ? P[k] : Number(u[k]); if (!(v.ugc[k] >= 0 && v.ugc[k] <= 1000)) put(`ugc${k}`, 'Enter 0 or more'); }
      if (form) { const m = mapsOf(form), missing = needsFor(u.post).filter(k => !m[k]); if (missing.length) put('formid', `For UGC norms the form must also ask: ${missing.map(k => UGC_MAPS[k][0]).join(', ')}. Use the ready-made form "Teaching post (UGC)".`); }
    } } else v.ugc = { enabled: false };
  return { value: v, errors };
}
function cleanStages(rows, inuse = new Map()) {
  const errors = {}, names = new Set(), old = new Set(), value = list(rows).slice(0, 13).map((s, i) => { const name = line(s?.name), kind = s?.kind === 'Interview' ? 'Interview' : 'Review', weight = kind === 'Interview' ? Number(s?.weight) : 0; if (!name) errors[`${i}.name`] = 'Enter the stage name'; else if (name.length > 60) errors[`${i}.name`] = 'Keep the name within 60 characters'; else if (names.has(key(name))) errors[`${i}.name`] = 'Already in the list'; names.add(key(name)); if (kind === 'Interview' && !(weight >= 0 && weight <= 100)) errors[`${i}.weight`] = 'Enter 0 to 100'; let id = text(s?.id); if (!/^[\w-]{4,40}$/.test(id) || old.has(id)) id = id8(); old.add(id); return { id, name, kind, weight, note: line(s?.note).slice(0, 200) }; });
  if (!value.length) errors.form = 'Add at least one stage'; else if (value.length > 12) errors.form = 'Add at most 12 stages'; const inter = value.filter(s => s.kind === 'Interview'); if (!errors.form && inter.length && round(inter.reduce((n, s) => n + s.weight, 0)) !== 100) errors.form = 'The weights of the interview stages must add up to 100';
  for (const [id, n] of inuse) if (!value.some(s => s.id === id)) errors.form = `${n} candidate${n === 1 ? ' is' : 's are'} in a stage you removed. Move them first.`; return { value, errors };
}
function cleanAgent(b = {}) {
  const errors = {}, v = { enabled: b.enabled === true, provider: text(b.provider), keyid: text(b.keyid), model: text(b.model), conditions: text(b.conditions), minscore: Number(b.minscore ?? 60), autoshortlist: b.autoshortlist !== false, readdocuments: b.readdocuments !== false, schedule: text(b.schedule) || 'Manual', hour: Number(b.hour ?? 9), weekday: Number(b.weekday ?? 1) };
  if (!['Claude', 'Gemini', 'OpenAI', 'Ollama'].includes(v.provider)) errors.provider = 'Choose the AI provider'; if (!/^[a-f\d]{24}$/i.test(v.keyid)) errors.keyid = 'Choose the AI key'; if (!/^[\w.:\-/]{2,120}$/.test(v.model)) errors.model = 'Choose the model';
  if (v.conditions.length < 10) errors.conditions = 'Write what a candidate must have, at least 10 characters'; else if (v.conditions.length > 8000) errors.conditions = 'Keep the conditions within 8,000 characters'; if (!(v.minscore >= 1 && v.minscore <= 100)) errors.minscore = 'Enter 1 to 100'; if (!SCHEDULES.includes(v.schedule)) errors.schedule = 'Choose when to run'; if (!Number.isInteger(v.hour) || v.hour < 6 || v.hour > 21) errors.hour = 'Choose 6 AM to 9 PM'; if (!Number.isInteger(v.weekday) || v.weekday < 0 || v.weekday > 6) errors.weekday = 'Choose the day';
  return { value: v, errors };
}
const dueToRun = (job, now = new Date()) => { const a = job.agent, d = today(now); if (!a?.enabled || a.schedule === 'Manual' || a.lastday === d || hour(now) < a.hour || hour(now) > 21) return false; if (a.schedule === 'Daily') return true; if (a.schedule === 'Weekly') return new Date(+now + 19800000).getUTCDay() === a.weekday; return job.closedate < d && !(a.lastday > job.closedate); };

/* ---------- interviews ---------- */
const mins = t => (/^([01]\d|2[0-3]):[0-5]\d$/.test(text(t)) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN), clock = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const showTime = t => { const m = mins(t); return Number.isNaN(m) ? '' : `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`; };
const MODES = ['In person', 'Online', 'Phone'];
function cleanPanel(b = {}) {
  const errors = {}, v = { name: line(b.name) }, emails = new Set(), names = new Set(); v.namekey = v.name.toLowerCase(); if (!v.name) errors.name = 'Enter the panel name'; else if (v.name.length > 100) errors.name = 'Keep the name within 100 characters';
  v.members = list(b.members).slice(0, 21).map((m, i) => { const r = { id: /^[\w-]{4,40}$/.test(text(m?.id)) ? text(m.id) : id8(), name: line(m?.name), email: key(m?.email), role: line(m?.role).slice(0, 80) || 'Member', external: m?.external === true }; if (!r.name) errors[`members.${i}.name`] = 'Enter the name'; if (!EMAIL.test(r.email)) errors[`members.${i}.email`] = 'Enter a valid email'; else if (emails.has(r.email)) errors[`members.${i}.email`] = 'Already in the panel'; emails.add(r.email); return r; });
  if (!v.members.length) errors.members = 'Add at least one member'; else if (v.members.length > 20) errors.members = 'Add at most 20 members';
  v.parameters = list(b.parameters).slice(0, 21).map((p, i) => { const r = { name: line(p?.name).slice(0, 100), max: Number(p?.max) }; if (!r.name) errors[`parameters.${i}.name`] = 'Enter what is scored'; else if (names.has(key(r.name))) errors[`parameters.${i}.name`] = 'Already in the list'; names.add(key(r.name)); if (!(r.max > 0 && r.max <= 1000)) errors[`parameters.${i}.max`] = 'Enter 1 to 1,000'; return r; });
  if (!v.parameters.length) errors.parameters = 'Add at least one thing to score'; else if (v.parameters.length > 20) errors.parameters = 'Add at most 20'; return { value: v, errors };
}
function cleanSlots(b = {}, now = new Date()) {
  const errors = {}, v = { date: dayOf(b.date), mode: text(b.mode), venue: line(b.venue), note: text(b.note).slice(0, 1000) }, start = mins(b.start), duration = Number(b.duration), gap = Number(b.gap || 0), n = Math.max(1, Number(b.count) || 1);
  if (!v.date) errors.date = 'Enter the date'; else if (v.date < today(now)) errors.date = 'The date is in the past'; if (Number.isNaN(start)) errors.start = 'Enter the start time'; if (!Number.isInteger(duration) || duration < 5 || duration > 480) errors.duration = 'Enter 5 to 480 minutes'; if (!Number.isInteger(gap) || gap < 0 || gap > 240) errors.gap = 'Enter 0 to 240 minutes';
  if (!MODES.includes(v.mode)) errors.mode = 'Choose how it is held'; if (!v.venue) errors.venue = v.mode === 'Online' ? 'Paste the meeting link' : v.mode === 'Phone' ? 'Enter who will call' : 'Enter the place'; else if (v.mode === 'Online' && !/^https?:\/\/\S+$/i.test(v.venue)) errors.venue = 'Paste the full meeting link, starting with https://'; else if (v.venue.length > 500) errors.venue = 'Keep this within 500 characters';
  if (!errors.start && !errors.duration && !errors.gap) { if (!errors.date && v.date === today(now) && start <= hour(now) * 60 + new Date(+now + 19800000).getUTCMinutes()) errors.start = 'This time is already over'; const end = start + n * duration + (n - 1) * gap; if (end > 1439) errors.start = `The last interview would end after midnight. Start earlier or use fewer candidates.`; else v.slots = Array.from({ length: n }, (_, i) => { const s = start + i * (duration + gap); return { start: clock(s), end: clock(s + duration) }; }); }
  return { value: v, errors };
}
// others: scheduled interviews of the same day. Returns the first clash in words.
function clash(slot, others) {
  const hit = others.filter(o => slot.start < o.end && o.start < slot.end); for (const o of hit) {
    const at = `${showTime(o.start)} to ${showTime(o.end)}`; if (o.candidateid === slot.candidateid) return `${slot.name} already has an interview from ${at}`;
    const m = slot.members.find(x => o.members.some(y => y.email === x.email)); if (m) return `${m.name} is already in another interview from ${at}`; if (slot.mode === 'In person' && o.mode === 'In person' && key(o.venue) === key(slot.venue)) return `${slot.venue} is already used from ${at}`;
  } return '';
}
function cleanScore(b = {}, parameters) {
  const errors = {}, marks = parameters.map((p, i) => { const t = text(list(b.marks)[i]), n = Number(t); if (t === '' || !Number.isFinite(n) || n < 0 || n > p.max) errors[`marks.${i}`] = `Enter 0 to ${p.max}`; return round(n); }), remark = text(b.remark), recommend = ['Recommend', 'Hold', 'Do not recommend'].includes(b.recommend) ? b.recommend : ''; if (!recommend) errors.recommend = 'Choose your recommendation'; if (remark.length > 2000) errors.remark = 'Keep the remarks within 2,000 characters'; return { value: { marks, total: round(marks.reduce((s, n) => s + n, 0)), remark, recommend }, errors };
}
const maxOf = i => round(list(i.parameters).reduce((n, p) => n + p.max, 0));
const interviewScore = i => (list(i.scores).length && maxOf(i) ? round(i.scores.reduce((n, s) => n + s.total, 0) / i.scores.length / maxOf(i) * 100) : null);
// Average of the members' marks for each interview, then the stages by their weight. Stages not scored yet make it provisional.
function finalScore(stages, interviews) {
  const rows = list(stages).filter(s => s.kind === 'Interview').map(s => { const own = interviews.filter(i => i.stageid === s.id && i.status !== 'Cancelled'), got = own.map(interviewScore).filter(n => n !== null); return { id: s.id, name: s.name, weight: s.weight, score: own.some(i => i.status === 'Absent') && !got.length ? 0 : got.length ? round(got.reduce((a, b) => a + b, 0) / got.length) : null, pending: own.some(i => i.status === 'Scheduled' && list(i.scores).length < i.members.length) }; });
  const done = rows.filter(r => r.score !== null && r.weight > 0), weight = done.reduce((n, r) => n + r.weight, 0); return { stages: rows, score: weight ? round(done.reduce((n, r) => n + r.score * r.weight, 0) / weight) : null, provisional: rows.some(r => (r.weight > 0 && r.score === null) || r.pending) };
}

/* ---------- letters ---------- */
const PLACE = { name: 'Candidate name', jobtitle: 'Job title', jobcode: 'Job code', designation: 'Designation', department: 'Department', employment: 'Type of employment', joiningdate: 'Joining date', replyby: 'Reply by', letterno: 'Letter number', date: 'Date of the letter', institution: 'Institution', address: 'Institution address', place: 'Place of work', gross: 'Monthly gross salary', net: 'Monthly net salary', yearly: 'Yearly gross salary', signatory: 'Signatory', signatorytitle: 'Signatory designation' };
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;
function cleanTemplate(b = {}) {
  const errors = {}, v = { name: line(b.name), kind: line(b.kind).slice(0, 60) || 'Offer letter', subject: line(b.subject), body: text(b.body).replace(/\r\n/g, '\n'), active: b.active !== false }; v.namekey = v.name.toLowerCase(); if (!v.name) errors.name = 'Enter the template name'; else if (v.name.length > 100) errors.name = 'Keep the name within 100 characters'; if (!v.subject) errors.subject = 'Enter the subject'; else if (v.subject.length > 200) errors.subject = 'Keep the subject within 200 characters'; if (v.body.length < 20) errors.body = 'Write the letter'; else if (v.body.length > 20000) errors.body = 'Keep the letter within 20,000 characters';
  for (const f of ['subject', 'body']) for (const m of v[f].matchAll(TOKEN)) if (!PLACE[key(m[1])] && !(f === 'body' && key(m[1]) === 'salarytable') && !errors[f]) errors[f] = `{{${m[1]}}} is not a valid detail`; return { value: v, errors };
}
const fill = (s, values) => String(s).replace(TOKEN, (all, k) => (key(k) === 'salarytable' ? '{{salarytable}}' : text(values[key(k)])));
const BODY = (first, rest) => `Dear {{name}},\n\n${first}\n\n${rest}\n\nPlease reply on or before {{replyby}}. If we do not hear from you by then, this offer will lapse.\n\nWe look forward to welcoming you.\n\nYours sincerely,\n\n**{{signatory}}**\n{{signatorytitle}}\n{{institution}}`;
const READY_TEMPLATES = [
  { name: 'Teaching post', kind: 'Teaching', subject: 'Offer of appointment as {{designation}}', body: BODY('On the recommendation of the selection committee, we are pleased to offer you the post of **{{designation}}** in the Department of {{department}} at {{institution}}.', '# Terms of appointment\n- Type of appointment: {{employment}}\n- Date of joining: {{joiningdate}}\n- Place of work: {{place}}\n- Monthly gross salary: {{gross}}\n\n{{salarytable}}\n\n- You will be on probation for one year from the date of joining.\n- Bring your original degree certificates, NET / Ph.D. certificates, experience letters and relieving letter on the day of joining.\n- Your service will follow the rules of the institution and the UGC regulations in force.') },
  { name: 'Non-teaching post', kind: 'Non-teaching', subject: 'Offer of employment: {{designation}}', body: BODY('We are pleased to offer you the position of **{{designation}}** in {{department}} at {{institution}}.', '# Terms of employment\n- Type of employment: {{employment}}\n- Date of joining: {{joiningdate}}\n- Place of work: {{place}}\n- Monthly gross salary: {{gross}} ({{yearly}} a year)\n\n{{salarytable}}\n\n- You will be on probation for six months.\n- Bring your original certificates, identity proof and relieving letter on the day of joining.') },
  { name: 'Contract appointment', kind: 'Contract', subject: 'Contract appointment as {{designation}}', body: BODY('With reference to your application for {{jobtitle}} ({{jobcode}}), we are pleased to offer you a contract appointment as **{{designation}}** in {{department}}.', '# Terms of the contract\n- The contract starts on {{joiningdate}} and is for eleven months.\n- Consolidated monthly pay: {{gross}}\n- Place of work: {{place}}\n- Either side can end the contract with one month of notice.\n- This appointment gives no right to a permanent post.\n\n{{salarytable}}') },
  { name: 'Visiting faculty', kind: 'Visiting', subject: 'Invitation to join as visiting faculty', body: BODY('We are happy to invite you to join {{institution}} as **{{designation}}** in the Department of {{department}}.', '# Engagement\n- Start date: {{joiningdate}}\n- Place: {{place}}\n- Your classes will follow the timetable shared by the department.\n- Payment will follow the visiting faculty norms of the institution.') }
];
module.exports = { text, key, list, line, round, fail, checked, EMAIL, id8, token, today, hour, dayOf, showDay, phoneOf, TYPES, USER_MAPS, UGC_MAPS, FILE_TYPES, OPS, fieldsOf, mapsOf, cleanForm, ruleText, cleanApplication, cleanFiles, TABLES, POSTS, needsFor, ugcScore, EMPLOYMENT, JOB_STATUS, SCHEDULES, STAGES, makeStages, cleanJob, cleanStages, cleanAgent, dueToRun, mins, showTime, MODES, cleanPanel, cleanSlots, clash, cleanScore, maxOf, interviewScore, finalScore, PLACE, cleanTemplate, fill, READY_TEMPLATES };
