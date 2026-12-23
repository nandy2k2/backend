// AI agents on CRM 2 Admin Dashboard 2. Separate from the older Voice AI agents page and the Admission AI agent page.
const mongoose = require('mongoose');
const { Schema } = mongoose, model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
const PROVIDERS = ['Claude', 'OpenAI', 'Gemini'];
const who = { createdby: String, updatedby: String };
// API keys are stored encrypted (services/crm2PasswordVault) and never sent back to the browser: only the last 4 characters.
const key = new Schema({ colid: { type: Number, required: true }, name: { type: String, required: true }, namekey: { type: String, required: true }, provider: { type: String, enum: PROVIDERS, required: true }, secret: { type: String, required: true, select: false }, last4: String, ...who }, { timestamps: true });
key.index({ colid: 1, namekey: 1 }, { unique: true });

const voice = new Schema({
  colid: { type: Number, required: true }, publicid: { type: String, required: true, unique: true }, name: { type: String, required: true }, namekey: { type: String, required: true },
  description: String, greeting: String, instructions: String, suggestions: { type: [String], default: [] }, language: { type: String, default: 'en-IN' }, color: { type: String, default: '#4f46e5' }, voice: { type: Boolean, default: true },
  provider: { type: String, enum: PROVIDERS, required: true }, keyid: { type: String, required: true }, model: { type: String, required: true }, dailylimit: { type: Number, default: 500 },
  active: { type: Boolean, default: false }, lasterror: String, lasterrorat: Date, ...who
}, { timestamps: true });
voice.index({ colid: 1, namekey: 1 }, { unique: true });
const document = new Schema({ colid: { type: Number, required: true }, agentid: { type: String, required: true }, title: { type: String, required: true }, filename: String, kind: String, characters: Number, text: { type: String, required: true }, createdby: String }, { timestamps: true });
document.index({ colid: 1, agentid: 1 });
const chat = new Schema({ colid: { type: Number, required: true }, agentid: { type: String, required: true }, session: { type: String, required: true }, question: String, answer: String, spoken: Boolean, provider: String, model: String, error: String }, { timestamps: true });
chat.index({ agentid: 1, session: 1, createdAt: -1 }); chat.index({ colid: 1, agentid: 1, createdAt: -1 });
const limit = new Schema({ _id: String, count: Number, expires: Date }); limit.index({ expires: 1 }, { expireAfterSeconds: 0 });

const KINDS = ['profile', 'application', 'documents', 'applicationfee', 'payment'];
const followup = new Schema({
  colid: { type: Number, required: true }, kind: { type: String, enum: KINDS, required: true }, name: { type: String, required: true }, namekey: { type: String, required: true },
  academicyear: { type: String, default: '' }, forms: { type: [String], default: [] }, checks: { type: [String], default: [] }, sentback: { type: Boolean, default: true },
  personalise: { type: Boolean, default: true }, instructions: String, provider: { type: String, enum: ['', ...PROVIDERS], default: '' }, keyid: String, model: String,
  steps: { type: [new Schema({ afterdays: Number, subject: String, body: String }, { _id: false })], default: [] }, showcredentials: { type: Boolean, default: false },
  mailtype: { type: String, enum: ['', 'legacy', 'smtp'], default: '' }, configid: String, hour: { type: Number, default: 10 }, dailylimit: { type: Number, default: 100 }, appurl: String,
  enabled: { type: Boolean, default: false }, enabledby: String, enabledat: Date, lastday: String, lastrunat: Date, lastresult: Schema.Types.Mixed, lasterror: String, runningat: Date, ...who
}, { timestamps: true });
followup.index({ colid: 1, namekey: 1 }, { unique: true }); followup.index({ enabled: 1, hour: 1 });
// One row per agent, record and message. The unique index is what stops the same message going out twice.
const log = new Schema({
  colid: { type: Number, required: true }, agentid: { type: String, required: true }, record: { type: String, required: true }, step: { type: Number, required: true },
  leadid: String, applicationid: String, name: String, to: String, from: String, items: [String], subject: String, message: String, byai: Boolean, note: String,
  status: { type: String, enum: ['Sending', 'Sent', 'Failed'], default: 'Sending' }, error: String, attempts: { type: Number, default: 1 }, sentat: Date, day: String
}, { timestamps: true });
log.index({ agentid: 1, record: 1, step: 1 }, { unique: true }); log.index({ colid: 1, agentid: 1, createdAt: -1 });
const stop = new Schema({ colid: { type: Number, required: true }, email: { type: String, required: true }, reason: String, createdby: String }, { timestamps: true }); stop.index({ colid: 1, email: 1 }, { unique: true });
module.exports = {
  PROVIDERS, KINDS, AiKey: model('crm2aikeyds', key), VoiceAgent: model('crm2aivoiceagentds', voice), VoiceDocument: model('crm2aivoicedocumentds', document), VoiceChat: model('crm2aivoicechatds', chat), ChatLimit: model('crm2aichatlimitds', limit),
  FollowupAgent: model('crm2aifollowupds', followup), FollowupLog: model('crm2aifollowuplogds', log), FollowupStop: model('crm2aifollowupstopds', stop)
};
