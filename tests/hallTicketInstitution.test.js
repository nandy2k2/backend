const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(rows){const queries=[],module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/hallTicketInstitution'),'utf8'),{module,require:()=>({find:query=>{queries.push(query);return {select(){return this;},lean:async()=>rows};}})});return {...module.exports,queries};}
test('resolves a student institution code or shortname to its full institution master name in the same colid',async()=>{
 const f=fixture([{institution:'People University',institutioncode:'PU',shortname:'P.U.'}]);assert.equal((await f.resolve(42,{student:{institution:'PU'}})).institution,'People University');assert.equal(f.queries[0].colid,42);assert.equal((await f.resolve(42,{student:{institution:'P.U.'}})).institution,'People University');
});
test('supports ID and full-name references but does not guess among ambiguous aliases',async()=>{
 const id='a'.repeat(24),f=fixture([{_id:id,institution:'College',shortname:'PU'}]);assert.equal((await f.resolve(42,{student:{institution:id}})).institution,'College');assert.equal((await f.resolve(42,{student:{institution:'College'}})).institution,'College');
 assert.equal(await fixture([{institution:'One',shortname:'PU'},{institution:'Two',shortname:'PU'}]).resolve(42,{student:{institution:'PU'}}),null);assert.equal(await fixture([]).resolve(42,{student:{institution:'PU'}}),null);
});
