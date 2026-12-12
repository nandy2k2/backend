const mongoose=require('mongoose'),{Increment,SalaryLock}=require('../Models/hrappraisalds'),Salary=require('../Models/hrsalstructure'),logic=require('./hrAppraisalLogic');
async function lock(colid,userid,session){await SalaryLock.updateOne({colid,userid},{$inc:{revision:1}},{upsert:true,session});}
async function activate(row,session){
 if(row.status!=='Scheduled'||row.effectivedate>logic.today())return;
 const current=await Salary.find({colid:row.colid,empid:row.email,level:/^Active$/i}).session(session).lean();
 if(!logic.baselineMatches(current,row.components)){row.status='Blocked';row.reason='Active salary components changed after this increment was scheduled. Cancel and create a fresh increment after reviewing salary.';await row.save({session});return;}
 const scheduled=await Salary.find({colid:row.colid,empid:row.email,appraisalIncrementId:String(row._id),level:'Scheduled'}).session(session).lean();
 if(!logic.baselineMatches(scheduled,row.components.map(c=>({sourceid:c.newid,component:c.component,type:c.type,structure:c.structure,structureid:c.structureid,before:c.after})))){
  row.status='Blocked';row.reason='Scheduled salary components were changed or removed. Cancel and create a fresh increment after reviewing salary.';await row.save({session});return;
 }
 const archived=await Salary.updateMany({colid:row.colid,_id:{$in:row.components.map(c=>c.sourceid)},level:/^Active$/i},{$set:{level:'Archived',appraisalReplacedBy:String(row._id)}},{session});
 const activated=await Salary.updateMany({colid:row.colid,_id:{$in:row.components.map(c=>c.newid)},appraisalIncrementId:String(row._id),level:'Scheduled'},{$set:{level:'Active',applieddate:new Date(row.effectivedate+'T00:00:00+05:30')}},{session});
 if(archived.matchedCount!==row.components.length||activated.matchedCount!==row.components.length)throw Error('Salary structure changed; increment was not applied');
 row.status='Applied';row.appliedat=new Date();row.reason='';await row.save({session});
}
let running=false,timer;
async function activateDue(colid){
 if(mongoose.connection.readyState!==1)return;
 while(running)await new Promise(resolve=>setTimeout(resolve,50));running=true;
 try{const rows=await Increment.find({...(colid?{colid}:{}),status:'Scheduled',effectivedate:{$lte:logic.today()}}).select('_id colid userid').lean(),failures=[];
 for(const item of rows){const session=await mongoose.startSession();try{await session.withTransaction(async()=>{await lock(item.colid,item.userid,session);const row=await Increment.findOne({_id:item._id,colid:item.colid,status:'Scheduled'}).session(session);if(row)await activate(row,session);});}catch(e){failures.push(item._id);console.error('Appraisal increment activation failed',String(item._id),e.message);}finally{await session.endSession();}}
 if(colid&&failures.length)throw Error('A due appraisal increment could not be activated. Retry after HR reviews the salary structure; payroll has not been generated.');
 }finally{running=false;}
}
function startScheduler(){if(timer)return;timer=setInterval(()=>activateDue().catch(e=>console.error('Appraisal increment scheduler',e.message)),60000);timer.unref();}
module.exports={lock,activate,activateDue,startScheduler};
