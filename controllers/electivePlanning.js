const router = require('express').Router();
const jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const { Requirement, Offering } = require('../Models/electiveplanningds');
const service = require('../services/electivePlanning');
const pages = { requirements: '/elective-requirements', offerings: '/elective-master', availability: '/elective-availability-check', capacity: '/elective-seat-capacity-check' };
const wrap = (page, fn) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    let actor;
    try {
      const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
      if (token.purpose) throw Error();
      actor = await require('../services/linkedInstitutionSession').actor(token);
      if (!actor || !actor.colid || !actor.role || /^Student$/i.test(actor.role)) throw Error();
      const user = await require('../Models/user').findOne({ _id: actor._id, colid: actor.authenticationcolid || actor.colid }).select('status isdisabled').lean();
      if (!user || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) throw Error();
    } catch { return res.status(401).json({ message: 'Please log in with an authorized staff account' }); }
    if (!/^Sysadmin$/i.test(actor.role)) {
      let allowed = false;
      for (const path of page ? [pages[page]] : Object.values(pages)) {
        const excluded = await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path });
        if (!excluded && (/^All$/i.test(actor.role) || await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, path))) { allowed = true; break; }
      }
      if (!allowed) return res.status(403).json({ message: 'Elective planning page access required' });
    }
    for (const source of [req.body, req.query]) if (source?.colid != null && Number(source.colid) !== Number(actor.colid)) return res.status(403).json({ message: 'Institution does not match your login' });
    await fn(req, res, actor);
  } catch (e) { res.status(e.status || 400).json({ message: e.code === 11000 ? 'A record already exists for this cohort or elective code' : e.message, ...(e.partial ? { partial: true, saved: e.saved, savedCountKnown: e.saved != null } : {}) }); }
};
async function masters(colid, year) {
  const [years, regulations, programs, semesters, institution] = await Promise.all([
    // Match the established CRM academic-years source, not current-year assignments.
    require('../Models/mprograms').distinct('year', { colid }),
    require('../Models/regulationmasterds').distinct('regulation', { colid }),
    require('../Models/mprograms').find({ colid, ...(year ? { year } : {}) }).select('year program programcode').lean(),
    require('../Models/semestermasterds').distinct('semester', { colid }),
    require('../Models/insdetails').findOne({ colid }).sort({ _id: -1 }).lean()
  ]);
  return { academicyears: years.filter(v => typeof v === 'string' && v.trim()).sort(), regulations: regulations.filter(v => typeof v === 'string' && v.trim()).sort(), programs: programs.filter(p => typeof p.program === 'string' && p.program.trim() && typeof p.programcode === 'string' && p.programcode.trim()), semesters: semesters.filter(v => typeof v === 'string' && v.trim()).sort(), institution: institution || {} };
}
router.get('/options', wrap(null, async (req, res, a) => {
  const year = req.query.academicyear == null || req.query.academicyear === '' ? '' : service.text(req.query.academicyear, 'academicyear');
  const options = await masters(a.colid, year);
  // Program codes are usable only within an explicitly selected academic year.
  options.programs = year ? [...new Map(options.programs.map(p => [JSON.stringify([p.program, p.programcode]), { program: p.program, programcode: p.programcode }])).values()] : [];
  res.json(options);
}));
function ids(body) {
  const result = body.ids || [body._id || body.id];
  if (!Array.isArray(result) || !result.length || result.length > 10000 || result.some(v => typeof v !== 'string' || !mongoose.isValidObjectId(v))) throw Error('Select 1 to 10000 valid records');
  return [...new Set(result)];
}
async function payloads(kind, body, colid, cache) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Invalid row');
  if (body.colid != null && Number(body.colid) !== Number(colid)) throw Error('Institution does not match your login');
  const academicyear = service.text(body.academicyear, 'academicyear'), regulation = service.text(body.regulation, 'regulation');
  if (!cache.has(academicyear)) cache.set(academicyear, await masters(colid, academicyear));
  const options = cache.get(academicyear);
  if (!options.academicyears.includes(academicyear)) throw Error('Select an academic year configured in Program master');
  if (!options.regulations.includes(regulation)) throw Error('Select a regulation from Regulation master');
  const selected = body.programs || (body.programcodes ? service.selection(body.programcodes, 'programcodes').map(programcode => ({ programcode })) : [{ programcode: body.programcode, program: body.program }]);
  if (!Array.isArray(selected) || !selected.length || selected.length > 1000) throw Error('Select 1 to 1000 programs');
  const programs = [];
  for (const p of selected) {
    if (!p || typeof p !== 'object') throw Error('Invalid program');
    const matches = options.programs.filter(m => p.programcode ? m.programcode === service.text(p.programcode, 'programcode') : m.program === service.text(p.program, 'program'));
    const unique = [...new Map(matches.map(m => [JSON.stringify([m.programcode, m.program]), m])).values()];
    if (unique.length !== 1 || (p.program && p.program !== unique[0].program)) throw Error('Select a unique matching program/code from Program master for this academic year');
    if (!programs.some(m => m.programcode === unique[0].programcode)) programs.push({ program: unique[0].program, programcode: unique[0].programcode });
  }
  const semesters = service.selection(body.semesters || (body.semester == null ? [] : [body.semester]), 'semesters');
  if (semesters.some(s => !options.semesters.includes(s))) throw Error('Select semesters from Semester master');
  const base = { colid, academicyear, regulation };
  if (kind === 'requirements') {
    const noofelectives = service.integer(body.noofelectives, 'noofelectives', 1000);
    if (programs.length * semesters.length > 10000) throw Error('A batch may contain at most 10000 cohorts');
    return programs.flatMap(p => semesters.map(semester => ({ ...base, ...p, semester, noofelectives })));
  }
  return [{ ...base, elective: service.text(body.elective, 'elective'), electivecode: service.text(body.electivecode, 'electivecode'), offeredby: service.text(body.offeredby, 'offeredby'), programs, semesters, capacity: service.integer(body.capacity, 'capacity', 10000000) }];
}
function natural(kind, p) {
  return kind === 'requirements' ? { colid: p.colid, academicyear: p.academicyear, regulation: p.regulation, programcode: p.programcode, semester: p.semester } : { colid: p.colid, academicyear: p.academicyear, regulation: p.regulation, electivecode: p.electivecode };
}
async function save(kind, body, colid, cache) {
  const Model = kind === 'requirements' ? Requirement : Offering, records = await payloads(kind, body, colid, cache), id = body._id || body.id;
  if (id) {
    if (!mongoose.isValidObjectId(id) || records.length !== 1) throw Error('Edit requires one valid record and a single cohort');
    const row = await Model.findOneAndUpdate({ colid, _id: id }, { $set: records[0] }, { new: true, runValidators: true });
    if (!row) throw Error('Record not found in this institution');
    return [row];
  }
  if (kind === 'requirements') {
    try {
      await Model.bulkWrite(records.map(p => ({ updateOne: { filter: natural(kind, p), update: { $set: p }, upsert: true } })), { ordered: true });
    } catch (e) {
      const writeErrors = e.writeErrors || e.result?.getWriteErrors?.() || [];
      const first = writeErrors.map(v => v.index ?? v.err?.index).filter(Number.isSafeInteger).sort((a, b) => a - b)[0];
      const result = e.result, matched = result?.matchedCount ?? result?.result?.nMatched, upserted = result?.upsertedCount ?? result?.result?.nUpserted;
      e.saved = first != null ? first : (matched != null || upserted != null) && Number.isSafeInteger(matched ?? 0) && Number.isSafeInteger(upserted ?? 0) ? (matched ?? 0) + (upserted ?? 0) : null;
      e.partial = true;
      throw e;
    }
    return records;
  }
  return [await Model.findOneAndUpdate(natural(kind, records[0]), { $set: records[0] }, { upsert: true, new: true, runValidators: true })];
}
for (const kind of ['requirements', 'offerings']) {
  const Model = kind === 'requirements' ? Requirement : Offering;
  router.post(`/${kind}/list`, wrap(kind, async (req, res, a) => {
    const year = service.text(req.body.academicyear, 'academicyear');
    const all = await Model.find({ colid: a.colid, academicyear: year }).sort({ updatedAt: -1, _id: 1 }).lean();
    const rows = service.filterRows(all, req.body.filters);
    res.json({ rows, summary: { count: rows.length }, values: service.values(all), institution: (await masters(a.colid, year)).institution });
  }));
  router.post(`/${kind}/save`, wrap(kind, async (req, res, a) => { const rows = await save(kind, req.body, a.colid, new Map()); res.json({ success: true, saved: rows.length, rows }); }));
  router.post(`/${kind}/bulk`, wrap(kind, async (req, res, a) => {
    if (!Array.isArray(req.body.rows) || !req.body.rows.length || req.body.rows.length > 1000) throw Error('Upload 1 to 1000 rows per batch');
    let saved = 0, savedCountKnown = true; const errors = [], cache = new Map();
    for (const [i, body] of req.body.rows.entries()) try {
      if (body?._id || body?.id) throw Error('Bulk uploads use natural keys, not record IDs');
      saved += (await save(kind, body, a.colid, cache)).length;
    } catch (e) {
      if (e.partial) { saved += e.saved || 0; if (e.saved == null) savedCountKnown = false; }
      errors.push({ row: i + 2, message: e.code === 11000 ? 'Duplicate cohort or elective code' : e.message, ...(e.partial ? { partial: true, saved: e.saved } : {}) });
    }
    res.json({ success: !errors.length, saved, savedCountKnown, errors });
  }));
  // The app-wide protectedDeletion middleware guards these explicit deletion paths.
  router.post(`/${kind}/delete`, wrap(kind, async (req, res, a) => { const result = await Model.deleteMany({ colid: a.colid, _id: { $in: ids(req.body) } }); res.json({ success: true, deleted: result.deletedCount }); }));
}
for (const kind of ['availability', 'capacity']) router.post(`/reports/${kind}`, wrap(kind, async (req, res, a) => {
  const year = service.text(req.body.academicyear, 'academicyear'), scope = { colid: a.colid, academicyear: year };
  const [requirements, offerings, students, options, programSemesters] = await Promise.all([
    Requirement.find(scope).lean(), Offering.find(scope).lean(),
    require('../Models/user').find({ ...scope, role: /^Student$/i }).select('_id role academicyear regulation programcode semester').lean(), masters(a.colid, year),
    require('../Models/feeconfigurationnewds').Semester.find(scope).select('academicyear programid programcode semester').lean()
  ]);
  res.json({ ...service.report({ requirements, offerings, students, programs: options.programs, semesters: options.semesters, programSemesters }, req.body, kind), institution: options.institution });
}));
module.exports = router;
