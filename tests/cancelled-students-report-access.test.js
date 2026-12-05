const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture({role='All',allow=false,additional=false,badToken=false}={}){
 const routes={},queries=[];let guard;
 const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
 const User={findOne(query){queries.push(query);return chain({colid:42,email:'staff@test',role});},find(query){queries.push(query);return chain([{colid:42,regno:'R1',status1:'Admission Cancelled',name:'Student'}]);}};
 const router={use(fn){guard=fn;},get(path,fn){routes[path]=fn;},post(path,fn){routes[path]=fn;}};
 const deps={express:{Router:()=>router},jsonwebtoken:{verify(){if(badToken)throw Error('Bad token');return {colid:42,user:'staff@test'};}},'../Models/user':User,'../Models/admissionrefundds':{find(query){queries.push(query);return chain([]);}},'../Models/insdetails':{findOne(query){queries.push(query);return chain({institutionname:'College'});}},'../Models/menuaccessds':{exists:async()=>allow},'../services/additionalAccess':{hasPage:async()=>additional},'../utils/cancelledStudentsReport':require('../utils/cancelledStudentsReport')};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/cancelledstudentsreportctlrds'),'utf8'),{module:{exports:{}},require:name=>deps[name],process:{env:{JWT_SECRET:'test'}},Date});
 async function call(){const req={get:()=> 'Bearer token',body:{colid:999,filters:[]}},res={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;}};let next=false;await guard(req,res,()=>{next=true;});if(next)await routes['/'](req,res);return res;}
 return {call,queries};
}
test('report derives institution from verified identity, ignoring submitted colid',async()=>{const f=fixture(),res=await f.call();assert.equal(res.statusCode,200);assert.equal(res.body.rows.length,1);assert.ok(f.queries.every(query=>query.colid===42));});
test('staff needs role-page or additional access; invalid sessions are rejected',async()=>{
 assert.equal((await fixture({role:'Faculty'}).call()).statusCode,403);
 assert.equal((await fixture({role:'Faculty',allow:true}).call()).statusCode,200);
 assert.equal((await fixture({role:'Faculty',additional:true}).call()).statusCode,200);
 assert.equal((await fixture({badToken:true}).call()).statusCode,401);
});
