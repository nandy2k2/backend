// Attendance cards of Faculty dashboard 3 and Academic coordinator dashboard 2, and messages to the students at risk.
// Attached to both routers, so their login, page access and colid guard applies. A teacher sees attendance of their own
// classes; a coordinator sees the programs open to them.
const M = n => require(`../Models/${n}`), Attendance = M('neplmsattendanceds'), Timetable = M('neplmstimetableds'), User = M('user'), Alert = M('attendancealertds'), Institution = M('institutions'), Template = M('bhashwhatsapptemplateds');
const mongoose = require('mongoose'), I = require('../services/attendanceInsights'), { inScope } = require('../services/academicCoordinatorScope');
const { text, key } = I, fail = (message, status = 400, extra) => Object.assign(Error(message), { status, extra }), AGAIN = 20 * 3600e3, MAX = 10;
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
// The Ping sender is an Express handler; this calls it for one institution and returns its answer.
const ping = (action, colid, body = {}) => new Promise((resolve, reject) => { let status = 200; Promise.resolve(action({ user: { colid }, body, query: {} }, { status(n) { status = n; return this; }, json(d) { if (status >= 400) reject(Object.assign(Error(d?.error || 'Ping request failed'), { status })); else resolve(d); } })).catch(reject); });
const deps = { ping: name => (colid, body) => ping(require('./pingwhatsappsendctlrds')[name], colid, body), mail: () => require('../services/crm2DocApprovalMail').deps, senders: colid => require('../services/crm2LeadFormMail').senders(colid), senderOf: (t, colid) => require('../services/crm2LeadFormMail').senderOf(t, colid) };

function attach(router, { run }) {
  // Attendance the user may see, for the year and the chosen filters.
  async function insight(a, q, ids) {
    const year = text(q.academicyear); if (!year) throw fail('Choose an academic year'); const set = I.settings(q), and = [];
    if (a.mine) {
      const codes = [...new Set((a.scope || []).filter(s => s.academicyear === key(year)).map(s => s.coursecode))]; if (!codes.length) return I.collector(set).result(set);
      and.push({ coursecode: { $in: codes.map(exact) } });
      // Older attendance has no teacher. It counts when the class itself is theirs or has no teacher.
      const others = await Timetable.find({ colid: a.colid, academicyear: exact(year), coursecode: { $in: codes.map(exact) }, facultyemail: { $nin: [exact(a.email), '', null] } }).distinct('_id');
      and.push({ $or: [{ facultyemail: exact(a.email) }, { facultyemail: { $in: ['', null] }, classid: { $nin: others } }] });
    } else if (a.scope) and.push({ programcode: { $in: [...new Set(a.scope.map(s => s.programcode))].map(exact) } });
    for (const f of ['programcode', 'semester', 'coursecode', 'section']) if (text(q[f])) and.push({ [f]: exact(q[f]) });
    if (ids) and.push({ $or: [{ studentid: { $in: ids.filter(i => mongoose.isValidObjectId(i)).map(i => new mongoose.Types.ObjectId(i)) } }, { studentid: null, regno: { $in: ids.filter(i => i.startsWith('r:')).map(i => exact(i.slice(2))) } }] });
    const c = I.collector(set); for await (const r of Attendance.find({ colid: a.colid, academicyear: exact(year), ...(and.length ? { $and: and } : {}) }).select('classid studentid student regno program programcode semester section course coursecode academicyear localclassdate localclasstime classdate classtime attendance').lean().cursor({ batchSize: 2000 })) if (inScope(a.scope, r)) c.add(r);
    return c.result(set);
  }
  const usersOf = async (a, rows) => { const ids = rows.map(r => r.id).filter(i => mongoose.isValidObjectId(i)), regs = rows.map(r => r.regno).filter(Boolean), list = await User.find({ colid: a.colid, role: /^student$/i, $or: [{ _id: { $in: ids } }, { regno: { $in: regs } }] }).select('name email phone regno photo status guardianemail guardianmobile fathermobile mothermobile').lean(), by = new Map(list.map(u => [String(u._id), u])), reg = new Map(list.map(u => [key(u.regno), u])); return r => by.get(r.id) || reg.get(key(r.regno)); };
  const scopeLog = a => ({ colid: a.colid, ...(a.mine ? { sentby: a.email } : a.scope ? { $or: [{ sentby: a.email }, { programcode: { $in: [...new Set(a.scope.map(s => s.programcode))].map(exact) } }] } : {}) });

  // The cards and the list ask for the same figures one after the other. The screen sends a new "at" when it reloads.
  const memory = new Map(), cached = (a, q) => {
    const { summary, ...rest } = q, id = JSON.stringify([a.colid, a.email, a.mine, a.scope, rest]), old = memory.get(id); if (old && Date.now() - old.time < 60000) return old.data;
    const data = insight(a, rest); memory.delete(id); memory.set(id, { time: Date.now(), data }); if (memory.size > 20) memory.delete(memory.keys().next().value); data.catch(() => memory.delete(id)); return data;
  };
  router.get('/attendance/insights', run(async (req, res, a) => {
    const d = await cached(a, req.query); if (req.query.summary === '1') { const { rows, courses, weeks, ...figures } = d; return res.json(figures); }
    const flagged = d.rows.filter(r => r.reasons.length), of = await usersOf(a, flagged), last = new Map((await Alert.aggregate([{ $match: { ...scopeLog(a), status: { $in: ['Sent', 'Unconfirmed'] }, studentid: { $in: flagged.map(r => r.id) } } }, { $group: { _id: '$studentid', at: { $max: '$createdAt' }, n: { $sum: 1 } } }])).map(x => [x._id, x]));
    res.json({ ...d, rows: d.rows.map(r => { if (!r.reasons.length) return r; const u = of(r) || {}, has = (channel, to) => !!I.contacts(u, channel, to)[0].address; return { ...r, photo: /^https?:/i.test(u.photo || '') ? u.photo : '', can: { email: { student: has('email', 'student'), parent: has('email', 'parent') }, whatsapp: { student: has('whatsapp', 'student'), parent: has('whatsapp', 'parent') } }, contacted: last.get(r.id)?.at || null, messages: last.get(r.id)?.n || 0 }; }) });
  }));
  // Every class of one student, latest first.
  router.get('/attendance/student', run(async (req, res, a) => {
    const id = text(req.query.studentid), d = await insight(a, req.query, [id]), s = d.rows[0]; if (!s) throw fail('Student not found', 404);
    const q = { colid: a.colid, academicyear: exact(req.query.academicyear), ...(id.startsWith('r:') ? { regno: exact(id.slice(2)) } : { studentid: new mongoose.Types.ObjectId(id) }) }, codes = new Set(s.courses.map(c => key(c.code)));
    const rows = (await Attendance.find(q).select('classid course coursecode programcode semester academicyear localclassdate localclasstime classdate classtime attendance type faculty facultyemail').lean()).filter(r => codes.has(key(r.coursecode)) && inScope(a.scope, r) && (!a.mine || !text(r.facultyemail) || key(r.facultyemail) === key(a.email)));
    const sent = await Alert.find({ ...scopeLog(a), studentid: id }).sort({ createdAt: -1 }).limit(20).select('channel recipient status createdAt sentbyname subject').lean();
    res.json({ student: s, rows: rows.map(r => ({ date: text(r.localclassdate || r.classdate), time: text(r.localclasstime || r.classtime), course: r.course || r.coursecode, present: Number(r.attendance) ? 1 : 0, type: r.type || 'Regular', faculty: text(r.faculty) })).sort((x, y) => `${y.date} ${y.time}`.localeCompare(`${x.date} ${x.time}`)).slice(0, 300), sent });
  }));
  router.get('/attendance/message-options', run(async (req, res, a) => {
    const [senders, wa, school] = await Promise.all([deps.senders(a.colid), deps.ping('options')(a.colid).catch(e => ({ configs: [], templates: [], balance: 0, error: e.message })), Institution.findOne({ colid: a.colid }).select('institutionname').lean()]);
    res.json({ senders, sender: a.name, institution: text(school?.institutionname), whatsapp: { configs: wa.configs, templates: wa.templates, balance: wa.balance, error: wa.error || '' } });
  }));
  // The screen sends small groups one after another, so it can show progress. Every student is checked again here.
  router.post('/attendance/message', run(async (req, res, a) => {
    const b = req.body || {}, channel = b.channel === 'whatsapp' ? 'whatsapp' : b.channel === 'email' ? 'email' : ''; if (!channel) throw fail('Choose email or WhatsApp'); const to = ['student', 'parent', 'both'].includes(b.to) ? b.to : ''; if (!to) throw fail('Choose who gets the message', 400, { errors: { to: 'Choose who gets the message' } });
    const ids = [...new Set((Array.isArray(b.students) ? b.students : []).map(text).filter(Boolean))]; if (!ids.length) throw fail('Select at least one student'); if (ids.length > MAX) throw fail(`Send to at most ${MAX} students at a time`);
    const m = channel === 'email' ? I.cleanEmail(b) : I.cleanWhatsapp(b); let config, template;
    if (channel === 'email') config = await deps.senderOf(m, a.colid); else { template = await Template.findOne({ _id: m.templateid, colid: a.colid }).lean(); if (!template) throw fail('Choose an active Ping template', 400, { errors: { templateid: 'Choose the template' } }); if (m.values.length !== Number(template.noofvariables || 0)) throw fail('Fill every value of the template'); }
    const [d, school] = await Promise.all([insight(a, b.filters || {}, ids), Institution.findOne({ colid: a.colid }).select('institutionname').lean()]), of = await usersOf(a, d.rows), by = new Map(d.rows.map(r => [r.id, r])), results = []; let stop = '', balance;
    for (const id of ids) {
      const s = by.get(id), u = s && of(s); if (!s || !u) { results.push({ id, student: s?.name || '', status: 'Failed', error: s ? 'This student has no active login record' : 'This student is not in your attendance list' }); continue; }
      if (!s.reasons.length) { results.push({ id, student: s.name, regno: s.regno, status: 'Skipped', error: 'No longer at risk' }); continue; }
      const v = I.values(s, { minimum: d.minimum, institution: text(school?.institutionname), sender: a.name });
      for (const c of I.contacts(u, channel, to)) {
        const line = { id, student: s.name, regno: s.regno, recipient: c.recipient, to: c.address }; if (stop) { results.push({ ...line, status: 'Failed', error: stop }); continue; }
        if (!c.address) { results.push({ ...line, status: 'Failed', error: `No ${channel === 'email' ? 'email' : 'mobile number'} for the ${c.recipient.toLowerCase()}` }); continue; }
        if (b.again !== true && await Alert.exists({ colid: a.colid, studentid: id, channel, recipient: c.recipient, status: { $in: ['Sending', 'Sent', 'Unconfirmed'] }, createdAt: { $gt: new Date(Date.now() - AGAIN) } })) { results.push({ ...line, status: 'Skipped', error: 'Already messaged in the last 20 hours' }); continue; }
        const out = channel === 'email' ? I.mail(m, v) : null, params = channel === 'whatsapp' ? m.values.map(x => I.fill(x, v).replace(/\s+/g, ' ').trim().slice(0, 1000)) : null; if (params?.some(x => !x)) { results.push({ ...line, status: 'Failed', error: 'A value of the template is empty for this student' }); continue; }
        const log = await Alert.create({ colid: a.colid, channel, recipient: c.recipient, studentid: id, student: s.name, regno: s.regno, academicyear: text(b.filters?.academicyear), programcode: s.programcode, semester: s.semester, coursecodes: s.courses.map(x => x.code), to: c.address, subject: out?.subject || template?.templatename || template?.templatecode, text: out?.text || params.join('\n'), percentage: s.percentage, streak: s.streak, sentby: a.email, sentbyname: a.name });
        let status = 'Sent', error = '';
        try { if (channel === 'email') await deps.mail().send(config, { to: c.address, ...out }); else { const r = await deps.ping('sendDirect')(a.colid, { mobileNumbers: c.address, configid: m.configid, templateid: m.templateid, language: m.language, values: params, user: a.email }), x = r.recipients?.[0]; balance = r.balance; status = x?.status === 'Accepted' ? 'Sent' : x?.status === 'Unknown' ? 'Unconfirmed' : 'Failed'; error = text(x?.error); } }
        catch (e) { status = 'Failed'; error = text(e.message).slice(0, 300) || 'Could not be sent'; if (e.status === 402) stop = error; }
        await Alert.updateOne({ _id: log._id }, { $set: { status, error } }); results.push({ ...line, status, error });
      }
    }
    res.json({ results, balance });
  }));
  router.get('/attendance/messages', run(async (req, res, a) => res.json({ rows: (await Alert.find({ ...scopeLog(a), ...(text(req.query.academicyear) ? { academicyear: text(req.query.academicyear) } : {}) }).sort({ createdAt: -1 }).limit(500).lean()).map(({ colid, ...r }) => ({ ...r, _id: String(r._id) })) })));
}
module.exports = { attach, deps };
