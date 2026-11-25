const assert = require('node:assert/strict');
const { normalizeLeadUpload } = require('./crm2LeadUpload');
const lead = { name: 'Example', email: 'example@example.com', phone: '9000000000', password: 'example-password' };
assert.deepEqual(normalizeLeadUpload(lead), lead);
assert.deepEqual(normalizeLeadUpload({ ...lead, education: '', programsinterested: ' ', documents: null, category: '' }), lead);
assert.equal(normalizeLeadUpload({ ...lead, amount: 0, active: 'No' }).amount, 0);
assert.equal(normalizeLeadUpload({ Name: lead.name, Email: lead.email, Phone: lead.phone, Password: lead.password }).email, lead.email);
for (const field of Object.keys(lead)) {
  assert.throws(() => normalizeLeadUpload({ ...lead, [field]: '' }), new RegExp(field));
}
console.log('CRM 2 lead upload normalization tests passed');
