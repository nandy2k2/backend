const test = require('node:test'), assert = require('node:assert/strict');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const Ledger = require('../Models/ledgerstud');
const { Lead } = require('../Models/crm2ds');
const { ApprovalRequest } = require('../Models/crm2docapprovalds');
const fees = require('../services/crm2LeadFees');
const office = require('../services/crm2AdmissionOffice');

const chain = v => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => v, then: (f, r) => Promise.resolve(v).then(f, r) });
const saved = []; const stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });

const lead = (extra = {}) => ({
  _id: '65a000000000000000000001', colid: 30, name: 'Asha Rao', email: 'asha@x.com', phone: '9876543210', gender: 'Female', nationality: 'Indian', fathername: 'Ramesh', mothername: 'Sita',
  category: 'OBC', address: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001', photo: 'https://s3/p.jpg', '12thmarks': 88, '10thmarks': 91, crmcategory: 'Hot',
  programsinterested: [{ academicyear: '2026-27', program: 'MBA', programcode: 'MBA', priority: 1 }], documents: [{ documentname: 'Marksheet', url: 'https://s3/a.pdf' }],
  education: [{ level: 'Graduation', institution: 'Fergusson', marks: 72, subjects: [{ subject: 'Economics', obtained: 80, total: 100 }] }],
  profileverified: true, admitted: 'No', ...extra
});
const structure = items => async () => ({ academicyear: '2026-27', program: 'MBA', programcode: 'MBA', items, paid: 50000, payable: items.filter(i => i.status === 'Due').length ? 10000 : 0, upcoming: 0, total: 60000 });

test('readiness: fees paid with nothing due, documents approved, profile complete and verified', async () => {
  stub(ApprovalRequest, 'find', () => chain([{ url: 'https://s3/a.pdf', status: 'Approved', steps: [], currentstep: 0 }]));
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid', amount: 50000 }, { feeid: 'f2', status: 'Upcoming', amount: 10000 }]));
  let a = await office.assess(lead());
  assert.equal(a.bucket, 'ready'); assert.equal(a.fee.program.programcode, 'MBA');
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid' }, { feeid: 'f2', status: 'Due' }]));
  a = await office.assess(lead());
  assert.equal(a.bucket, 'fees'); assert.equal(a.fee.state, 'Partly paid');
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid' }]));
  stub(ApprovalRequest, 'find', () => chain([{ url: 'https://s3/a.pdf', status: 'Pending', steps: [{ name: 'Check' }], currentstep: 0 }]));
  assert.equal((await office.assess(lead())).bucket, 'documents');
  stub(ApprovalRequest, 'find', () => chain([])); // no workflow covers it: no approval needed
  assert.equal((await office.assess(lead({ profileverified: false }))).bucket, 'profile');
  const p = office.profileCheck(lead({ photo: '', '10thmarks': undefined, education: [{ level: 'SSC', marks: 80 }] }));
  assert.deepEqual(p.missing, ['Photo']); // class 10 found in the education records
  assert.equal(office.bucketOf({ admitted: 'Yes', regno: 'MBA20260001' }, {}, {}, {}), 'admitted');
});

test('automatic registration numbers continue after the highest used for the prefix', async () => {
  stub(User, 'find', q => { assert.equal(String(q.regno), String(/^MBA2026(\d+)$/i)); return chain([{ regno: 'MBA20260007' }, { regno: 'mba20260012' }]); });
  stub(Lead, 'find', () => chain([{ regno: 'MBA20260009' }]));
  assert.equal(office.defaultPrefix('MBA', '2026-27'), 'MBA2026');
  assert.equal(await office.nextRegno(30, 'MBA2026'), 'MBA20260013');
  await assert.rejects(office.nextRegno(30, 'bad prefix!'), /prefix/);
});

function admitStubs({ emailTaken = false, regnoTaken = false } = {}) {
  const calls = { created: null, extra: null, ledger: null, lead: null, deleted: false, unlock: false };
  stub(Lead, 'findOneAndUpdate', (q, u) => { assert.equal(q.admitted.$ne, 'Yes'); assert.deepEqual(u, { $set: { admitlock: true } }); return chain(lead()); });
  stub(Lead, 'findOne', () => chain(regnoTaken ? { _id: 'other' } : null));
  stub(Lead, 'find', () => chain([]));
  stub(Lead, 'updateOne', async (q, u) => { if (u.$set.admitlock === false && !u.$set.regno) calls.unlock = true; else calls.lead = u.$set; return {}; });
  stub(User, 'findOne', q => chain(q.email ? (emailTaken ? { _id: 'u0' } : null) : null));
  stub(User, 'find', () => chain([{ regno: 'MBA20260004' }]));
  stub(User, 'create', async doc => { calls.created = doc; return { _id: 'u1' }; });
  stub(User, 'deleteOne', async () => { calls.deleted = true; return {}; });
  stub(User.collection, 'updateOne', async (q, u) => { calls.extra = u.$set; return {}; });
  stub(Program, 'findOne', () => chain({ department: 'Management' }));
  stub(Ledger, 'updateMany', async (q, u) => { calls.ledger = { q, u }; return { modifiedCount: 3 }; });
  stub(ApprovalRequest, 'find', () => chain([{ url: 'https://s3/a.pdf', status: 'Approved', steps: [] }]));
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid', amount: 50000 }]));
  return calls;
}

test('admit creates the student with every lead field, a new regno, updates ledger and lead', async () => {
  const calls = admitStubs();
  const r = await office.admit(30, lead()._id, { regnomode: 'auto' }, { email: 'officer@x.com', name: 'Officer' });
  assert.equal(r.regno, 'MBA20260005'); assert.equal(r.password.length, 12); assert.equal(r.department, 'Management');
  const u = calls.created;
  assert.equal(u.role, 'Student'); assert.equal(u.email, 'asha@x.com'); assert.equal(u.programcode, 'MBA'); assert.equal(u.admissionyear, '2026-27'); assert.equal(u.semester, '1'); assert.equal(u.section, 'A');
  assert.equal(u.fathername, 'Ramesh'); assert.equal(u.category, 'OBC'); assert.equal(u.colid, 30); assert.equal(u.password, r.password);
  assert.equal(u.admitted, undefined); assert.equal(u.emailkey, undefined);
  // Fields the User model lacks are created on the record: lead-only fields and the education records.
  assert.equal(calls.extra['12thmarks'], 88); assert.equal(calls.extra.crmcategory, 'Hot');
  assert.equal(calls.extra.graduationinstitution, 'Fergusson'); assert.equal(calls.extra.graduationsubjects, 'Economics 80/100'); assert.equal(calls.extra.education.length, 1);
  assert.equal(calls.extra.alternateemail, undefined);
  assert.ok(r.createdfields.includes('graduationmarks'));
  assert.deepEqual(calls.ledger.u.$set, { regno: 'MBA20260005', student: 'Asha Rao' });
  assert.equal(calls.ledger.q.$or[0].crmleadid, lead()._id);
  assert.equal(calls.lead.regno, 'MBA20260005'); assert.equal(calls.lead.admitted, 'Yes'); assert.equal(calls.lead.studentuserid, 'u1'); assert.equal(calls.lead.admitlock, false);
});

test('email already used asks for another; the new email goes to user and ledger, old one to alternate email', async () => {
  let calls = admitStubs({ emailTaken: true });
  await assert.rejects(office.admit(30, lead()._id, {}, { email: 'o@x.com' }), e => e.code === 'EMAIL_EXISTS' && e.status === 409);
  assert.equal(calls.created, null); assert.equal(calls.unlock, true);
  saved.splice(0).reverse().forEach(([o, k, f]) => { o[k] = f; });
  calls = admitStubs();
  const r = await office.admit(30, lead()._id, { email: 'Asha.New@x.com', regnomode: 'manual', regno: 'MBA-26-001' }, { email: 'o@x.com' });
  assert.equal(r.email, 'asha.new@x.com'); assert.equal(r.regno, 'MBA-26-001'); assert.equal(r.alternateemail, 'asha@x.com');
  assert.equal(calls.created.email, 'asha.new@x.com'); assert.equal(calls.extra.alternateemail, 'asha@x.com');
  assert.deepEqual(calls.ledger.u.$set, { regno: 'MBA-26-001', student: 'Asha Rao', user: 'asha.new@x.com', email: 'asha.new@x.com' });
});

test('a taken manual regno or an unready lead is refused and nothing is left behind', async () => {
  const calls = admitStubs({ regnoTaken: true });
  await assert.rejects(office.admit(30, lead()._id, { regnomode: 'manual', regno: 'MBA20260004' }, { email: 'o@x.com' }), /already in use/);
  assert.equal(calls.created, null); assert.equal(calls.unlock, true);
  stub(Lead, 'findOne', () => chain(null));
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid' }, { feeid: 'f2', status: 'Due' }]));
  await assert.rejects(office.admit(30, lead()._id, {}, { email: 'o@x.com' }), /not fully paid/);
  stub(fees, 'feeStructure', structure([{ feeid: 'f1', status: 'Paid' }]));
  stub(User, 'create', async () => { throw new Error('validation failed'); });
  await assert.rejects(office.admit(30, lead()._id, {}, { email: 'o@x.com' }), /validation failed/);
  assert.equal(calls.lead, null); // lead never marked admitted
});
