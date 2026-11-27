const assert = require('node:assert/strict');
const { ensureUploadMasters } = require('./crm2UploadMasters');
(async () => {
  const writes = [];
  const model = {
    findOne: () => ({ lean: async () => null }),
    findOneAndUpdate: (filter, update) => ({ lean: async () => { writes.push({ filter, update }); return update.$setOnInsert; } })
  };
  const Address = { exists: async () => false, updateOne: async (filter, update) => writes.push({ filter, update }) };
  const deps = { masterModels: { source: model, leadgroup: model }, Address };
  await ensureUploadMasters({ source: 'Website', leadgroup: 'Applicants', country: 'India', state: 'Karnataka', city: 'Bengaluru' }, 123, deps);
  assert.equal(writes.length, 3);
  assert.ok(writes.every(row => row.filter.colid === 123));
  assert.equal(writes[2].filter.citykey, 'bengaluru');
  await ensureUploadMasters({}, 123, deps);
  assert.equal(writes.length, 3);
  await assert.rejects(ensureUploadMasters({ city: 'Bengaluru' }, 123, deps), /Country/);
  await ensureUploadMasters({ country: 'India' }, 123, deps);
  assert.equal(writes[3].update.$setOnInsert.city, '');
  console.log('CRM 2 upload master tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
