const { flatten } = require('./bPharmProcessing');
const views = ['subcomponents', 'components', 'courses'];
const states = ['Complete', 'Pending', 'Configuration error', 'Invalid marks'];
const progressStates = ['Not processed', 'Processed', 'Outdated'];
const field = (name, label, type = 'text', extra = {}) => ({ name, label, type, ...extra });
const common = [field('academicyear', 'Academic year', 'select'), field('regulation', 'Regulation', 'select'), field('program', 'Program', 'select'), field('programcode', 'Program code', 'select'), field('semester', 'Semester', 'select'), field('course', 'Course', 'select'), field('coursecode', 'Course code', 'select'), field('coursetype', 'Course type', 'select'), field('student', 'Student'), field('regno', 'Regno'), field('email', 'Email'), field('rollno', 'Roll no'), field('status', 'Row status', 'select', { options: states }), field('coursestatus', 'Course status', 'select', { options: states }), field('processingstatus', 'Processing status', 'select', { options: progressStates }), field('processedat', 'Processed at', 'date'), field('processedby', 'Processed by')];
const numeric = (name, label) => field(name, label, 'number');
const fieldsByView = {
  subcomponents: [...common, field('component', 'Component', 'select'), field('subcomponent', 'Subcomponent', 'select'), numeric('noofquestions', 'Questions'), numeric('answeredquestions', 'Answered questions'), numeric('rawtotal', 'Question total'), numeric('rawmaximum', 'Subcomponent maximum'), numeric('weightage', 'Subcomponent weightage (%)'), numeric('weightedmarks', 'Weighted subcomponent marks'), numeric('componenttotal', 'Component maximum'), numeric('componentweightage', 'Component weightage (%)')],
  components: [...common, field('component', 'Component', 'select'), numeric('rawtotal', 'Raw question total'), numeric('rawmaximum', 'Raw maximum'), numeric('subcomponentcount', 'Subcomponents'), numeric('completedsubcomponents', 'Complete subcomponents'), numeric('configuredweightage', 'Subcomponent weightage total (%)'), numeric('weightedmarks', 'Component marks'), numeric('availableweightedmarks', 'Provisional component marks'), numeric('componenttotal', 'Component maximum'), numeric('componentweightage', 'Component weightage (%)'), numeric('contribution', 'Course contribution (%)'), numeric('availablecontribution', 'Provisional contribution (%)')],
  courses: [...common, numeric('componentcount', 'Components'), numeric('completedcomponents', 'Complete components'), numeric('configuredweightage', 'Component weightage total (%)'), numeric('weightedtotal', 'Final weighted total (%)'), numeric('availableweightedtotal', 'Provisional weighted total (%)')]
};
function validateScope(input) {
  if (!views.includes(input.view)) throw Error('Select a valid result view');
  if (typeof input.academicyear !== 'string' || !input.academicyear.trim() || input.academicyear.length > 100) throw Error('Select an academic year');
  if (input.filters != null && (!Array.isArray(input.filters) || input.filters.length > 30)) throw Error('Use at most 30 filters');
  const filters = (input.filters || []).map(filter => {
    const f = fieldsByView[input.view].find(item => item.name === filter.field);
    if (!f) throw Error('Unknown filter field');
    const ops = ['eq', 'ne', 'empty', 'notempty', ...(f.type === 'number' ? ['gt', 'gte', 'lt', 'lte'] : f.type === 'date' ? ['before', 'after'] : ['in', 'contains'])];
    if (!ops.includes(filter.operator)) throw Error(`Invalid operator for ${f.label}`);
    if (['empty', 'notempty'].includes(filter.operator)) return { field: f.name, operator: filter.operator };
    let value = filter.value;
    if (filter.operator === 'in') {
      if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some(item => typeof item !== 'string' || item.length > 500)) throw Error(`Choose valid values for ${f.label}`);
    } else if (!['string', 'number'].includes(typeof value) || String(value).length > 1000 || String(value).trim() === '') throw Error(`Enter a filter value for ${f.label}`);
    if (f.type === 'number') { value = Number(value); if (!Number.isFinite(value)) throw Error(`Enter a numeric value for ${f.label}`); }
    if (f.type === 'date') {
      const parsed = new Date(value);
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw Error(`Enter a date for ${f.label}`);
      value = new Date(`${value}T00:00:00+05:30`).getTime();
    }
    return { field: f.name, operator: filter.operator, value, type: f.type };
  });
  return { view: input.view, academicyear: input.academicyear.trim(), filters };
}
function matches(row, filters) {
  return filters.every(filter => {
    let raw = row[filter.field];
    const empty = raw == null || raw === '';
    if (filter.operator === 'empty') return empty;
    if (filter.operator === 'notempty') return !empty;
    if (empty) return filter.operator === 'ne';
    const norm = value => String(value).toLowerCase();
    if (filter.operator === 'in') return filter.value.some(value => norm(value) === norm(raw));
    if (filter.operator === 'contains') return norm(raw).includes(norm(filter.value));
    if (filter.type === 'date') {
      const time = new Date(raw).getTime(), start = filter.value, end = start + 86400000;
      if (filter.operator === 'eq') return time >= start && time < end;
      if (filter.operator === 'ne') return time < start || time >= end;
      return filter.operator === 'before' ? time < start : time >= end;
    }
    if (filter.type === 'number') raw = Number(raw);
    else raw = norm(raw);
    const value = ['number', 'date'].includes(filter.type) ? filter.value : norm(filter.value);
    if (filter.operator === 'eq') return raw === value;
    if (filter.operator === 'ne') return raw !== value;
    if (['gt', 'after'].includes(filter.operator)) return raw > value;
    if (filter.operator === 'gte') return raw >= value;
    if (['lt', 'before'].includes(filter.operator)) return raw < value;
    return raw <= value;
  });
}
function report(groups, scope) {
  const rows = flatten(groups, scope.view).filter(row => matches(row, scope.filters));
  const summary = { rows: rows.length, students: new Set(rows.map(row => row.studentid)).size, complete: rows.filter(row => row.status === 'Complete').length, pending: rows.filter(row => row.status === 'Pending').length, invalid: rows.filter(row => ['Configuration error', 'Invalid marks'].includes(row.status)).length, outdated: rows.filter(row => row.processingstatus === 'Outdated').length };
  return { rows, summary, fields: fieldsByView[scope.view], view: scope.view };
}
module.exports = { fieldsByView, views, validateScope, matches, report };
