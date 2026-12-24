// Recruitment dashboard (/recruitment-dashboard). Its own records: nothing here is shared with the older recruitment module.
const mongoose = require('mongoose');
const { Schema } = mongoose, { Mixed } = Schema.Types, model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
const PROVIDERS = ['Claude', 'Gemini', 'OpenAI', 'Ollama'];
const colid = { type: Number, required: true, index: true }, who = { createdby: String, updatedby: String }, T = { timestamps: true };

const field = new Schema({ key: String, label: String, type: String, required: Boolean, options: [String], help: String, mapto: String }, { _id: false });
const doc = new Schema({ name: String, required: Boolean, types: [String], maxmb: Number, help: String }, { _id: false });
const rule = new Schema({ field: String, op: String, value: String, action: String, message: String }, { _id: false });
const form = new Schema({ colid, name: String, namekey: String, status: { type: String, default: 'Active' }, instructions: String, sections: [new Schema({ title: String, fields: [field] }, { _id: false })], documents: [doc], criteria: [rule], ...who }, T);
form.index({ colid: 1, namekey: 1 }, { unique: true });

const stage = new Schema({ id: String, name: String, kind: String, weight: Number, note: String }, { _id: false });
const agent = new Schema({ enabled: Boolean, provider: String, keyid: String, model: String, conditions: String, minscore: Number, autoshortlist: Boolean, readdocuments: Boolean, schedule: String, hour: Number, weekday: Number, lastday: String, lastrunat: Date, runningat: Date, lasterror: String, lastresult: Mixed }, { _id: false });
const job = new Schema({
  colid, publicid: { type: String, unique: true, required: true }, title: String, code: String, codekey: String, department: String, designation: String, employment: String, vacancies: Number, location: String, qualification: String, experience: String, salary: String,
  description: String, opendate: String, closedate: String, status: { type: String, default: 'Draft' }, formid: String, ugc: Mixed, stages: [stage], agent: { type: agent, default: undefined }, ...who
}, T);
job.index({ colid: 1, codekey: 1 }, { unique: true });

const file = new Schema({ name: String, fileid: String, filename: String, mime: String, size: Number }, { _id: false });
const candidate = new Schema({
  colid, jobid: { type: String, required: true }, appno: String, name: String, email: String, phone: String, answers: { type: Mixed, default: {} }, files: [file], source: String,
  status: { type: String, default: 'Applied' }, stageid: { type: String, default: '' }, shortlistedby: String, flags: [String], ai: Mixed, ugc: Mixed, rating: Number, note: String,
  offerid: String, userid: String, employeecode: String, joiningdate: String, history: [new Schema({ at: Date, by: String, action: String, note: String }, { _id: false })]
}, { ...T, minimize: false });
candidate.index({ colid: 1, jobid: 1, email: 1 }, { unique: true });
candidate.index({ colid: 1, jobid: 1, phone: 1 }, { unique: true });

const stored = new Schema({ colid, candidateid: String, token: { type: String, index: true }, isphoto: Boolean, filename: String, mime: String, size: Number, store: String, key: String, bucket: String, region: String, data: Buffer }, T);

const member = new Schema({ id: String, name: String, email: String, role: String, external: Boolean, token: String }, { _id: false });
const parameter = new Schema({ name: String, max: Number }, { _id: false });
const panel = new Schema({ colid, name: String, namekey: String, members: [member], parameters: [parameter], ...who }, T);
panel.index({ colid: 1, namekey: 1 }, { unique: true });
const score = new Schema({ memberid: String, marks: [Number], total: Number, remark: String, recommend: String, at: Date }, { _id: false });
const interview = new Schema({ colid, jobid: String, candidateid: String, stageid: String, panelid: String, panelname: String, members: [member], parameters: [parameter], date: String, start: String, end: String, mode: String, venue: String, note: String, status: { type: String, default: 'Scheduled' }, reason: String, scores: [score], ...who }, T);
interview.index({ colid: 1, date: 1 }); interview.index({ 'members.token': 1 }); interview.index({ colid: 1, candidateid: 1 });

const template = new Schema({ colid, name: String, namekey: String, kind: String, subject: String, body: String, active: { type: Boolean, default: true }, ...who }, T);
template.index({ colid: 1, namekey: 1 }, { unique: true });
const offer = new Schema({ colid, jobid: String, candidateid: String, letterno: String, token: { type: String, index: true }, templatename: String, subject: String, body: String, values: Mixed, salary: Mixed, status: { type: String, default: 'Sent' }, replyby: String, joiningdate: String, respondedat: Date, signature: String, reason: String, ...who }, T);
offer.index({ colid: 1, candidateid: 1 });

const mail = new Schema({ colid, candidateid: String, jobid: String, kind: String, to: String, name: String, subject: String, body: String, from: String, status: { type: String, default: 'Queued' }, error: String, createdby: String }, T);
const setting = new Schema({ colid: { type: Number, required: true, unique: true }, mailtype: String, configid: String, appurl: String, acknowledge: { type: Boolean, default: true }, codeprefix: { type: String, default: 'EMP' }, codedigits: { type: Number, default: 4 }, signatory: String, signatorytitle: String, updatedby: String }, T);
const aikey = new Schema({ colid, name: String, namekey: String, provider: { type: String, enum: PROVIDERS }, secret: { type: String, select: false }, last4: String, baseurl: String, ...who }, T);
aikey.index({ colid: 1, namekey: 1 }, { unique: true });
const counter = new Schema({ _id: String, n: { type: Number, default: 0 }, expires: Date });
counter.index({ expires: 1 }, { expireAfterSeconds: 0 });

module.exports = { PROVIDERS, Form: model('recdashform', form), Job: model('recdashjob', job), Candidate: model('recdashcandidate', candidate), File: model('recdashfile', stored), Panel: model('recdashpanel', panel), Interview: model('recdashinterview', interview), Template: model('recdashtemplate', template), Offer: model('recdashoffer', offer), Mail: model('recdashmail', mail), Setting: model('recdashsetting', setting), AiKey: model('recdashaikey', aikey), Counter: model('recdashcounter', counter) };
