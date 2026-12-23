// Rules of Dashboard > Academic coordinator dashboard 2: what each area of a course accepts. Pure functions, no database.
// clean(area, input, ctx) returns { value, errors, warning }. ctx: { others, teachers, groups, lessons, quizzes, mindmaps, old, today }.
const { text, key, listOf } = require('./onboardingRules');
const CONTEXT = ['academicyear', 'regulation', 'program', 'programcode', 'type', 'subject', 'semester', 'course', 'coursecode'];
const BLOOM = ['Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create'];
const CONTENT = ['Text', 'File Link', 'Infographics', 'Video Link', 'Quiz', 'Mindmap', 'Flash Card'];
const OUTCOMES = ['PO', 'PSO', 'PEO'];
const AREAS = ['syllabus', 'co', 'assignment', 'material', 'lesson', 'lecture', 'sequence', 'quiz', 'descriptive'];
// Extra areas of Faculty dashboard 3, on top of the ones above.
const PREREADING = ['Course Material', 'Assignment', 'Text', 'Flash Card', 'Infographics', 'Video Link', 'Mindmap'], ONLINE = ['quiz', 'live', 'descriptive'];
// Pictures, videos and files of a question, by the names its model uses. They are kept when the question is edited.
const MEDIA = { quiz: ['imageLink', 'videoLink', 'fileLink'], live: ['imageLink', 'videoLink', 'fileLink'], descriptive: ['imageurl', 'videourl', 'fileurl'] }, KEEP = { quiz: ['imageName', 'fileName'], live: [], descriptive: ['imagefilename', 'filename'] };
const cardsOf = list => (Array.isArray(list) ? list : []).slice(0, 100).map(c => ({ question: text(c?.question), questionimage: text(c?.questionimage), answer: text(c?.answer) })).filter(c => c.question || c.answer);
const RESOURCE = { assignment: 'Assignment', material: 'Course Material', lesson: 'Lesson Plan' };

// A record belongs to a course when the fields it has are the same; older records may leave some of them empty.
const belongs = (r, c) => key(r.coursecode) === key(c.coursecode) && ['academicyear', 'regulation', 'programcode', 'semester'].every(f => !text(r[f]) || key(r[f]) === key(c[f]));
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isLink = v => { try { return ['http:', 'https:'].includes(new URL(v).protocol); } catch { return false; } };
// Times without a zone (from Excel) are Indian time.
function moment(v) {
  const s = text(v instanceof Date ? v.toISOString() : v); if (!s) return null;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/); if (m && !isDate(m[1])) return null;
  const d = new Date(m ? `${m[1]}T${m[2]}:${m[3]}:00+05:30` : /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(s) ? s : NaN); return Number.isNaN(d.getTime()) ? null : d;
}
const numberIn = (v, min, max, whole) => { const n = text(v) === '' ? NaN : Number(v); return Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n)) ? n : null; };
const same = (others, test, what) => { const o = others.find(test); return !o ? '' : o.rowNumber ? `Same ${what} as row ${o.rowNumber}` : `This ${what} already exists`; };
const need = (value, errors, fields) => { for (const [f, message, max = 300] of fields) if (!value[f]) errors[f] = message; else if (value[f].length > max) errors[f] = `Use at most ${max.toLocaleString('en-IN')} characters`; };
const link = (value, errors, f) => { if (value[f] && !isLink(value[f])) errors[f] = 'Enter a full link that starts with http:// or https://'; };
const status = (input, errors, allowed) => { const v = text(input.status) || allowed[0], s = allowed.find(x => key(x) === key(v)); if (!s) errors.status = `Choose ${allowed.join(' or ')}`; return s || v; };

// The teacher decides who sees the record in the LMS; a course group limits it to that group's students.
function owner(input, ctx, errors) {
  const given = key(input.facultyemail), list = ctx.teachers || [], keep = ctx.old && key(ctx.old.facultyemail) === given ? { email: ctx.old.facultyemail || '', name: ctx.old.faculty || '' } : null;
  const t = list.find(x => key(x.email) === given) || keep || (!given && list.length === 1 ? list[0] : null);
  if (!t && (given || list.length)) errors.facultyemail = given ? 'This teacher does not teach the course' : 'Choose the teacher';
  const group = text(input.coursegroup);
  if (group && !(ctx.groups || []).some(g => key(g.name) === key(group) && (!t || key(g.email) === key(t.email))) && key(ctx.old?.coursegroup) !== key(group)) errors.coursegroup = 'This course group does not exist for the teacher';
  return { faculty: t?.name || '', facultyemail: t?.email || '', coursegroup: group };
}
const sameGroup = (a, b) => !text(a) || !text(b) || key(a) === key(b);
const titled = value => o => key(o.title) === key(value.title) && sameGroup(o.coursegroup, value.coursegroup);

const RULES = {
  syllabus(input, ctx, errors) {
    const value = { unit: text(input.unit), module: text(input.module), syllabus: text(input.syllabus), referencebook: text(input.referencebook) };
    need(value, errors, [['module', 'Enter the module'], ['syllabus', 'Enter the topics', 20000]]);
    const n = text(input.coveragepercentage) === '' ? 0 : numberIn(input.coveragepercentage, 0, 100);
    if (n === null) errors.coveragepercentage = 'Enter 0 to 100'; else value.coveragepercentage = n;
    const twice = same(ctx.others, o => key(o.module) === key(value.module) && key(o.unit) === key(value.unit) && key(o.syllabus) === key(value.syllabus), 'module and topics'); if (value.module && twice) errors.module = twice;
    const used = ctx.others.reduce((s, o) => s + Number(o.coveragepercentage || 0), 0); if (n && used + n > 100.001) errors.coveragepercentage = `Only ${Math.max(0, Math.round((100 - used) * 100) / 100)}% is left for this course`;
    return value;
  },
  co(input, ctx, errors) {
    const value = { conumber: text(input.conumber).toUpperCase().replace(/\s+/g, ''), co: text(input.co), bloomlevels: listOf(input.bloomlevels), modules: listOf(input.modules), topics: listOf(input.topics), status: status(input, errors, ['Active', 'Inactive']) };
    need(value, errors, [['conumber', 'Enter the CO number, such as CO1', 20], ['co', 'Enter the course outcome', 5000]]);
    value.bloomlevels = value.bloomlevels.map(b => { const found = BLOOM.find(x => key(x) === key(b) || (x === 'Analyze' && key(b) === 'analyse')); if (!found) errors.bloomlevels = `Use ${BLOOM.join(', ')}`; return found || b; });
    if (!value.bloomlevels.length) errors.bloomlevels = 'Choose at least one Bloom level';
    const twice = same(ctx.others, o => key(o.conumber) === key(value.conumber), 'CO number'); if (value.conumber && twice) errors.conumber = twice;
    const text2 = same(ctx.others, o => key(o.co) === key(value.co), 'course outcome'); if (value.co && text2) errors.co = text2;
    return value;
  },
  resource(input, ctx, errors, area) {
    const value = { title: text(input.title), module: text(input.module), topic: text(input.topic), description: text(input.description), url: text(input.url), ...owner(input, ctx, errors) };
    need(value, errors, [['title', 'Enter the title', 200]]); link(value, errors, 'url'); if (value.description.length > 20000) errors.description = 'Use at most 20,000 characters';
    const twice = same(ctx.others, titled(value), 'title'); if (value.title && twice) errors.title = twice;
    if (area === 'assignment') {
      value.duedate = text(input.duedate); value.status = status(input, errors, ['Active', 'Inactive']);
      if (!isDate(value.duedate)) errors.duedate = 'Choose the due date'; else if (value.duedate < ctx.today && key(ctx.old?.duedate) !== key(value.duedate)) errors.duedate = 'The due date is in the past';
      const n = numberIn(input.fullmarks, 0.5, 1000); if (n === null) errors.fullmarks = 'Enter 0.5 to 1000'; else value.fullmarks = n;
    } else {
      value.status = status(input, errors, ['Published', 'Draft', 'Active']);
      const n = text(input.order) === '' ? 0 : numberIn(input.order, 0, 999, true); if (n === null) errors.order = 'Enter a whole number from 0 to 999'; else value.order = n;
      if (area === 'material' && !value.url && !value.description) errors.url = 'Add a file, a link or a description';
      if (area === 'lesson' && !value.module) errors.module = 'Enter the module';
    }
    return value;
  },
  lecture(input, ctx, errors) {
    const value = { module: text(input.module), topic: text(input.topic), planneddatefrom: text(input.planneddatefrom), planneddateto: text(input.planneddateto), actualdatefrom: text(input.actualdatefrom), actualdateto: text(input.actualdateto), status: status(input, errors, ['Active', 'Inactive']) };
    need(value, errors, [['module', 'Enter the module'], ['topic', 'Enter the topic', 1000]]);
    const n = numberIn(input.lectureno, 1, 999, true); if (n === null) errors.lectureno = 'Enter 1 to 999'; else value.lectureno = n;
    const twice = same(ctx.others, o => Number(o.lectureno) === n, 'lecture number'); if (n && twice) errors.lectureno = twice;
    for (const [a, b, must] of [['planneddatefrom', 'planneddateto', true], ['actualdatefrom', 'actualdateto', false]]) {
      if (!value[a] && !must && !value[b]) continue;
      if (!isDate(value[a])) errors[a] = 'Choose the date'; if (value[b] && !isDate(value[b])) errors[b] = 'Choose the date'; else if (!value[b]) value[b] = value[a];
      if (!errors[a] && !errors[b] && value[b] < value[a]) errors[b] = 'This is before the start date';
    }
    // Lectures follow their number: a later lecture cannot be planned before an earlier one starts.
    if (!errors.lectureno && !errors.planneddatefrom) { const o = ctx.others.find(x => x.planneddatefrom && ((x.lectureno < n && x.planneddatefrom > value.planneddatefrom) || (x.lectureno > n && x.planneddatefrom < value.planneddatefrom))); if (o) errors.planneddatefrom = `Lecture ${o.lectureno} is planned from ${o.planneddatefrom}, so this date is out of order`; }
    return value;
  },
  sequence(input, ctx, errors) {
    const lesson = (ctx.lessons || []).find(l => String(l._id) === text(input.lessonresourceid)) || (ctx.lessons || []).find(l => text(input.lesson) && key(l.title) === key(input.lesson));
    const value = { title: text(input.title), contenttype: CONTENT.find(x => key(x) === key(input.contenttype)) || '', section: text(input.section), topics: text(input.topics), description: text(input.description), filelink: text(input.filelink), videolink: text(input.videolink), flashcards: [], status: status(input, errors, ['Published', 'Draft', 'Active']) };
    if (!lesson) errors.lessonresourceid = text(input.lessonresourceid) || text(input.lesson) ? 'This lesson plan is not in the course' : 'Choose the lesson plan';
    else Object.assign(value, { lessonresourceid: String(lesson._id), lessonplantitle: lesson.title, faculty: lesson.faculty || '', facultyemail: lesson.facultyemail || '', coursegroup: lesson.coursegroup || '' });
    need(value, errors, [['title', 'Enter the title', 200], ['contenttype', `Choose ${CONTENT.join(', ')}`]]);
    const n = numberIn(input.sequence, 1, 999, true); if (n === null) errors.sequence = 'Enter 1 to 999'; else value.sequence = n;
    if (lesson && n) { const twice = same(ctx.others, o => String(o.lessonresourceid) === String(lesson._id) && Number(o.sequence) === n, 'step number in this lesson'); if (twice) errors.sequence = twice; }
    link(value, errors, 'filelink'); link(value, errors, 'videolink');
    const t = value.contenttype;
    if (t === 'Text' && !value.description) errors.description = 'Enter the text';
    if (['File Link', 'Infographics'].includes(t) && !value.filelink) errors.filelink = 'Add a file or a link';
    if (t === 'Video Link' && !value.videolink) errors.videolink = 'Enter the video link';
    for (const [type, id, title, list] of [['Quiz', 'quizid', 'quiztitle', ctx.quizzes], ['Mindmap', 'mindmapid', 'mindmaptitle', ctx.mindmaps]]) if (t === type) { const x = (list || []).find(q => String(q._id) === text(input[id]) || (text(input[title]) && key(q.title) === key(input[title]))); if (x) { value[id] = String(x._id); value[title] = x.title; } else errors[id] = `Choose the ${type === 'Quiz' ? 'quiz' : 'mind map'}`; }
    if (t === 'Flash Card') { value.flashcards = cardsOf(input.flashcards); if (!value.flashcards.length || value.flashcards.some(c => !c.question || !c.answer)) errors.flashcards = 'Fill in the question and the answer of every card'; }
    return value;
  },
  prereading(input, ctx, errors) {
    const value = { contenttype: PREREADING.find(x => key(x) === key(input.contenttype)) || '', title: text(input.title), topics: text(input.topics), description: text(input.description), filelink: text(input.filelink), videolink: text(input.videolink), mindmapid: '', mindmaptitle: '', flashcards: [], status: status(input, errors, ['Active', 'Inactive']), ...owner(input, ctx, errors) }, t = value.contenttype; delete value.coursegroup;
    need(value, errors, [['title', 'Enter the title', 200], ['contenttype', `Choose ${PREREADING.join(', ')}`]]); link(value, errors, 'filelink'); link(value, errors, 'videolink');
    if (value.description.length > 20000) errors.description = 'Use at most 20,000 characters'; const twice = same(ctx.others, o => key(o.title) === key(value.title), 'title'); if (value.title && twice) errors.title = twice;
    const n = numberIn(text(input.sequence) || 1, 1, 999, true); if (n === null) errors.sequence = 'Enter 1 to 999'; else value.sequence = n;
    if (t === 'Text' && !value.description) errors.description = 'Enter the text'; if (['Course Material', 'Assignment', 'Infographics'].includes(t) && !value.filelink && (t === 'Infographics' || !value.description)) errors.filelink = t === 'Infographics' ? 'Add a file or a link' : 'Add a file, a link or a description';
    if (t === 'Video Link' && !value.videolink) errors.videolink = 'Enter the video link';
    if (t === 'Mindmap') { const m = (ctx.mindmaps || []).find(x => /^yes$/i.test(x.published || '') && (String(x._id) === text(input.mindmapid) || (text(input.mindmaptitle) && key(x.title) === key(input.mindmaptitle)))); if (m) { value.mindmapid = String(m._id); value.mindmaptitle = m.title; } else errors.mindmapid = 'Choose a published mind map'; }
    if (t === 'Flash Card') { value.flashcards = cardsOf(input.flashcards); if (!value.flashcards.length || value.flashcards.some(c => !c.question || !c.answer)) errors.flashcards = 'Fill in the question and the answer of every card'; }
    return value;
  },
  assessment(input, ctx, errors, area) {
    const value = { title: text(input.title), module: text(input.module), topic: text(input.topic), ...(area === 'descriptive' ? { instructions: text(input.instructions) } : {}), status: status(input, errors, ['Active', 'Inactive']), ...owner(input, ctx, errors) };
    if (area !== 'quiz') delete value.coursegroup;
    need(value, errors, [['title', 'Enter the title', 200]]); const twice = same(ctx.others.filter(o => o.kind === area), titled(value), 'title'); if (value.title && twice) errors.title = twice;
    const a = moment(input.startdatetime), b = moment(input.enddatetime); if (!a) errors.startdatetime = 'Choose the start date and time'; if (!b) errors.enddatetime = 'Choose the end date and time'; else if (a && b <= a) errors.enddatetime = 'The end must be after the start';
    value.startdatetime = a; value.enddatetime = b;
    const list = Array.isArray(input.questions) ? input.questions : [], bad = {};
    const questions = list.slice(0, 200).map((q, i) => {
      const e = {}, question = text(q?.question); if (!question) e.question = 'Enter the question';
      const mark = numberIn(area !== 'descriptive' ? q?.score : q?.marks, 0.25, 100); if (mark === null) e.marks = 'Enter 0.25 to 100';
      let out;
      if (area !== 'descriptive') {
        const options = (Array.isArray(q?.options) ? q.options : []).map(o => ({ text: text(o?.text), iscorrect: o?.iscorrect === true })).filter(o => o.text);
        if (options.length < 2) e.options = 'Enter at least two options'; else if (new Set(options.map(o => key(o.text))).size < options.length) e.options = 'Two options are the same'; else if (!options.some(o => o.iscorrect)) e.options = 'Mark the correct option';
        out = { question, options, score: mark };
      } else { const co = text(q?.conumber), found = (ctx.cos || []).find(c => key(c.conumber) === key(co)); if (co && !found) e.conumber = 'This CO is not in the course'; out = { question, marks: mark, conumber: found?.conumber || co, co: found?.co || '', bloomlevel: BLOOM.find(x => key(x) === key(q?.bloomlevel)) || '' }; }
      for (const f of MEDIA[area]) { const v = text(q?.[f]); if (v && !isLink(v)) e[f] = 'Enter a full link that starts with http:// or https://'; if (v) out[f] = v; } for (const f of KEEP[area]) if (text(q?.[f])) out[f] = text(q[f]);
      if (Object.keys(e).length) bad[i] = e; return out;
    });
    if (!questions.length) { if (value.status !== 'Inactive') errors.questions = 'Add at least one question'; } else if (Object.keys(bad).length) { errors.questions = `Check question ${Number(Object.keys(bad)[0]) + 1}`; ctx.questionerrors = bad; }
    // Questions stay in their sections, in the order the sections first appear.
    const parts = new Map(); questions.forEach((q, i) => { const name = text(list[i]?.section) || text(input.section) || 'Section A', k = key(name); if (name.length > 100) errors.questions = errors.questions || `The section name of question ${i + 1} is too long`; if (!parts.has(k)) parts.set(k, { title: name, questions: [] }); parts.get(k).questions.push(q); });
    // Sections still waiting for questions are kept.
    (ctx.old?.sections || []).forEach(s => { if (!(s.questions || []).length && !parts.has(key(s.title))) parts.set(key(s.title), { title: text(s.title), questions: [] }); });
    value.sections = parts.size ? [...parts.values()] : [{ title: 'Section A', questions: [] }];
    if (a && b && b > a) { const o = ctx.others.find(x => !/^inactive$/i.test(x.status || '') && sameGroup(x.coursegroup, value.coursegroup) && moment(x.startdatetime) < b && moment(x.enddatetime) > a); if (o) ctx.warning = `This time overlaps with ${o.title}.`; }
    return value;
  }
};
function clean(area, input = {}, given = {}) {
  const ctx = { others: [], today: new Date(Date.now() + 19800000).toISOString().slice(0, 10), ...given }, errors = {};
  const value = RESOURCE[area] ? RULES.resource(input, ctx, errors, area) : ONLINE.includes(area) ? RULES.assessment(input, ctx, errors, area) : RULES[area](input, ctx, errors);
  if (RESOURCE[area]) value.resourcetype = RESOURCE[area];
  return { value, errors, warning: ctx.warning || '', questionerrors: ctx.questionerrors };
}
function cleanOutcome(input = {}, others = []) {
  const kind = OUTCOMES.find(x => key(x) === key(input.kind)) || '', value = { kind, code: text(input.code).toUpperCase().replace(/\s+/g, ''), outcome: text(input.outcome) }, errors = {}; value.status = status(input, errors, ['Active', 'Inactive']);
  if (!kind) errors.kind = 'Choose PO, PSO or PEO';
  need(value, errors, [['code', `Enter the number, such as ${kind || 'PO'}1`, 20], ['outcome', 'Enter the outcome', 5000]]);
  const mine = others.filter(o => o.kind === kind), twice = same(mine, o => key(o.code) === key(value.code), 'number'), text2 = same(mine, o => key(o.outcome) === key(value.outcome), 'outcome');
  if (value.code && twice) errors.code = twice; if (value.outcome && text2) errors.outcome = text2;
  return { value, errors };
}
// Excel holds one quiz question per row; the rows of one quiz are joined by course and title.
function quizFromRows(rows) {
  const first = rows[0], pick = f => text(rows.find(r => text(r[f]))?.[f]);
  return { ...first, title: first.title, module: pick('module'), topic: pick('topic'), startdatetime: pick('startdatetime'), enddatetime: pick('enddatetime'), facultyemail: pick('facultyemail'), coursegroup: pick('coursegroup'), status: pick('status'),
    questions: rows.map(r => { const section = text(r.section), right = text(r.correct).toUpperCase().split(/[\s,;/]+/).filter(Boolean); return { section, question: r.question, score: r.score, options: ['A', 'B', 'C', 'D'].map(l => ({ text: r[`option${l.toLowerCase()}`], iscorrect: right.includes(l) })) }; }) };
}
module.exports = { PREREADING, ONLINE, CONTEXT, BLOOM, CONTENT, OUTCOMES, AREAS, RESOURCE, belongs, isDate, isLink, moment, clean, cleanOutcome, quizFromRows, text, key };
