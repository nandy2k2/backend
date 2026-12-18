const { createHash } = require('node:crypto');
const { setupFields } = require('./bPharmMarksEntry');
const text = value => String(value ?? '').trim();
const round = value => Math.round(value * 1e8) / 1e8;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const calculationVersion = 'normalized-v1';
const keyFor = (coursemapid, studentid) => hash([String(coursemapid), String(studentid)]);
const academicFields = ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode'];
const scopeKey = row => JSON.stringify(['academicyear', 'regulation', 'programcode', 'semester'].map(field => text(row[field])));
const sameScope = (a, b) => academicFields.every(field => text(a[field]) === text(b[field])) && String(a.coursemapid) === String(b.coursemapid);
const numeric = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const unique = rows => [...new Set(rows.filter(Boolean))];
const statusFor = (configIssues, children) => configIssues.length || children.some(row => row.status === 'Configuration error') ? 'Configuration error' : children.some(row => row.status === 'Invalid marks') ? 'Invalid marks' : children.some(row => row.status !== 'Complete') ? 'Pending' : 'Complete';

function subcomponent(setup, saved, parent, orphan = false) {
  const config = [], errors = [];
  if (orphan) config.push('Assessment setup is missing');
  if (!Number.isSafeInteger(setup.noofquestions) || setup.noofquestions < 1) config.push('Question count must be a positive integer');
  for (const field of ['subcomponenttotal', 'componenttotal']) if (!numeric(setup[field])) config.push(`${field} is invalid`);
  for (const field of ['weightage', 'componentweightage']) if (!numeric(setup[field], 0, 100)) config.push(`${field} must be between 0 and 100`);
  if (setup.subcomponenttotal === 0 && setup.weightage > 0) config.push('A positive-weight subcomponent needs a non-zero maximum');
  if (!text(setup.component) || !text(setup.subcomponent)) config.push('Component and subcomponent names are required');
  if (saved.length > 1) errors.push('Duplicate saved mark records');
  const source = saved[0], marks = [];
  if (source && !sameScope(source, setup)) errors.push('Saved marks no longer match the setup academic context');
  const input = source?.marks || [];
  if (!Array.isArray(input)) errors.push('Question marks must be an array');
  else {
    if (input.slice(setup.noofquestions).some(value => value != null && value !== '')) errors.push('Question count was reduced; entered marks would be discarded');
    for (const [index, value] of input.slice(0, setup.noofquestions).entries()) {
      if (value == null || value === '') { marks.push(null); continue; }
      if (!numeric(value)) { errors.push(`Q${index + 1} has an invalid mark`); marks.push(null); }
      else marks.push(value);
    }
  }
  const answered = marks.filter(value => value != null).length;
  const raw = answered ? marks.reduce((sum, value) => sum + (value || 0), 0) : null;
  if (raw != null && raw > setup.subcomponenttotal + 1e-7) errors.push('Question total exceeds the subcomponent maximum');
  let status = config.length ? 'Configuration error' : errors.length ? 'Invalid marks' : answered !== setup.noofquestions ? 'Pending' : 'Complete';
  let weighted = status === 'Complete' ? setup.weightage === 0 ? 0 : raw / setup.subcomponenttotal * setup.componenttotal * setup.weightage / 100 : null;
  if (weighted != null && !Number.isFinite(weighted)) { errors.push('Weighted marks are not finite; review setup maxima'); weighted = null; status = 'Invalid marks'; }
  return {
    setupid: String(setup._id), component: text(setup.component), subcomponent: text(setup.subcomponent),
    noofquestions: setup.noofquestions, answeredquestions: answered, rawtotal: raw == null ? null : round(raw), rawmaximum: setup.subcomponenttotal,
    weightage: setup.weightage, componenttotal: setup.componenttotal, componentweightage: setup.componentweightage,
    weightedmarks: weighted == null ? null : round(weighted), marks, status,
    issues: [...config, ...errors, ...(status === 'Pending' ? [`${setup.noofquestions - answered} question mark(s) missing`] : [])],
    ...parent
  };
}

function calculate(setups, marks, students, snapshots = []) {
  const courses = new Map(), profiles = new Map(students.map(row => [String(row._id), row]));
  const studentsByScope = new Map();
  for (const student of students) {
    const key = scopeKey(student);
    if (!studentsByScope.has(key)) studentsByScope.set(key, []);
    studentsByScope.get(key).push(student);
  }
  for (const [kind, source] of [['setups', setups], ['marks', marks]]) for (const row of source) {
    const key = String(row.coursemapid);
    if (!courses.has(key)) courses.set(key, { setups: [], marks: [] });
    courses.get(key)[kind].push(row);
  }
  const persisted = new Map(snapshots.map(row => [keyFor(row.coursemapid, row.studentid), row]));
  const output = [];
  for (const [coursemapid, source] of courses) {
    const first = source.setups[0] || source.marks[0], people = new Set();
    for (const student of studentsByScope.get(scopeKey(first)) || []) people.add(String(student._id));
    for (const mark of source.marks) people.add(String(mark.studentid));
    const setupById = new Map(source.setups.map(row => [String(row._id), row]));
    const byStudent = new Map();
    for (const row of source.marks) { const id = String(row.studentid); if (!byStudent.has(id)) byStudent.set(id, []); byStudent.get(id).push(row); }
    const courseConfig = [];
    if (!source.setups.length) courseConfig.push('No assessment setup exists for this course');
    if (source.setups.some(row => !sameScope(row, first))) courseConfig.push('Course setups have conflicting academic contexts');
    for (const studentid of people) {
      const studentMarks = byStudent.get(studentid) || [], profile = profiles.get(studentid), old = studentMarks[0];
      const common = {
        coursemapid, studentid, ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'coursetype'].map(field => [field, text(first[field])])),
        student: profile?.name ?? old?.student ?? '', regno: profile?.regno ?? old?.regno ?? '', email: profile?.email ?? old?.email ?? '', rollno: profile?.rollno ?? old?.rollno ?? ''
      };
      const bySetup = new Map();
      for (const row of studentMarks) { const id = String(row.setupid); if (!bySetup.has(id)) bySetup.set(id, []); bySetup.get(id).push(row); }
      const subs = source.setups.map(row => subcomponent(row, bySetup.get(String(row._id)) || [], {}));
      for (const [id, orphanMarks] of bySetup) if (!setupById.has(id)) subs.push(subcomponent({ ...orphanMarks[0], _id: id }, orphanMarks, {}, true));
      const components = [];
      for (const name of unique(subs.map(row => row.component))) {
        const rows = subs.filter(row => row.component === name), base = rows[0], config = [];
        if (rows.some(row => row.componenttotal !== base.componenttotal || row.componentweightage !== base.componentweightage)) config.push('Component maximum and component weightage must agree across its subcomponents');
        const weight = rows.reduce((sum, row) => sum + (Number(row.weightage) || 0), 0);
        if (Math.abs(weight - 100) > 1e-6) config.push(`Subcomponent weightages total ${round(weight)}%, not 100%`);
        if (base.componenttotal === 0 && base.componentweightage > 0) config.push('A positive-weight component needs a non-zero maximum');
        const status = statusFor(config, rows);
        const weighted = status === 'Complete' ? rows.reduce((sum, row) => sum + row.weightedmarks, 0) : null;
        const consistent = rows.every(row => row.componenttotal === base.componenttotal && row.componentweightage === base.componentweightage);
        const availableRows = rows.filter(row => row.weightedmarks != null);
        const available = consistent && availableRows.length ? availableRows.reduce((sum, row) => sum + row.weightedmarks, 0) : null;
        const availableContribution = available == null || !numeric(base.componentweightage, 0, 100) || !numeric(base.componenttotal) || (base.componenttotal === 0 && base.componentweightage > 0) ? null : base.componentweightage === 0 ? 0 : round(available / base.componenttotal * base.componentweightage);
        components.push({ component: name, rawtotal: rows.some(row => row.rawtotal != null) ? round(rows.reduce((sum, row) => sum + (row.rawtotal || 0), 0)) : null,
          rawmaximum: round(rows.reduce((sum, row) => sum + (Number(row.rawmaximum) || 0), 0)), componenttotal: base.componenttotal, componentweightage: base.componentweightage,
          configuredweightage: round(weight), subcomponentcount: rows.length, completedsubcomponents: rows.filter(row => row.status === 'Complete').length,
          weightedmarks: weighted == null ? null : round(weighted), availableweightedmarks: available == null ? null : round(available), availablecontribution: availableContribution,
          contribution: weighted == null ? null : base.componentweightage === 0 ? 0 : round(weighted / base.componenttotal * base.componentweightage),
          status, issues: unique([...config, ...rows.flatMap(row => row.issues.map(issue => `${row.subcomponent}: ${issue}`))]) });
      }
      const config = [...courseConfig], totalWeight = components.reduce((sum, row) => sum + (Number(row.componentweightage) || 0), 0);
      if (Math.abs(totalWeight - 100) > 1e-6) config.push(`Component weightages total ${round(totalWeight)}%, not 100%`);
      const status = statusFor(config, components);
      const key = keyFor(coursemapid, studentid);
      const fingerprint = hash({ calculationVersion, setup: source.setups.map(row => [String(row._id), ...setupFields.map(field => String(row[field] ?? ''))]).sort((a, b) => a[0].localeCompare(b[0])),
        marks: studentMarks.map(row => [String(row._id), String(row.setupid), row.revision ?? 0, row.marks, ...academicFields.map(field => text(row[field])), String(row.coursemapid)]).sort((a, b) => a[0].localeCompare(b[0])), student: common });
      const snapshot = persisted.get(key);
      output.push({ ...common, key, fingerprint, subcomponents: subs, components, configuredweightage: round(totalWeight),
        weightedtotal: status === 'Complete' ? round(components.reduce((sum, row) => sum + row.contribution, 0)) : null,
        availableweightedtotal: components.some(row => row.availablecontribution != null) ? round(components.reduce((sum, row) => sum + (row.availablecontribution || 0), 0)) : null,
        componentcount: components.length, completedcomponents: components.filter(row => row.status === 'Complete').length,
        status, issues: unique([...config, ...components.flatMap(row => row.issues.map(issue => `${row.component}: ${issue}`))]),
        processingstatus: !snapshot ? 'Not processed' : snapshot.fingerprint === fingerprint ? 'Processed' : 'Outdated', processedat: snapshot?.processedat || null, processedby: snapshot?.processedby || '' });
    }
  }
  return output.sort((a, b) => a.programcode.localeCompare(b.programcode) || a.semester.localeCompare(b.semester, undefined, { numeric: true }) || a.coursecode.localeCompare(b.coursecode) || a.student.localeCompare(b.student));
}
function flatten(groups, view) {
  return groups.flatMap(group => {
    const { subcomponents, components, key, ...common } = group;
    const base = { ...common, groupkey: key, coursestatus: group.status };
    if (view === 'courses') return [{ ...base, _id: key }];
    const source = view === 'components' ? components : subcomponents;
    return source.map(row => ({ ...base, ...row, _id: hash([key, view === 'components' ? row.component : row.setupid]) }));
  });
}
module.exports = { calculate, flatten, keyFor, scopeKey, academicFields };
