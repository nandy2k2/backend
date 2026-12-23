// Sections and questions of one online examination, quiz, written test or live quiz (/questions/...). Shared by Academic
// coordinator dashboard 2 (every paper of the coordinator's courses) and Faculty dashboard 3 (the teacher's own papers).
// Every change reads the paper again and is refused once a student has started it.
const M = n => require(`../Models/${n}`), relay = require('../services/relay'), Q = require('../services/questionPaperRules'), { BLOOM, belongs } = require('../services/academicCoordinatorRules'), { text, key, KINDS } = Q;
const Exam = M('onlineexamds'), Attempt = M('onlineexamattemptds'), CourseMap = M('regulationcoursemapds'), Ollama = M('ollamaconfigurationds');
function attach(router, { run, courseOf, contexts, usage, fail, oid, pick, exact, uniq, MODEL }) {
  const CONTEXT = ['academicyear', 'program', 'programcode', 'semester', 'course', 'coursecode'];
  const one = r => { const m = Object.values(r)[0]; if (m) throw fail(m, 400, { errors: r }); };
  async function paperOf(a, b) {
    const kind = text(b?.kind), K = KINDS[kind]; if (!K || (kind === 'live' && !a.mine)) throw fail('Unknown paper', 404); const id = oid(b.id); let doc, course;
    if (kind === 'exam') {
      doc = await Exam.findOne({ _id: id, colid: a.colid, ...(a.mine ? { user: exact(a.email) } : {}) }).lean(); if (!doc) throw fail('Exam not found', 404);
      if (a.mine) course = (await CourseMap.findOne({ colid: a.colid, academicyear: exact(doc.academicyear), programcode: exact(doc.programcode), coursecode: exact(doc.coursecode), ...(text(doc.semester) ? { semester: exact(doc.semester) } : {}) }).lean()) || { ...pick(doc, CONTEXT), regulation: '', _id: doc._id };
      else { course = await courseOf(a, b.courseid); if (!belongs(doc, course)) throw fail('This exam is not of this course', 404); }
    } else course = await courseOf(a, b.courseid);
    const x = (await contexts(a, [course])).get(String(course._id)); if (kind !== 'exam') { doc = x.lists[kind].find(r => r._id === id); if (!doc) throw fail('Record not found. Refresh and try again', 404); }
    const started = kind === 'exam' ? await Attempt.countDocuments({ colid: a.colid, examid: doc._id }) : (await usage(a.colid, x.lists))[id] || 0, on = kind === 'exam' ? /^published$/i.test(doc.status || '') : !/^inactive$/i.test(doc.status || '');
    return { kind, K, id, doc, course, x, started, on, sections: Q.viewSections(kind, doc.sections), cos: x.lists.co, raw: (doc.sections || []).map(s => ({ ...s, questions: [...(s.questions || [])] })) };
  }
  const open = async (a, b) => { const p = await paperOf(a, b); if (p.started) throw fail('Students have started this, so its questions cannot be changed', 409); return p; };
  // The paper must be the one that was read, so two people cannot overwrite each other.
  async function save(a, p, sections, extra = {}) {
    const n = sections.reduce((s, x) => s + x.questions.length, 0); if (n > Q.MAX) throw fail(`A paper takes at most ${Q.MAX} questions`); if (p.on && !n && p.sections.some(s => s.questions.length)) throw fail(p.kind === 'exam' ? 'A published exam needs at least one question. Take it back to draft first' : 'Students can see this, so it needs at least one question. Make it inactive first', 409);
    const value = p.kind === 'exam' ? sections.map((s, i) => ({ ...s, order: i + 1, questions: s.questions.map((q, k) => ({ ...q, order: k + 1 })) })) : sections; if (Buffer.byteLength(JSON.stringify(value)) > 12e6) throw fail('This paper is too large. Use the Picture option instead of drawings');
    const Model = p.kind === 'exam' ? Exam : MODEL[p.kind], r = await Model.updateOne({ _id: p.id, colid: a.colid, updatedAt: p.doc.updatedAt ?? null }, { $set: { sections: value, ...extra } }, { runValidators: true }); if (!r.matchedCount) throw fail('Someone else has just changed this. Refresh and try again', 409);
  }
  const sectionAt = (p, id) => { const i = p.raw.findIndex(s => String(s._id) === text(id)); if (i < 0) throw fail('Section not found. Refresh and try again', 404); return i; };
  const questionAt = (p, id) => { for (let i = 0; i < p.raw.length; i++) { const k = p.raw[i].questions.findIndex(q => String(q._id) === text(id)); if (k >= 0) return [i, k]; } throw fail('Question not found. Refresh and try again', 404); };
  const idsOf = b => { const l = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(text).filter(Boolean))]; if (!l.length) throw fail('Choose at least one question'); return l; }, plural = n => `${n} question${n === 1 ? '' : 's'}`;

  router.get('/questions', run(async (req, res, a) => {
    const p = await paperOf(a, req.query), ollama = await Ollama.find({ colid: a.colid, active: /^yes$/i }).select('name modelname').lean(), e = p.kind === 'exam', now = Date.now(), from = e ? p.doc.starttime : p.doc.startdatetime, to = e ? p.doc.endtime : p.doc.enddatetime;
    res.json({ kind: p.kind, _id: p.id, title: text(e ? p.doc.examname : p.doc.title), code: text(p.doc.examcode), instructions: text(p.doc.instructions), starts: from, ends: to, minutes: p.doc.durationminutes, on: p.on, state: !p.on ? (e ? 'Draft' : 'Inactive') : to && new Date(to) <= now ? 'Ended' : from && new Date(from) > now ? 'Scheduled' : 'Live', started: p.started, course: { _id: String(p.course._id), ...pick(p.course, CONTEXT) }, rules: { types: p.K.types, several: !!p.K.several, instructions: !!p.K.instructions, tags: !!p.K.tags, cos: p.K.cos || '', rich: !!p.K.rich },
      sections: p.sections, ...Q.totals(p.sections), syllabus: p.x.lists.syllabus.map(s => ({ module: text(s.module), topic: text(s.syllabus) })), cos: p.cos.map(c => ({ conumber: c.conumber, co: c.co })), bloom: BLOOM, ollama: ollama.map(o => ({ _id: String(o._id), name: o.name, model: o.modelname })) });
  }));
  router.post('/questions/section', run(async (req, res, a) => {
    const b = req.body || {}, p = await open(a, b), i = b.sectionid ? sectionAt(p, b.sectionid) : -1, { value, errors } = Q.cleanSection(p.kind, b, p.sections.filter((_, k) => k !== i)); one(errors); if (i < 0 && p.raw.length >= 30) throw fail('A paper takes at most 30 sections');
    const next = [...p.raw]; if (i < 0) next.push(Q.sectionDoc(p.kind, value)); else next[i] = Q.sectionDoc(p.kind, value, next[i]); await save(a, p, next); res.json({ message: `${value.name} ${i < 0 ? 'added' : 'saved'}` });
  }));
  router.post('/questions/section/delete', run(async (req, res, a) => { const p = await open(a, req.body), i = sectionAt(p, req.body.sectionid); await save(a, p, p.raw.filter((_, k) => k !== i)); res.json({ message: `${p.sections[i].name} deleted` }); }));
  // Order of the sections, or of the questions of one section.
  router.post('/questions/order', run(async (req, res, a) => {
    const p = await open(a, req.body), ids = idsOf(req.body), i = req.body.sectionid ? sectionAt(p, req.body.sectionid) : -1, now = i < 0 ? p.raw : p.raw[i].questions, next = ids.map(id => now.find(x => String(x._id) === id)); if (next.length !== now.length || next.some(x => !x)) throw fail('The paper has changed. Refresh and try again', 409);
    await save(a, p, i < 0 ? next : p.raw.map((s, k) => (k === i ? { ...s, questions: next } : s))); res.json({ message: 'Order saved' });
  }));
  router.post('/questions/save', run(async (req, res, a) => {
    const b = req.body || {}, p = await open(a, b), to = sectionAt(p, b.sectionid), at = b.questionid ? questionAt(p, b.questionid) : null, old = at && p.raw[at[0]].questions[at[1]], { value, errors } = Q.cleanQuestion(p.kind, b.question, { sections: p.sections, old, cos: p.cos, id: text(b.questionid) }); one(errors);
    const doc = Q.questionDoc(p.kind, value, old, p.cos); if (at && at[0] === to) p.raw[to].questions[at[1]] = doc; else { if (at) p.raw[at[0]].questions.splice(at[1], 1); p.raw[to].questions.push(doc); } await save(a, p, p.raw); res.json({ message: at ? 'Question saved' : `Question added to ${p.sections[to].name}` });
  }));
  // Questions made with AI, after the user has checked them.
  router.post('/questions/add', run(async (req, res, a) => {
    const b = req.body || {}, p = await open(a, b), to = sectionAt(p, b.sectionid), given = Array.isArray(b.questions) ? b.questions : [], bad = {}; if (!given.length) throw fail('Choose at least one question'); if (given.length > 50) throw fail('Add at most 50 questions at a time');
    const seen = p.sections.map(s => ({ ...s, questions: [...s.questions] })), docs = given.map((q, i) => { const r = Q.cleanQuestion(p.kind, q, { sections: seen, cos: p.cos }); if (Object.keys(r.errors).length) bad[i] = r.errors; seen[to].questions.push({ ...r.value, _id: `new${i}` }); return Q.questionDoc(p.kind, r.value, null, p.cos); });
    if (Object.keys(bad).length) throw fail(`Check question ${Number(Object.keys(bad)[0]) + 1}: ${Object.values(Object.values(bad)[0])[0]}`, 400, { questionerrors: bad }); p.raw[to].questions.push(...docs); await save(a, p, p.raw); res.json({ message: `${plural(docs.length)} added to ${p.sections[to].name}` });
  }));
  router.post('/questions/delete', run(async (req, res, a) => { const p = await open(a, req.body), ids = idsOf(req.body); ids.forEach(id => questionAt(p, id)); await save(a, p, p.raw.map(s => ({ ...s, questions: s.questions.filter(q => !ids.includes(String(q._id))) }))); res.json({ message: `${plural(ids.length)} deleted` }); }));
  router.post('/questions/move', run(async (req, res, a) => { const p = await open(a, req.body), to = sectionAt(p, req.body.sectionid), ids = idsOf(req.body), moved = ids.map(id => { const [i, k] = questionAt(p, id); return p.raw[i].questions[k]; }); await save(a, p, p.raw.map((s, i) => ({ ...s, questions: [...s.questions.filter(q => !ids.includes(String(q._id))), ...(i === to ? moved : [])] }))); res.json({ message: `${plural(ids.length)} moved to ${p.sections[to].name}` }); }));

  const readRows = (p, b) => { if (!Array.isArray(b.rows) || !b.rows.length) throw fail('There are no rows to upload'); if (b.rows.length > 500) throw fail('Upload at most 500 rows at a time'); return Q.checkRows(p.kind, b.rows, { sections: p.sections, cos: p.cos, target: b.sectionid ? p.sections[sectionAt(p, b.sectionid)] : null }); };
  router.post('/questions/check', run(async (req, res, a) => { const { rows, fresh } = readRows(await open(a, req.body), req.body); res.json({ rows: rows.map(({ value, ...r }) => r), warnings: fresh.length ? [`${fresh.join(', ')} will be added as ${fresh.length === 1 ? 'a new section' : 'new sections'}.`] : [] }); }));
  router.post('/questions/bulk', run(async (req, res, a) => {
    const p = await open(a, req.body), { rows } = readRows(p, req.body), next = p.raw; for (const r of rows) if (r.value) { let s = next.find((x, i) => key(p.sections[i]?.name ?? (p.kind === 'exam' ? x.sectionname : x.title)) === key(r.section)); if (!s) { s = Q.sectionDoc(p.kind, { name: r.section, type: r.value.type, instructions: '' }); next.push(s); } s.questions.push(Q.questionDoc(p.kind, r.value, null, p.cos)); }
    if (rows.some(r => r.value)) await save(a, p, next); res.json({ results: rows.map(r => ({ rowNumber: r.rowNumber, section: r.section, item: text(r.question).slice(0, 120), status: r.error ? 'Failed' : 'Saved', error: r.error || r.warning })) });
  }));
  // AI only suggests. Nothing is saved until /questions/add.
  router.post('/questions/ai', run(async (req, res, a) => {
    const b = req.body || {}, p = await open(a, b), s = p.sections[sectionAt(p, b.sectionid)], errors = {}, count = Number(b.count), type = Q.typeOf(b.type) || s.type, syllabus = p.x.lists.syllabus, modules = uniq(syllabus.map(x => x.module)), names = v => (Array.isArray(v) ? v : []).map(text).filter(Boolean), wantModules = names(b.modules), wantTopics = names(b.topics), wantCos = names(b.cos), bloom = names(b.bloom);
    if (!Number.isInteger(count) || count < 1 || count > 30) errors.count = 'Enter 1 to 30'; if (!p.K.types.includes(type)) errors.type = 'Choose the question type'; if (wantModules.some(m => !modules.includes(m))) errors.modules = 'Choose modules from the list'; if (wantTopics.some(x => !syllabus.some(y => text(y.syllabus) === x))) errors.topics = 'Choose topics from the list'; if (wantCos.some(c => !p.cos.some(x => key(x.conumber) === key(c)))) errors.cos = 'Choose course outcomes from the list'; if (bloom.some(x => !BLOOM.includes(x))) errors.bloom = 'Choose Bloom levels from the list';
    if (!modules.length && !text(b.prompt)) errors.prompt = 'This course has no syllabus. Write the topics here'; if (!/^(gemini|ollama)$/i.test(text(b.provider))) errors.provider = 'Choose Gemini or Ollama'; if (/^ollama$/i.test(text(b.provider)) && !text(b.ollamaConfigId)) errors.ollamaConfigId = 'Choose the Ollama configuration'; one(errors);
    const use = wantModules.length ? wantModules : modules, topics = wantTopics.length ? wantTopics : uniq(syllabus.filter(x => use.includes(text(x.module))).map(x => x.syllabus)), have = p.sections.flatMap(x => x.questions.map(q => q.text)).filter(Boolean).slice(-60);
    const out = await relay(require('./onlineexamctlrds').generateQuestions, req, { colid: a.colid, user: a.email, course: p.course.course, coursecode: p.course.coursecode, provider: text(b.provider), geminiModel: text(b.model), ...(text(b.ollamaConfigId) ? { ollamaConfigId: oid(b.ollamaConfigId) } : {}), questiontype: type, count, language: text(b.language) || 'English', difficulty: ['Easy', 'Medium', 'Hard'].includes(b.difficulty) ? b.difficulty : 'Medium', modules: use, topics, cos: wantCos.length ? wantCos : uniq(p.cos.map(c => c.conumber)), bloomlevels: bloom, mapWithAi: 'Yes', prompt: [text(b.prompt).slice(0, 4000), have.length && `Do not repeat these questions:\n${have.map(x => x.slice(0, 160)).join('\n')}`].filter(Boolean).join('\n\n') });
    const marks = Number(b.marks), seen = p.sections.map(x => ({ ...x, questions: [...x.questions] })), at = seen.find(x => x._id === s._id);
    const list = (Array.isArray(out.data) ? out.data : []).slice(0, count).map((q, i) => {
      let right = false; const options = type === 'MCQ' ? (Array.isArray(q.options) ? q.options : []).slice(0, 6).map(o => { const r = (o?.iscorrect === true || /^true$/i.test(o?.iscorrect)) && !right; right ||= r; return { text: text(o?.optiontext ?? o?.text ?? o), iscorrect: r }; }) : [];
      const v = { type, text: text(q.questiontext || q.question), marks: marks >= 0.25 && marks <= 100 ? marks : Math.min(100, Math.max(0.25, Number(q.marks) || (type === 'MCQ' ? 1 : 5))), options, modules: names(q.modules).filter(m => use.some(x => key(x) === key(m))), topics: names(q.topics).filter(m => topics.some(x => key(x) === key(m))), cos: p.cos.map(c => c.conumber).filter(c => names(q.cos).some(x => key(x).split(/[\s:-]+/)[0] === key(c) || key(x) === key(c))).slice(0, p.K.cos === 'one' ? 1 : 9), bloom: BLOOM.filter(x => names(q.bloomlevels).some(y => key(y) === key(x))).slice(0, 1) };
      const r = Q.cleanQuestion(p.kind, v, { sections: seen, cos: p.cos }); at.questions.push({ ...r.value, _id: `ai${i}` }); return { ...v, problem: Object.values(r.errors)[0] || '' };
    }).filter(q => q.text);
    if (!list.length) throw fail('AI returned no questions. Try again, or change the instructions', 502); res.json({ questions: list });
  }));
  // A quiz or test that was saved without questions stays inactive until this.
  router.post('/questions/active', run(async (req, res, a) => { const p = await open(a, req.body), on = req.body.active === true; if (p.kind === 'exam') throw fail('Publish the exam from My online examination'); if (on && !Q.totals(p.sections).questions) throw fail('Add at least one question first'); if (on && new Date(p.doc.enddatetime) <= new Date()) throw fail('The end time has passed. Change it first'); await MODEL[p.kind].updateOne({ _id: p.id, colid: a.colid }, { $set: { status: on ? 'Active' : 'Inactive' } }); res.json({ message: on ? 'Students can see it now' : 'Hidden from students' }); }));
}
module.exports = { attach };
