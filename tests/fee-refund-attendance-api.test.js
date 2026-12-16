const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture({allowed=true,missingStudent=false,refund=null}={}){
 let middleware;const routes={},reads=[],calls=[];
 const student={_id:'student',name:'Test',regno:'R1',email:'test@example.com'};
 const q=value=>({select(){return this;},limit(){return this;},lean:async()=>value});
 const actor={_id:'staff',colid:30,email:'staff@example.com',role:'Finance'};
 const deps={express:{Router:()=>({use(fn){middleware=fn;},get(path,...handlers){routes[path]=handlers;},post(){}})},jsonwebtoken:{verify:()=>({user:actor.email,colid:30})},'../Models/user':{findOne:scope=>{reads.push(scope);return q(scope._id?(missingStudent?null:student):actor);},find:scope=>{reads.push(scope);return q(missingStudent?[]:[student]);}},'../Models/ledgerstud':{},'../Models/mprograms':{},'../Models/feebook':{},'../Models/insdetails':{},'../Models/academicmasterinstitutionds':{},'../Models/standaloneFeeRefundds':{Request:{findOne:scope=>{reads.push(scope);return q(refund);}}},'../services/feeRefund':{objectId:id=>id},'../services/feeRefundReceipts':{},'../utils/feeRefundRules':require('../utils/feeRefundRules'),'../Models/userPageExclusion':{exists:async()=>false},'../Models/menuaccessds':{exists:async()=>allowed},'../services/additionalAccess':{hasPage:async()=>false},'../services/feeRefundAttendance':{load:async(colid,u)=>{calls.push({colid,u});return{student:u,courses:[],records:[]};}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/standaloneFeeRefund'),'utf8'),{require:name=>deps[name],module:{exports:{}},process:{env:{}},console});
 const get=async(section,query)=>{const req={params:{section},query,body:{},get:()=> 'Bearer test'},res={code:200,status(n){this.code=n;return this;},json(data){this.data=data;return this;}};let next=false;await middleware(req,res,()=>{next=true;});if(next)for(const handler of routes['/:section/student-attendance']){let pass=false;await handler(req,res,()=>{pass=true;});if(!pass)break;}return res;};
 return{get,reads,calls};
}
test('attendance lookup inherits specific refund page permission and rejects configuration-only sections',async()=>{
 const denied=fixture({allowed:false});assert.equal((await denied.get('approvals',{studentid:'student'})).code,403);assert.equal(denied.calls.length,0);
 const f=fixture();assert.equal((await f.get('books',{studentid:'student'})).code,400);assert.equal(f.calls.length,0);
});
test('student attendance identity and tenant are resolved on the server, ignoring supplied colid',async()=>{
 const f=fixture();assert.equal((await f.get('requests',{studentid:'student',colid:99})).code,200);assert.equal(f.calls[0].colid,30);assert.equal(f.reads.at(-1).colid,30);assert.equal(f.reads.at(-1).role.test('Student'),true);
});
test('review attendance resolves only a tenant-owned refund, then its student, not caller regno',async()=>{
 const absent=fixture();assert.equal((await absent.get('approvals',{requestid:'foreign'})).code,400);assert.equal(absent.calls.length,0);
 const f=fixture({refund:{snapshot:{email:'test@example.com',regno:'R1'}}});assert.equal((await f.get('approvals',{requestid:'refund',regno:'Other'})).code,200);assert.equal(f.reads.find(q=>q._id==='refund').colid,30);assert.equal(f.reads.at(-1).email,'test@example.com');assert.equal(f.calls[0].u.regno,'R1');
});
