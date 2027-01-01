// HR Leave dashboard new and HR Attendance dashboard new. These records are separate from the older leave and attendance pages.
// Every date is text (YYYY-MM-DD) and every time is text (HH:mm), in Indian time. An employee is the lower case email (empid).
const mongoose = require('mongoose');
const { Schema } = mongoose, colid = { type: Number, required: true }, word = { type: String, default: '' }, off = { type: Boolean, default: false }, zero = { type: Number, default: 0 };
const model = (name, fields, ...indexes) => { const s = new Schema({ colid, ...fields, user: String }, { timestamps: true }); for (const [keys, options] of indexes) s.index(keys, options); return mongoose.models[name] || mongoose.model(name, s); };
const one = { unique: true };

/* ---------- leave ---------- */
const Category = model('hrnewleavecategory', {
  name: { type: String, required: true }, namekey: String, code: String, color: String, paid: { type: Boolean, default: true }, gender: { type: String, enum: ['All', 'Women', 'Men'], default: 'All' }, compoff: off, active: { type: Boolean, default: true }, note: word,
  days: zero, credit: { type: String, enum: ['Yearly', 'Monthly'], default: 'Yearly' }, prorate: { type: Boolean, default: true },
  half: { type: Boolean, default: true }, mindays: zero, maxdays: zero, notice: zero, backdate: zero, service: zero, document: off, docafter: zero,
  weekoffbetween: off, holidaybetween: off, edges: off, carry: off, carrymax: zero, carryupto: word
}, [{ colid: 1, namekey: 1 }, one]);
const Quota = model('hrnewleavequota', { categoryid: { type: String, required: true }, designation: String, key: { type: String, required: true }, days: zero, maxdays: zero }, [{ colid: 1, categoryid: 1, key: 1 }, one]);
const Club = model('hrnewleaveclub', { a: { type: String, required: true }, b: { type: String, required: true }, allow: off, note: word }, [{ colid: 1, a: 1, b: 1 }, one]);
const Chain = model('hrnewleavechain', { scope: { type: String, enum: ['All', 'Department', 'Designation', 'Employee'], required: true }, value: word, key: word, steps: { type: [new Schema({ email: String, name: String, title: String }, { _id: false })], default: [] } }, [{ colid: 1, scope: 1, key: 1 }, one]);
const Credit = model('hrnewleavecredit', { empid: { type: String, required: true }, employee: String, categoryid: { type: String, required: true }, year: { type: String, required: true }, kind: { type: String, enum: ['Opening', 'Adjustment', 'Carry forward'], required: true }, days: { type: Number, required: true }, lapsed: zero, from: String, expires: word, note: word },
  [{ colid: 1, empid: 1, year: 1 }], [{ colid: 1, empid: 1, categoryid: 1, year: 1, kind: 1 }, { unique: true, partialFilterExpression: { kind: { $in: ['Opening', 'Carry forward'] } } }]);
const step = new Schema({ email: String, name: String, title: String, status: { type: String, default: 'Waiting' }, at: Date, comment: String, by: String }, { _id: false });
const file = new Schema({ name: String, mime: String, size: Number, store: String, key: String, bucket: String, region: String, data: Buffer, at: Date }, {});
const Application = model('hrnewleaveapplication', {
  no: String, empid: { type: String, required: true }, employee: String, department: String, designation: String, categoryid: { type: String, required: true }, category: String, paid: Boolean, year: String,
  from: { type: String, required: true }, to: { type: String, required: true }, fromhalf: word, tohalf: word, days: Number, detail: { type: [Schema.Types.Mixed], default: [] }, reason: String, contact: word, substitute: word,
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Cancelled'], default: 'Pending' }, level: zero, steps: { type: [step], default: [] }, files: { type: [file], default: [] }, cancelreason: word, closedat: Date, closedby: word, warnings: { type: [String], default: [] }, byhr: off
}, [{ colid: 1, empid: 1, from: 1 }], [{ colid: 1, status: 1, from: 1 }]);

/* ---------- shared ---------- */
const Setting = model('hrnewstaffsetting', { yearstart: { type: String, default: '01' }, clubdefault: { type: String, enum: ['Allow', 'Block'], default: 'Allow' }, clubgap: { type: Boolean, default: true }, facematch: { type: Number, default: 90 } }, [{ colid: 1 }, one]);
const Holiday = model('hrnewholiday', { name: { type: String, required: true }, type: { type: String, enum: ['Holiday', 'Restricted holiday', 'Vacation', 'Half vacation'], default: 'Holiday' }, from: { type: String, required: true }, to: { type: String, required: true }, departments: { type: [String], default: [] }, note: word }, [{ colid: 1, from: 1 }]);
const Log = model('hrnewstafflog', { part: String, action: String, detail: String, name: String }, [{ colid: 1, part: 1, createdAt: -1 }]);

/* ---------- attendance ---------- */
const Policy = model('hrnewattendancepolicy', {
  name: { type: String, required: true }, namekey: String, mode: { type: String, enum: ['Shift', 'Hours', 'None'], default: 'Shift' }, start: String, end: String, breakmins: zero, fullhours: zero, halfhours: zero,
  lategrace: zero, latefree: zero, lateevery: zero, latedays: zero, latehalf: zero, latefine: zero, earlygrace: zero, earlyfree: zero, earlyevery: zero, earlydays: zero, earlyhalf: zero,
  offs: { type: [new Schema({ day: Number, weeks: [Number] }, { _id: false })], default: [] }, sandwich: off, missing: { type: String, enum: ['Present', 'Half day', 'Absent'], default: 'Half day' },
  vacation: { type: String, enum: ['Day off', 'Working day'], default: 'Day off' }, halfvacation: { type: String, enum: ['Half day is enough', 'Day off', 'Working day'], default: 'Half day is enough' },
  deduct: { type: Boolean, default: true }, absentrate: { type: Number, default: 1 }, compoff: off, comphalf: zero, compfull: zero, compvalid: zero, compauto: off, login: off, face: { type: Boolean, default: true }
}, [{ colid: 1, namekey: 1 }, one]);
const PolicyFor = model('hrnewattendancepolicyfor', { scope: { type: String, enum: ['All', 'Department', 'Designation', 'Employee'], required: true }, value: word, key: word, policyid: { type: String, required: true }, from: { type: String, required: true } }, [{ colid: 1, scope: 1, key: 1, from: 1 }, one]);
const Day = model('hrnewattendanceday', { empid: { type: String, required: true }, date: { type: String, required: true }, in: word, out: word, source: word, mark: word, remark: word, punches: { type: [new Schema({ at: String, source: String }, { _id: false })], default: [] } }, [{ colid: 1, empid: 1, date: 1 }, one], [{ colid: 1, date: 1 }]);
// kind Comp off: work on a day off. kind Correction: the employee asks for other times.
const Request = model('hrnewattendancerequest', { kind: { type: String, enum: ['Comp off', 'Correction'], required: true }, empid: { type: String, required: true }, employee: String, department: String, date: { type: String, required: true }, days: zero, expires: word, in: word, out: word, reason: String, status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' }, by: String, at: Date, comment: word }, [{ colid: 1, kind: 1, empid: 1, date: 1 }, one], [{ colid: 1, status: 1 }]);
const Face = model('hrnewface', { empid: { type: String, required: true }, image: Buffer, mime: String, size: Number, consent: Boolean }, [{ colid: 1, empid: 1 }, one]);
// What was sent to Payroll dashboard 2 for one employee and month.
const Post = model('hrnewattendancepost', { period: { type: String, required: true }, empid: { type: String, required: true }, employee: String, days: zero, fine: zero, why: { type: [Schema.Types.Mixed], default: [] }, before: zero, amount: zero, status: { type: String, enum: ['Posted', 'Undone'], default: 'Posted' }, name: String, at: Date }, [{ colid: 1, period: 1, empid: 1 }, one]);
module.exports = { Category, Quota, Club, Chain, Credit, Application, Setting, Holiday, Log, Policy, PolicyFor, Day, Request, Face, Post };
