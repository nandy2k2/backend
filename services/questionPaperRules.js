// Sections and questions of an online examination, quiz, written test or live quiz, in one common shape. Pure functions.
// Question: { type, text, marks, options, modules, topics, cos, bloom, image, file, link, math, table, drawing }
const { text, key, isLink, BLOOM } = require('./academicCoordinatorRules');
const TYPES = ['MCQ', 'Descriptive'], KINDS = {
  exam: { name: 'Online exam', types: TYPES, instructions: true, tags: true, cos: 'many', rich: true },
  quiz: { name: 'Quiz', types: ['MCQ'], several: true },
  live: { name: 'Live quiz', types: ['MCQ'], several: true },
  descriptive: { name: 'Written test', types: ['Descriptive'], cos: 'one' }
};
const MAX = 300, DRAWING = 600000;
const list = (v, by = /[;\n]+/) => [...new Map((Array.isArray(v) ? v : text(v).split(by)).map(text).filter(Boolean).map(x => [key(x), x])).values()], round = n => Math.round(n * 100) / 100, plain = v => key(text(v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));
const isRich = q => (q?.contentblocks || []).length > 0 || !!text(q?.questionhtml), typeOf = v => (/^(desc|written|theory|long|short|subj)/i.test(text(v)) ? 'Descriptive' : /^(mcq|objective|multiple)/i.test(text(v)) ? 'MCQ' : '');
const rowsOf = v => (Array.isArray(v) ? v.map(r => (Array.isArray(r) ? r.map(text) : [])) : []);

const viewQuestion = (kind, q, section) => {
  const id = { _id: String(q._id), type: 'MCQ', options: [], modules: [], topics: [], cos: [], bloom: [], math: '', table: [], drawing: '' };
  if (kind === 'exam') return { ...id, type: typeOf(q.questiontype) || typeOf(section.sectiontype) || 'MCQ', text: text(q.questiontext), marks: Number(q.marks || 0), options: (q.options || []).map(o => ({ text: text(o.optiontext), iscorrect: !!o.iscorrect })), modules: q.modules || [], topics: q.topics || [], cos: q.cos || [], bloom: q.bloomlevels || [], image: text(q.imageurl), file: text(q.fileurl), link: text(q.linkurl), math: text(q.mathematicalexpression), table: rowsOf(q.tabledata), drawing: text(q.drawingdataurl), rich: isRich(q),
    blocks: (q.contentblocks || []).map(b => ({ type: b.blocktype || b.type, text: text(b.text).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ').trim(), table: rowsOf(b.tabledata), url: text(b.url || b.dataurl), title: text(b.title || b.filename) })) };
  if (kind === 'descriptive') return { ...id, type: 'Descriptive', text: text(q.question), marks: Number(q.marks || 0), cos: text(q.conumber) ? [text(q.conumber)] : [], bloom: text(q.bloomlevel) ? [text(q.bloomlevel)] : [], image: text(q.imageurl), file: text(q.fileurl), link: text(q.videourl) };
  return { ...id, text: text(q.question), marks: Number(q.score ?? 1), options: (q.options || []).map(o => ({ text: text(o.text), iscorrect: !!o.iscorrect })), image: text(q.imageLink), file: text(q.fileLink), link: text(q.videoLink) };
};
const viewSections = (kind, sections) => (sections || []).map(s => ({ _id: String(s._id), name: text(kind === 'exam' ? s.sectionname : s.title) || 'Section', type: kind === 'exam' ? typeOf(s.sectiontype) || 'MCQ' : KINDS[kind].types[0], instructions: text(s.instructions), questions: (s.questions || []).map(q => viewQuestion(kind, q, s)) }));

// others: the other sections of the paper.
function cleanSection(kind, input = {}, others = []) {
  const errors = {}, value = { name: text(input.name).replace(/\s+/g, ' '), type: typeOf(input.type) || KINDS[kind].types[0], instructions: KINDS[kind].instructions ? text(input.instructions) : '' };
  if (!value.name) errors.name = 'Enter the section name'; else if (value.name.length > 100) errors.name = 'Use at most 100 characters'; else if (others.some(s => key(s.name) === key(value.name))) errors.name = 'This paper already has a section with this name';
  if (!KINDS[kind].types.includes(value.type)) errors.type = 'Choose the question type'; if (value.instructions.length > 5000) errors.instructions = 'Use at most 5,000 characters';
  return { value, errors };
}
const sectionDoc = (kind, v, old = {}) => (kind === 'exam' ? { ...old, sectionname: v.name, sectiontype: v.type, instructions: v.instructions, questions: old.questions || [] } : { ...old, title: v.name, questions: old.questions || [] });

// ctx.sections: the paper as viewSections gives it. ctx.old: the saved question. ctx.cos: outcomes of the course.
function cleanQuestion(kind, input = {}, { sections = [], old = null, cos = [], id = '' } = {}) {
  const K = KINDS[kind], e = {}, was = old ? viewQuestion(kind, old, {}) : null, type = K.types.length === 1 ? K.types[0] : typeOf(input.type), marks = text(input.marks) === '' ? NaN : Number(input.marks);
  const v = { type, text: text(input.text), marks: round(marks), options: [], modules: K.tags ? list(input.modules) : [], topics: K.tags ? list(input.topics) : [], cos: K.cos ? list(input.cos, /[,;\n]+/) : [], bloom: K.cos ? list(input.bloom, /[,;\n]+/) : [], image: text(input.image), file: text(input.file), link: text(input.link), math: '', table: [], drawing: '' };
  if (text(input.type) && typeOf(input.type) !== type) e.type = K.types.length === 1 ? `A ${K.name.toLowerCase()} takes only ${type === 'MCQ' ? 'MCQ' : 'written'} questions` : 'Use MCQ or Descriptive'; else if (!type) e.type = 'Choose MCQ or Descriptive';
  if (K.rich) {
    v.math = text(input.math); v.drawing = text(input.drawing); v.table = rowsOf(input.table); if (!v.table.some(r => r.some(Boolean))) v.table = [];
    if (v.math.length > 5000) e.math = 'Use at most 5,000 characters'; if (v.table.length > 30 || v.table.some(r => r.length > 12)) e.table = 'Use at most 30 rows and 12 columns'; else if (v.table.some(r => r.some(c => c.length > 1000))) e.table = 'Use at most 1,000 characters in a box'; else { const w = Math.max(0, ...v.table.map(r => r.length)); v.table = v.table.map(r => [...r, ...Array(w - r.length).fill('')]); }
    if (v.drawing && v.drawing !== was?.drawing && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.drawing)) e.drawing = 'This drawing cannot be read. Draw it again'; else if (v.drawing.length > DRAWING && v.drawing !== was?.drawing) e.drawing = 'This drawing is too large. Use the Picture option';
  }
  const shows = v.image || v.file || v.table.length || v.drawing || was?.rich;
  if (!v.text && !was?.rich) e.text = 'Enter the question'; else if (v.text.length > 10000) e.text = 'Use at most 10,000 characters';
  else if (!shows) { const s = sections.find(x => x.questions.some(q => q._id !== id && plain(q.text) === plain(v.text) && !q.image && !q.file && !q.table.length && !q.drawing && !q.rich)); if (s) e.text = `This question is already in ${s.name}`; }
  if (!(marks >= 0.25 && marks <= 100)) e.marks = 'Enter 0.25 to 100';
  for (const f of ['image', 'file', 'link']) if (v[f] && !isLink(v[f])) e[f] = 'Enter a full link that starts with http:// or https://';
  if (type === 'MCQ') {
    v.options = (Array.isArray(input.options) ? input.options : []).map(o => ({ text: text(o?.text), iscorrect: o?.iscorrect === true })); const empty = v.options.some(o => !o.text && o.iscorrect); v.options = v.options.filter(o => o.text); const right = v.options.filter(o => o.iscorrect).length;
    if (v.options.length < 2) e.options = 'Enter at least two options'; else if (v.options.length > 6) e.options = 'Use at most six options'; else if (new Set(v.options.map(o => key(o.text))).size < v.options.length) e.options = 'Two options are the same'; else if (empty) e.options = 'The correct option is empty'; else if (!right) e.options = 'Mark the correct option'; else if (right > 1 && !K.several) e.options = 'Mark only one correct option';
  }
  if (v.modules.length > 30 || v.topics.length > 60) e.modules = 'Use fewer modules or topics';
  const known = [...cos.map(c => c.conumber), ...(was?.cos || [])], bad = v.cos.filter(c => !known.some(x => key(x) === key(c))); v.cos = v.cos.map(c => known.find(x => key(x) === key(c)) || c);
  if (bad.length) e.cos = `${bad.join(', ')} is not a course outcome of this course`; else if (K.cos === 'one' && v.cos.length > 1) e.cos = 'Choose one course outcome';
  const levels = v.bloom.map(b => BLOOM.find(x => key(x) === key(b))); if (levels.some(b => !b)) e.bloom = `Use ${BLOOM.join(', ')}`; else if (K.cos === 'one' && levels.length > 1) e.bloom = 'Choose one Bloom level'; else v.bloom = levels;
  return { value: v, errors: e };
}
// Everything the screen does not show (formatted text, file names, AI checks) stays with the question.
function questionDoc(kind, v, old = null, cos = []) {
  const was = old || {};
  if (kind === 'exam') return { ...was, questiontext: v.text, ...(old && text(old.questiontext) !== v.text ? { questionhtml: '' } : {}), questiontype: v.type, marks: v.marks, modules: v.modules, topics: v.topics, cos: v.cos, bloomlevels: v.bloom, imageurl: v.image, fileurl: v.file, linkurl: v.link, mathematicalexpression: v.math, tabledata: v.table, drawingdataurl: v.drawing, options: v.options.map(o => { const same = (was.options || []).find(x => key(x.optiontext) === key(o.text)); return { ...(same?._id ? { _id: same._id } : {}), optiontext: o.text, iscorrect: o.iscorrect }; }) };
  if (kind === 'descriptive') { const c = cos.find(x => key(x.conumber) === key(v.cos[0])); return { ...was, question: v.text, marks: v.marks, conumber: v.cos[0] || '', co: v.cos[0] ? c?.co || was.co || '' : '', bloomlevel: v.bloom[0] || '', imageurl: v.image, fileurl: v.file, videourl: v.link }; }
  return { ...was, question: v.text, score: v.marks, options: v.options, imageLink: v.image, fileLink: v.file, videoLink: v.link };
}
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
function fromRow(kind, r, fallback) {
  const right = text(r.correct).toUpperCase().split(/[\s,;/]+/).filter(Boolean).map(x => LETTERS[Number(x) - 1] || x), type = text(r.questiontype) || fallback || KINDS[kind].types[0];
  return { type, text: r.question, marks: r.marks, modules: r.modules, topics: r.topics, cos: r.cos, bloom: r.bloomlevels, math: r.equation, image: r.picturelink, file: r.filelink, link: r.link, options: typeOf(type) === 'Descriptive' ? [] : LETTERS.map(l => ({ text: r[`option${l.toLowerCase()}`], iscorrect: right.includes(l) })) };
}
// Rows without a section go to `target`. A section that is not in the paper yet is added with the rows.
function checkRows(kind, raw, { sections, cos, target }) {
  const work = sections.map(s => ({ ...s, questions: [...s.questions] })), fresh = [], room = MAX - work.reduce((n, s) => n + s.questions.length, 0); let good = 0;
  const rows = raw.map((r, i) => {
    const row = { ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 }, name = text(row.section).replace(/\s+/g, ' ') || target?.name || work[0]?.name || 'Section A'; let s = work.find(x => key(x.name) === key(name)), isNew = !s; const v = cleanQuestion(kind, fromRow(kind, row, s?.type), { sections: work, cos }), errors = Object.values(v.errors);
    if (/^sample/i.test(text(row.question))) errors.unshift('This is a sample row. Enter the real question'); if (name.length > 100) errors.push('The section name is too long'); if (!errors.length && good >= room) errors.push(`A paper takes at most ${MAX} questions`);
    if (!errors.length) { good++; if (!s) { s = { name, type: v.value.type, questions: [] }; work.push(s); fresh.push(name); } s.questions.push({ ...v.value, _id: `row${i}` }); isNew = isNew || fresh.some(f => key(f) === key(name)); }
    return { ...row, section: s?.name || name, questiontype: v.value.type || row.questiontype, error: errors.join('. '), warning: isNew ? 'New section' : '', value: errors.length ? null : v.value };
  });
  return { rows, fresh };
}
const totals = sections => ({ questions: sections.reduce((n, s) => n + s.questions.length, 0), marks: round(sections.flatMap(s => s.questions).reduce((n, q) => n + Number(q.marks || 0), 0)) });
module.exports = { KINDS, TYPES, MAX, viewSections, cleanSection, sectionDoc, cleanQuestion, questionDoc, checkRows, totals, plain, typeOf, text, key };
