// What a panel member sees and saves, for staff who log in and for outside experts who open their private link.
const { Interview, Candidate, Job, Form, File } = require('../Models/recruitdashds'), R = require('./recruitRules'), store = require('./examFileStore');
const { fail, text, checked } = R, HIDE = new Set(['pan', 'aadhar', 'contact', 'address', 'permanentaddress', 'pincode']);
async function view(i, m) {
  const [c, job] = await Promise.all([Candidate.findOne({ _id: i.candidateid, colid: i.colid }).lean(), Job.findOne({ _id: i.jobid, colid: i.colid }).lean()]), form = job?.formid ? await Form.findOne({ _id: job.formid, colid: i.colid }).lean() : null, mine = i.scores.find(s => s.memberid === m.id);
  return { _id: String(i._id), date: i.date, start: i.start, end: i.end, mode: i.mode, venue: i.venue, status: i.status, panelname: i.panelname, parameters: i.parameters, max: R.maxOf(i), member: { name: m.name, role: m.role }, score: mine || null, open: i.status === 'Scheduled' && i.date <= R.today(), stage: job?.stages?.find(s => s.id === i.stageid)?.name || '', job: { title: job?.title || '', designation: job?.designation || '', department: job?.department || '' },
    candidate: c ? { name: c.name, appno: c.appno, ugc: c.ugc?.score !== undefined ? { score: c.ugc.score } : null, answers: R.fieldsOf(form).filter(f => !HIDE.has(f.mapto) && text(c.answers?.[f.key])).map(f => [f.label, f.type === 'Date' ? R.showDay(c.answers[f.key]) : c.answers[f.key]]), files: (c.files || []).map(({ name, fileid, filename }) => ({ name, fileid, filename })) } : null };
}
async function save(i, m, body) {
  if (i.status !== 'Scheduled') throw fail(i.status === 'Completed' ? 'The scores of this interview are closed' : `This interview is ${i.status.toLowerCase()}`, 409); if (i.date > R.today()) throw fail('Scores can be entered from the day of the interview', 409);
  const v = { ...checked(R.cleanScore(body, i.parameters)), memberid: m.id, at: new Date() }, open = { _id: i._id, status: 'Scheduled' };
  const u = await Interview.updateOne({ ...open, 'scores.memberid': m.id }, { $set: { 'scores.$': v } }); if (!u.matchedCount) { const p = await Interview.updateOne({ ...open, 'scores.memberid': { $ne: m.id } }, { $push: { scores: v } }); if (!p.matchedCount) throw fail('The scores of this interview are closed', 409); } return { message: 'Your score is saved', total: v.total };
}
async function file(i, fileid) { const c = await Candidate.findOne({ _id: i.candidateid, colid: i.colid }).select('files').lean(); if (!c?.files.some(f => f.fileid === text(fileid))) throw fail('File not found', 404); const f = await File.findOne({ _id: fileid, colid: i.colid }).lean(); if (!f) throw fail('File not found', 404); return { f, data: await store.get(f) }; }
const sendFile = (res, { f, data }) => { res.set({ 'Cache-Control': 'no-store', 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.filename)}` }); res.send(data); };
module.exports = { view, save, file, sendFile };
