// New record modules of the student profile (Academic coordinator dashboard 2): one collection for each section, and the
// documents uploaded from the profile. The fields come from services/studentProfileForms.js.
const mongoose = require('mongoose'), { KINDS, NEW } = require('../services/studentProfileForms');
const S = { type: String, trim: true, default: '' }, R = { type: String, trim: true, required: true }, who = { colid: { type: Number, required: true }, studentid: R, student: S, regno: S };
const make = (name, fields, indexes) => { const s = new mongoose.Schema({ ...who, ...fields, user: String, username: String }, { timestamps: true }); for (const [i, o] of indexes) s.index(i, o); return mongoose.models[name] || mongoose.model(name, s); };
const Records = Object.fromEntries(NEW.map(k => [k, make(`studentprofile${k}ds`, { ...Object.fromEntries(KINDS[k].fields.map(f => [f.key, f.type === 'number' ? { type: Number, default: null } : S])), uniquekey: R }, [[{ colid: 1, uniquekey: 1 }, { unique: true }], [{ colid: 1, studentid: 1 }]])]));
const File = make('studentprofilefileds', { section: R, recordid: S, recordname: S, title: R, filename: R, mime: String, size: Number, store: String, key: String, bucket: String, region: String }, [[{ colid: 1, studentid: 1, section: 1 }], [{ colid: 1, recordid: 1 }]]);
module.exports = { Records, File };
