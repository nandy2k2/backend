const test=require('node:test'),assert=require('node:assert/strict');
const ledger=require('./blockchainledgerctlrds'),Ledger=require('../Models/blockchainledgerds');
const ctl=require('./mcamarksheetctlrds'),Marksheet=require('../Models/mcamarksheetds'),User=require('../Models/user'),Mooc=require('../Models/moocvalueaddedstudentds'),Ins=require('../Models/insdetails'),Cls=require('../Models/exammodel2classconfigurationds');
const res=()=>({code:200,status(c){this.code=c;return this;},json(d){this.data=d;return this;}});
const chain=v=>({sort(){return this;},select(){return this;},lean:async()=>v,then:(f,r)=>Promise.resolve(v).then(f,r)});
const saved={};const stub=(M,k,f)=>{saved[`${M.modelName}.${k}`]=[M,k,M[k]];M[k]=f;};
test.afterEach(()=>{for(const [M,k,f] of Object.values(saved))M[k]=f;});

async function makeBlock(payload){
  let created;stub(Ledger,'findOne',()=>chain(null));stub(Ledger,'create',async b=>{created=b;return b;});
  await ledger.appendBlock({colid:30,modelname:'mcamarksheet',collectionname:'mcamarksheetds',recordid:'S1-2024-25-EX1-2',action:'MCA_MARKSHEET',payload,metadata:{regno:'S1'},user:'u'});
  return JSON.parse(JSON.stringify({...created,_id:'65a1b2c3d4e5f60718293a4b'}));
}
const payload={rows:[{_id:'r1',coursecode:'MCA201',course:'Java',credit:4,overallgrade:'A',regno:'S1',secretnote:'x'}],student:{name:'Asha',regno:'S1',email:'a@x'},mooc:[],institution:{institutionname:'Inst',logolink:'https://l',smtppassword:'p'},summary:{spi:8,result:'Pass'},presentation:{settings:{tagline:'T'},scheme:{grades:[],classes:[]}}};

test('public verify returns a valid, stripped copy and flags tampering and newer versions',async()=>{
  const block=await makeBlock(payload);
  assert.equal(ledger.blockIntegrity(block).valid,true);
  let newer=null;stub(Ledger,'findOne',q=>chain(q.hash?block:newer));
  let r=res();await ctl.publicVerify({query:{hash:block.hash,colid:'30',regno:'s1'}},r);
  assert.equal(r.data.valid,true,JSON.stringify(r.data));assert.equal(r.data.superseded,false);assert.equal(r.data.statementno,block._id);
  assert.deepEqual(r.data.data.institution,{institutionname:'Inst',logolink:'https://l'});
  assert.equal(r.data.data.rows[0].secretnote,undefined);assert.equal(r.data.data.student.email,undefined);
  assert.equal(r.data.presentation.settings.tagline,'T');
  newer={timestamp:'2026-12-10'};r=res();await ctl.publicVerify({query:{hash:block.hash}},r);assert.equal(r.data.superseded,true,JSON.stringify(r.data).slice(0,200));
  block.payload.rows[0].overallgrade='O';newer=null;r=res();await ctl.publicVerify({query:{hash:block.hash}},r);assert.equal(r.data.valid,false);
  r=res();await ctl.publicVerify({query:{hash:block.hash,colid:'31'}},r);assert.equal(r.code,404);
  r=res();await ctl.publicVerify({query:{hash:block.hash,regno:'S2'}},r);assert.equal(r.code,404);
  r=res();await ctl.publicVerify({query:{hash:'nothex'}},r);assert.equal(r.code,400);
});

test('blockchain store snapshots a cleaned design and reuses the block when nothing changed',async()=>{
  const rows=[{_id:'r1',regno:'S1',academicyear:'2024-25',examcode:'EX1',semester:'2',credit:4,overallgrade:'A'}];
  stub(Marksheet,'find',()=>chain(rows));stub(User,'findOne',()=>chain(null));stub(Mooc,'find',()=>chain([]));stub(Ins,'findOne',()=>chain({}));stub(Cls,'findOne',()=>chain(null));
  let updates=0;stub(Marksheet,'updateMany',async()=>{updates++;});
  let stored=null,creates=0;
  stub(Ledger,'findOne',q=>chain(q.datahash?(stored&&stored.datahash===q.datahash?{...stored,toObject(){return {...stored};}}:null):null));
  stub(Ledger,'create',async b=>{creates++;stored={...b,_id:'65a1b2c3d4e5f60718293a4c'};return {...stored,toObject(){return {...stored};}};});
  const body={colid:30,regno:'S1',semester:'2',exact:'1',origin:'https://app.example.edu',presentation:{settings:{tagline:'T',signatureurl:'javascript:alert(1)',watermarkurl:'https://cdn/x.png',watermarkopacity:5,notes:['a','b'],evil:'x'},scheme:{grades:[{frommarks:'90',tomarks:'100',gradepoint:'10',grade:'O'}],classes:[]}}};
  let r=res();await ctl.storeMarksheetBlockchain({body},r);
  assert.equal(r.code,200,JSON.stringify(r.data));assert.equal(r.data.data.reused,false);assert.equal(r.data.data.payload,undefined);
  const s=stored.payload.presentation.settings;
  assert.equal(s.tagline,'T');assert.equal(s.signatureurl,'');assert.equal(s.watermarkurl,'https://cdn/x.png');assert.equal(s.watermarkopacity,0.4);assert.equal(s.evil,undefined);
  assert.deepEqual(stored.payload.presentation.scheme.grades,[{frommarks:90,tomarks:100,gradepoint:10,grade:'O'}]);
  assert.equal(typeof stored.payload.rows[0]._id,'string');
  assert.match(r.data.data.verificationurl,/^https:\/\/app\.example\.edu\/verify-mca-marksheet\?colid=30&regno=S1&hash=[a-f0-9]{64}$/);
  r=res();await ctl.storeMarksheetBlockchain({body},r);
  assert.equal(r.data.data.reused,true);assert.equal(creates,1);assert.equal(updates,2);
});
