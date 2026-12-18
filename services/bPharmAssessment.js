const text = value => String(value ?? '').trim();
const numericFields = [
  { name: 'noofquestions', label: 'No. of questions', min: 1, integer: true, sample: 20 },
  { name: 'subcomponenttotal', label: 'Subcomponent total', min: 0, sample: 20 },
  { name: 'weightage', label: 'Weightage (%)', min: 0, max: 100, sample: 20 },
  { name: 'componenttotal', label: 'Component total', min: 0, sample: 100 },
  { name: 'componentweightage', label: 'Component weightage (%)', min: 0, max: 100, sample: 50 }
];
const contextFields = ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode'];
function values(input) {
  if (typeof input.component !== 'string' || typeof input.subcomponent !== 'string') throw Error('Component and subcomponent must be text');
  const output = { component: text(input.component), subcomponent: text(input.subcomponent) };
  if (!output.component || !output.subcomponent) throw Error('Component and subcomponent are required');
  for (const field of numericFields) {
    const raw = input[field.name], value = Number(raw);
    if (!['number', 'string'].includes(typeof raw) || text(raw) === '' || !Number.isFinite(value) || value < field.min || value > (field.max ?? Number.MAX_SAFE_INTEGER) || (field.integer && !Number.isInteger(value))) throw Error(`Enter a valid ${field.label}${field.max === 100 ? ' between 0 and 100' : ''}`);
    output[field.name] = value;
  }
  return output;
}
function template(course) {
  return { id: '', coursemapid: course?._id ? String(course._id) : '', academicyear: course?.academicyear || '2026-27', regulation: course?.regulation || 'R2026', programcode: course?.programcode || 'BPHARM', semester: course?.semester || '1', coursecode: course?.coursecode || 'BP101T', component: 'Internal', subcomponent: 'Mid semester', ...Object.fromEntries(numericFields.map(field => [field.name, field.sample])) };
}
module.exports = { numericFields, contextFields, values, template, text };
