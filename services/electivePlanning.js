const fields = ['academicyear', 'regulation', 'program', 'programcode', 'semester', 'status', 'electivecode', 'offeredby'];
function text(value, field = 'value') {
  if (!['string', 'number'].includes(typeof value) || !String(value).trim() || String(value).length > 250) throw Error(`${field} is required (maximum 250 characters)`);
  return String(value).trim();
}
function integer(value, field, max) {
  if (!['string', 'number'].includes(typeof value) || String(value).trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > max) throw Error(`${field} must be an integer from 0 to ${max}`);
  return Number(value);
}
function selection(value, field) {
  const rows = Array.isArray(value) ? value : typeof value === 'string' ? value.split(';') : [];
  if (!rows.length || rows.length > 1000) throw Error(`Select 1 to 1000 ${field}`);
  return [...new Set(rows.map(v => text(v, field)))];
}
const key = r => JSON.stringify([r.academicyear, r.regulation, r.programcode, r.semester].map(value => String(value ?? '')));
const compatible = (r, o) => r.academicyear === o.academicyear && r.regulation === o.regulation && o.programs.some(p => p.programcode === r.programcode) && o.semesters.includes(r.semester);
function fieldValues(r, field) {
  if ((field === 'electivecode' || field === 'offeredby') && r.offerings) return r.offerings.map(o => o[field]);
  if ((field === 'program' || field === 'programcode') && r.programs) return r.programs.map(p => p[field]);
  if (field === 'semester' && r.semesters) return r.semesters;
  return [r[field]];
}
function filterRows(rows, filters = []) {
  if (!Array.isArray(filters) || filters.length > 30) throw Error('Invalid filters');
  const checks = filters.map(f => {
    if (!f || !fields.includes(f.field)) throw Error('Invalid filter field');
    const values = Array.isArray(f.value) ? f.value : [f.value];
    if (values.length > 1000 || values.some(v => !['string', 'number'].includes(typeof v))) throw Error('Invalid filter values');
    return { field: f.field, values: values.map(String).filter(Boolean) };
  });
  return rows.filter(r => checks.every(({ field, values }) => !values.length || fieldValues(r, field).some(v => values.includes(String(v ?? '')))));
}
function values(rows) {
  return Object.fromEntries(fields.map(f => [f, [...new Set(rows.flatMap(r => fieldValues(r, f)).filter(v => v != null && v !== ''))].sort()]));
}
// Residual augmenting paths allow a constrained cohort to displace flexible assignments.
function allocate(rows, offerings) {
  const sink = 1 + rows.length + offerings.length, graph = Array.from({ length: sink + 1 }, () => []);
  function edge(a, b, capacity) {
    const forward = { to: b, capacity, reverse: graph[b].length, original: capacity };
    graph[a].push(forward); graph[b].push({ to: a, capacity: 0, reverse: graph[a].length - 1 });
    return forward;
  }
  const demandEdges = rows.map((r, i) => edge(0, 1 + i, r.requiredSeats || 0));
  offerings.forEach((o, j) => edge(1 + rows.length + j, sink, o.capacity));
  rows.forEach((r, i) => offerings.forEach((o, j) => { if (compatible(r, o)) edge(1 + i, 1 + rows.length + j, r.studentCount); }));
  let total = 0;
  for (;;) {
    const parent = Array(graph.length).fill(null), queue = [0]; parent[0] = true;
    for (let h = 0; h < queue.length && !parent[sink]; h++) for (const e of graph[queue[h]]) if (e.capacity > 0 && !parent[e.to]) { parent[e.to] = { from: queue[h], edge: e }; queue.push(e.to); }
    if (!parent[sink]) break;
    let amount = Number.MAX_SAFE_INTEGER;
    for (let n = sink; n !== 0; n = parent[n].from) amount = Math.min(amount, parent[n].edge.capacity);
    for (let n = sink; n !== 0; n = parent[n].from) { const e = parent[n].edge; e.capacity -= amount; graph[n][e.reverse].capacity += amount; }
    total += amount;
  }
  rows.forEach((r, i) => { r.allocatedSeats = demandEdges[i].original - demandEdges[i].capacity; r.allocationShortfall = r.requiredSeats == null ? null : r.requiredSeats - r.allocatedSeats; });
  return total;
}
function report({ requirements = [], offerings = [], students = [], programs = [], semesters = [], programSemesters = [] }, body = {}, mode = 'capacity') {
  const year = text(body.academicyear, 'academicyear');
  const reqs = requirements.filter(r => r.academicyear === year), supply = offerings.filter(o => o.academicyear === year).sort((a, b) => keyOffering(a).localeCompare(keyOffering(b)));
  const cohorts = new Map();
  for (const p of programs.filter(p => p.year === year && p.programcode && p.program)) {
    const contexts = [...new Set([
      ...reqs.filter(r => r.programcode === p.programcode).map(r => r.regulation),
      ...supply.filter(o => o.programs.some(v => v.programcode === p.programcode)).map(o => o.regulation),
      ...students.filter(s => s.academicyear === year && /^Student$/i.test(s.role) && s.programcode === p.programcode).map(s => s.regulation)
    ].filter(Boolean))];
    const mapped = programSemesters.filter(s => s.academicyear === year && s.semester && (s.programcode === p.programcode || (!s.programcode && s.programid && p._id && String(s.programid) === String(p._id))));
    const terms = [...new Set(mapped.length ? mapped.map(s => s.semester) : semesters)];
    for (const semester of terms) for (const regulation of contexts) {
      const r = { academicyear: year, regulation, programcode: p.programcode, program: p.program, semester, studentCount: 0, candidateCohort: true, cohortSource: mapped.length ? 'Programwise semester candidate' : 'Global semester candidate' };
      cohorts.set(key(r), r);
    }
  }
  for (const r of reqs) cohorts.set(key(r), { ...r, studentCount: 0, candidateCohort: false, cohortSource: 'Requirement' });
  const seen = new Set();
  for (const s of students) {
    if (s.academicyear !== year || !/^Student$/i.test(s.role) || seen.has(String(s._id))) continue;
    seen.add(String(s._id));
    const k = key(s);
    if (!cohorts.has(k)) cohorts.set(k, { academicyear: year, regulation: s.regulation || '', programcode: s.programcode || '', semester: s.semester || '', studentCount: 0 });
    const r = cohorts.get(k);
    r.studentCount++; r.candidateCohort = false;
    if (r.noofelectives == null) r.cohortSource = 'Student';
  }
  const all = [...cohorts.values()].sort((a, b) => key(a).localeCompare(key(b))).map(r => {
    const configured = r.noofelectives != null, details = supply.filter(o => compatible(r, o));
    const requiredCount = configured ? r.noofelectives : null, availableCount = new Set(details.map(o => o.electivecode)).size;
    return { ...r, _id: key(r), program: programs.find(p => p.year === year && p.programcode === r.programcode)?.program || r.program || '', requiredCount, availableCount, shortfall: configured ? Math.max(0, requiredCount - availableCount) : null, requiredSeats: configured ? r.studentCount * requiredCount : null, availableSeats: details.reduce((s, o) => s + o.capacity, 0), sharedCapacity: details.some(o => o.programs.length > 1 || o.semesters.length > 1), offerings: details };
  });
  const allocated = allocate(all, supply);
  all.forEach(r => { r.status = r.requiredCount == null ? 'Not configured' : (mode === 'availability' ? r.shortfall > 0 : r.allocationShortfall > 0 || r.availableSeats < r.requiredSeats) ? 'Deficient' : 'OK'; });
  const rows = filterRows(all, body.filters), summary = { count: rows.length, ok: 0, deficient: 0, notConfigured: 0, studentCount: 0, requiredCount: 0, availableCount: 0, shortfall: 0, requiredSeats: 0, availableSeats: 0, allocatedSeats: 0, allocationShortfall: 0 };
  rows.forEach(r => {
    summary[r.status === 'OK' ? 'ok' : r.status === 'Deficient' ? 'deficient' : 'notConfigured']++;
    for (const f of ['studentCount', 'requiredCount', 'availableCount', 'shortfall', 'requiredSeats', 'allocatedSeats', 'allocationShortfall']) summary[f] += r[f] || 0;
  });
  summary.availableSeats = supply.filter(o => rows.some(r => compatible(r, o))).reduce((s, o) => s + o.capacity, 0);
  Object.assign(summary, { fullYearRequiredSeats: all.reduce((s, r) => s + (r.requiredSeats || 0), 0), fullYearAvailableSeats: supply.reduce((s, o) => s + o.capacity, 0), fullYearAllocatedSeats: allocated, analysisScope: 'Full academic year; filters applied after allocation' });
  summary.fullYearAllocationShortfall = summary.fullYearRequiredSeats - allocated;
  return { rows, summary, values: values(all), charts: { status: ['OK', 'Deficient', 'Not configured'].map(name => ({ name, value: rows.filter(r => r.status === name).length })) } };
}
const keyOffering = o => JSON.stringify([o.regulation, o.electivecode]);
module.exports = { text, integer, selection, key, compatible, filterRows, values, allocate, report };
