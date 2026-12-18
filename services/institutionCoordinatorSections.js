const text = value => String(value ?? '').trim();
const field = (name, label, type = 'text', extras = {}) => ({ name, label, type, ...extras });
const required = { required: true };
const number = (name, label, sample = 0, extras = {}) => field(name, label, 'number', { min: 0, default: sample, sample, ...extras });
const choice = (name, label, options, value) => field(name, label, 'select', { options, default: value || options[0], sample: value || options[0] });
const state = () => choice('status', 'Status', ['Active', 'Inactive']);
const resourceFields = [
  field('title', 'Title', 'text', { ...required, sample: 'Introduction' }), field('section', 'Section'), field('module', 'Module', 'text', { sample: 'Module 1' }), field('topic', 'Topic'),
  field('description', 'Description', 'multiline', { sample: 'Course introduction and learning activities' }),
  field('url', 'Document / video link', 'url', { upload: true, sample: 'https://example.com/material.pdf' }), number('order', 'Order', 1, { integer: true }),
  field('facultyemail', 'Faculty', 'reference', { reference: 'faculty', sample: '' }), state()
];
const definitions = {
  assessment: { title: 'Assessment components', model: 'assessmentcomponentds', typefield: 'componenttype', identity: ['assessmentcomponent', 'assessmentgroup', 'scoretype'], fields: [
    field('assessmentcomponent', 'Assessment component', 'text', { ...required, sample: 'Mid semester' }), field('assessmentgroup', 'Assessment group'),
    choice('grouptype', 'Group type', ['', 'Best', 'Average'], ''), choice('scoretype', 'Score type', ['Internal', 'External']),
    number('marks', 'Maximum marks', 50), number('passmarks', 'Pass marks', 20),
    number('weightagepercentage', 'Weightage (%)', 20, { max: 100, store: 'weightage', scale: .01 }), number('credits', 'Component credits'), state()
  ] },
  workload: { title: 'Workload', model: 'workloadassignmentds', typefield: 'coursetype', identity: ['facultyemail', 'module'], fields: [
    field('facultyemail', 'Faculty', 'reference', { reference: 'faculty', ...required, sample: 'faculty@example.com' }),
    field('modules', 'Modules (comma separated)', 'list', { sample: 'Module 1,Module 2' }), field('module', 'Module'), number('hoursperweek', 'Hours per week', 4), state()
  ] },
  syllabus: { title: 'Syllabus', model: 'syllabusds', typefield: 'coursetype', identity: ['unit', 'module', 'chaptercontentslno'], fields: [
    field('unit', 'Unit', 'text', { sample: '1' }), field('module', 'Module', 'text', { ...required, sample: 'Module 1' }),
    field('syllabus', 'Syllabus content', 'multiline', { ...required, sample: 'Introduction and fundamental concepts' }), field('referencebook', 'Reference book'), number('coveragepercentage', 'Coverage (%)', 100, { max: 100 }),
    field('sourcefilelink', 'Document link', 'url', { upload: true }), field('sourcefilename', 'Document name'),
    field('term', 'Term', 'number', { min: 1, max: 3, integer: true }), number('lhweightage', 'LH weightage'), number('nlhweightage', 'NLH weightage'), field('chaptercontentslno', 'Chapter content serial number'), field('chaptercontent', 'Chapter content', 'multiline')
  ] },
  material: { title: 'Course material', model: 'neplmsresourceds', typefield: 'coursetype', resourcetype: 'Course Material', identity: ['title', 'section', 'module'], fields: [...resourceFields, choice('employabilityrelated', 'Employability related', ['No', 'Yes'])] },
  lessonplan: { title: 'Lesson plan', model: 'neplmsresourceds', typefield: 'coursetype', resourcetype: 'Lesson Plan', identity: ['title', 'section', 'module'], fields: [...resourceFields] },
  sequence: { title: 'Sequence', model: 'neplmslessoncontentds', typefield: 'coursetype', identity: ['lessonresourceid', 'sequence'], fields: [
    field('lessonresourceid', 'Lesson plan', 'reference', { reference: 'lessons', ...required, sample: 'SELECT_LESSON_PLAN_ID' }), number('sequence', 'Sequence', 1, { min: 1, integer: true }),
    choice('contenttype', 'Content type', ['Text', 'File Link', 'Infographics', 'Video Link', 'Quiz', 'Mindmap', 'Flash Card']),
    field('title', 'Title', 'text', { ...required, sample: 'Introduction' }), field('section', 'Section'), field('description', 'Content / description', 'multiline', { sample: 'Read the introductory concepts' }), field('topics', 'Topics'),
    field('filelink', 'File link', 'url', { upload: true }), field('videolink', 'Video link', 'url'),
    field('quizid', 'Quiz', 'reference', { reference: 'quizzes' }), field('mindmapid', 'Mindmap', 'reference', { reference: 'mindmaps' }),
    field('flashcards', 'Flashcards (JSON)', 'json', { sample: '[]', default: '[]' }), state()
  ] },
  assignments: { title: 'Assignments', model: 'neplmsresourceds', typefield: 'coursetype', resourcetype: 'Assignment', identity: ['title', 'section', 'module'], fields: [...resourceFields, field('duedate', 'Due date', 'date', { ...required, sample: '2026-12-31' }), number('fullmarks', 'Maximum marks', 100)] }
};
function payloadFromFields(definition, input) {
  const payload = {}, unset = {};
  for (const f of definition.fields) {
    const raw = input[f.name] ?? f.default ?? '';
    const name = f.store || f.name;
    if (raw === '' || raw == null) {
      if (f.required) throw Error(`${f.label} is required`);
      if (f.type === 'reference' || f.type === 'number' || f.name === 'grouptype') unset[name] = 1;
      else payload[name] = f.type === 'list' || f.type === 'json' ? [] : '';
      continue;
    }
    if (f.type === 'number') {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < (f.min ?? 0) || value > (f.max ?? Number.MAX_SAFE_INTEGER) || (f.integer && !Number.isInteger(value))) throw Error(`Enter a valid ${f.label}`);
      payload[name] = value * (f.scale || 1);
    } else if (f.type === 'list') payload[name] = (Array.isArray(raw) ? raw : String(raw).split(',')).map(text).filter(Boolean);
    else if (f.type === 'json') {
      try { payload[name] = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw Error(`${f.label} must be valid JSON`); }
      if (!Array.isArray(payload[name]) || payload[name].some(card => !card || typeof card !== 'object' || !text(card.question) || !text(card.answer))) throw Error('Each flashcard must have a question and answer');
    } else {
      payload[name] = text(raw);
      if (f.required && !payload[name]) throw Error(`${f.label} is required`);
      if (f.type === 'select' && !f.options.includes(payload[name])) throw Error(`Select a valid ${f.label}`);
      if (f.type === 'url' && payload[name] && !/^https?:\/\//i.test(payload[name])) throw Error(`${f.label} must be an http or https link`);
      if (f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(payload[name]) || Number.isNaN(new Date(payload[name]).getTime()) || new Date(payload[name]).toISOString().slice(0, 10) !== payload[name])) throw Error(`Enter a valid ${f.label}`);
    }
  }
  if (definition === definitions.assessment && payload.passmarks > payload.marks) throw Error('Pass marks cannot exceed maximum marks');
  if (definition === definitions.sequence) {
    if (['File Link', 'Infographics'].includes(payload.contenttype) && !payload.filelink) throw Error('File link is required');
    if (payload.contenttype === 'Video Link' && !payload.videolink) throw Error('Video link is required');
    if (payload.contenttype === 'Text' && !payload.description && !payload.filelink) throw Error('Add content or a text file link');
    if (payload.contenttype === 'Quiz' && !payload.quizid) throw Error('Quiz is required');
    if (payload.contenttype === 'Mindmap' && !payload.mindmapid) throw Error('Mindmap is required');
    if (payload.contenttype === 'Flash Card' && !payload.flashcards.length) throw Error('Add at least one flashcard');
  }
  return { payload, unset };
}
function viewRow(definition, row) {
  const values = { _id: row._id, updatedAt: row.updatedAt, facultyname: row.facultyname || row.faculty || '' };
  for (const f of definition.fields) {
    const raw = row[f.store || f.name];
    values[f.name] = f.type === 'json' ? JSON.stringify(raw || [], null, 2) : f.type === 'list' ? Array.isArray(raw) ? raw.join(', ') : raw || '' : f.scale ? Math.round(Number(raw || 0) / f.scale * 10000) / 10000 : raw ?? '';
  }
  return values;
}
function templateFor(definition, options = {}) {
  return { id: '', ...Object.fromEntries(definition.fields.map(f => [f.name, f.reference === 'lessons' && options.lessons?.length ? String(options.lessons[0]._id) : f.reference === 'faculty' && options.faculty?.length ? options.faculty[0].email : f.sample ?? f.default ?? ''])) };
}
module.exports = { definitions, payloadFromFields, viewRow, templateFor };
