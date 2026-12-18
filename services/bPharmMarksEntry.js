const { createHash } = require('node:crypto');
const setupFields = ['coursemapid', 'academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'component', 'subcomponent', 'noofquestions', 'subcomponenttotal', 'weightage', 'componenttotal', 'componentweightage'];
const tokenFor = setup => createHash('sha256').update(JSON.stringify([String(setup._id), ...setupFields.map(field => String(setup[field] ?? ''))])).digest('hex');
function marksFor(input, setup) {
  if (!Array.isArray(input) || input.length !== setup.noofquestions) throw Error(`Enter ${setup.noofquestions} question marks`);
  const marks = input.map((raw, index) => {
    if (raw == null || (typeof raw === 'string' && !raw.trim())) return null;
    const value = Number(raw);
    if (!['number', 'string'].includes(typeof raw) || !Number.isFinite(value) || value < 0) throw Error(`Q${index + 1}: enter a non-negative mark`);
    return value;
  });
  const total = marks.reduce((sum, value) => sum + (value ?? 0), 0);
  if (!Number.isFinite(total) || total > setup.subcomponenttotal + 1e-7) throw Error(`Total marks cannot exceed ${setup.subcomponenttotal}`);
  return { marks, total: Math.round(total * 1e8) / 1e8 };
}
function preloaded(saved, setup) {
  const marks = saved?.marks || [];
  if (marks.slice(setup.noofquestions).some(value => value != null)) throw Error('The setup question count was reduced after marks were saved. Restore or review the setup before loading marks; existing question marks have not been discarded.');
  return Array.from({ length: setup.noofquestions }, (_, index) => marks[index] ?? null);
}
function studentScope(setup, colid) {
  return { colid, role: /^Student$/i, ...Object.fromEntries(['academicyear', 'regulation', 'programcode', 'semester'].map(key => [key, setup[key]])) };
}
module.exports = { setupFields, tokenFor, marksFor, preloaded, studentScope };
