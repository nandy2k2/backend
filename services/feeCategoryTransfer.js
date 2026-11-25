const mongoose=require('mongoose'),crypto=require('crypto');
const User=require('../Models/user'),Ledger=require('../Models/ledgerstud'),Fees=require('../Models/fees'),Audit=require('../Models/feecategorytransferds');
const text=v=>String(v??'').trim(),normal=v=>text(v).toLowerCase();
const cents=v=>{const n=Number(v??0);if(!Number.isFinite(n)||Math.abs(n)>1e12)throw Error('Invalid ledger or fee amount');return Math.round(n*100);};
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const feeHash=fee=>hash([String(fee._id),...['academicyear','program','programcode','regulation','semester','category','quota','gender','feegroup','feecategory','feeeitem','amount','classdate','feebook','cashbook','refundable','scholarshiprevision'].map(k=>fee[k])]);
const templateFields=['academicyear','regulation','program','programcode','category','quota','gender','Medium','feebook','cashbook','studtype'];
const templateId=fee=>hash(templateFields.map(k=>normal(fee[k])));
function matches(fee,student,category,quota){
 const wildcard=(value,target)=>!normal(value)||normal(value)==='all'||normal(value)===normal(target);
 const legacyCategory=['general','sc','st','obc','ews','ebc','ph','sports','supernumerary'].includes(normal(fee.feecategory))?fee.feecategory:'';
 return normal(fee.academicyear)===normal(student.academicyear)&&normal(fee.programcode)===normal(student.programcode)&&(!normal(fee.program)||normal(fee.program)===normal(student.program))&&wildcard(fee.regulation,student.regulation)&&wildcard(fee.category||legacyCategory,category)&&wildcard(fee.quota,quota)&&wildcard(fee.gender,student.gender);
}
function snapshot(student,rows){return hash([String(student._id),student.regno,student.category,student.quota,student.academicyear,student.program,student.programcode,student.regulation,student.gender,student.feecategorytransferrevision||0,rows.map(row=>[String(row._id),...['amount','paid','balance','concession','Latefinedue','refundamount','refundedamount'].map(k=>row[k])]).sort((a,b)=>a[0].localeCompare(b[0]))]);}
function summary(rows){
 const charge=row=>normal(row.type)==='credit'?0:cents(row.amount);
 const semesters=new Map();for(const row of rows){const key=String(row.semester||'Not specified');if(!semesters.has(key))semesters.set(key,{semester:key,amount:0,paid:0,balance:0,items:[]});const s=semesters.get(key);s.amount+=charge(row);s.paid+=cents(row.paid);s.balance+=cents(row.balance);s.items.push(row);}
 const list=[...semesters.values()].sort((a,b)=>a.semester.localeCompare(b.semester,undefined,{numeric:true})).map(s=>({...s,amount:s.amount/100,paid:s.paid/100,balance:s.balance/100}));
 return {amount:rows.reduce((s,r)=>s+charge(r),0)/100,paid:rows.reduce((s,r)=>s+cents(r.paid),0)/100,balance:rows.reduce((s,r)=>s+cents(r.balance),0)/100,semesters:list};
}
async function studentFor(colid,id,session){
 if(!mongoose.isValidObjectId(id))throw Error('Select a student');
 const student=await User.findOne({_id:id,colid,role:/^Student$/i}).session(session||null).lean();
 if(!student?.regno||['na','n/a'].includes(normal(student.regno)))throw Error('Student needs a valid regno');
 if(await User.countDocuments({colid,regno:student.regno,role:/^Student$/i}).session(session||null)!==1)throw Error('Duplicate student regno. Repair it before transferring fees');
 return student;
}
async function getSummary(colid,studentid){const student=await studentFor(colid,studentid);const rows=await Ledger.find({colid,regno:student.regno}).sort({_id:1}).lean();return {student:{_id:student._id,name:student.name,regno:student.regno,academicyear:student.academicyear,program:student.program,programcode:student.programcode,regulation:student.regulation,semester:student.semester,category:student.category||'',quota:student.quota||''},summary:summary(rows),fingerprint:snapshot(student,rows)};}
async function apply({colid,actor,body}){
 if(!/^[a-f\d-]{20,80}$/i.test(text(body.requestid)))throw Error('A valid transfer request ID is required');
 if(typeof body.category!=='string'||typeof body.quota!=='string'||body.category.length>150||body.quota.length>150)throw Error('Enter valid category and quota');
 const requesthash=hash([body.studentid,body.category,body.quota,body.changefees,body.mode,body.templateid,body.feeids,body.feeFingerprints,body.fingerprint]);
 const session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  const existing=await Audit.findOne({colid,requestid:body.requestid}).session(session).lean();if(existing){if(existing.requesthash!==requesthash)throw Error('This request ID was already used for a different transfer');result={...existing,alreadyApplied:true};return;}
  const student=await studentFor(colid,body.studentid,session),rows=await Ledger.find({colid,regno:student.regno}).session(session).lean();
  if(snapshot(student,rows)!==body.fingerprint)throw Error('Student or ledger changed. Reload the summary before applying');
  const totals=summary(rows);if(totals.paid<0)throw Error('Total recorded paid amount is negative; review the ledger');
  let fees=[];
  if(body.changefees===true){
   if(!['automatic','manual'].includes(body.mode)||!Array.isArray(body.feeids)||!body.feeids.length||body.feeids.length>1000||new Set(body.feeids).size!==body.feeids.length||body.feeids.some(id=>!mongoose.isValidObjectId(id)))throw Error('Select replacement fee items');
   fees=await Fees.find({_id:{$in:body.feeids},colid}).session(session).lean();
   if(fees.length!==body.feeids.length)throw Error('A selected fee no longer exists');
   for(const fee of fees){if(feeHash(fee)!==body.feeFingerprints?.[String(fee._id)])throw Error('Fee configuration changed. Reload replacement fees');if(cents(fee.amount)<0)throw Error('Replacement fee amount cannot be negative');if(body.mode==='automatic'&&!matches(fee,student,body.category,body.quota))throw Error('Selected fees no longer match category and quota');if(body.mode==='manual'&&templateId(fee)!==body.templateid)throw Error('Select fees from the chosen template');}
  }
  const revision=Number(student.feecategorytransferrevision||0),updated=await User.updateOne({_id:student._id,colid,regno:student.regno,...(revision?{feecategorytransferrevision:revision}:{$or:[{feecategorytransferrevision:0},{feecategorytransferrevision:null}]})},{$set:{category:text(body.category),quota:text(body.quota)},$inc:{feecategorytransferrevision:1}},{session});
  if(updated.matchedCount!==1)throw Error('Student changed. Reload and try again');
  const auditid=new mongoose.Types.ObjectId(),newledgerids=[];let creditid;
  if(body.changefees===true){
   if(rows.length)await Ledger.updateMany({colid,regno:student.regno,_id:{$in:rows.map(row=>row._id)}},{$set:{balance:0,feetransferretired:true,feetransferid:String(auditid)}},{session});
   const common={name:student.name,user:actor,colid,student:student.name,regno:student.regno,email:student.email,program:student.program,programcode:student.programcode,regulation:student.regulation,institution:student.institution,academicyear:student.academicyear,admissionyear:student.admissionyear,paid:0,feetransferid:String(auditid),status:'Added',concession:0};
   const fresh=fees.map(fee=>{const _id=new mongoose.Types.ObjectId();newledgerids.push(_id);return {...common,_id,academicyear:fee.academicyear,regulation:fee.regulation||student.regulation,semester:fee.semester,feegroup:fee.feegroup,feecategory:fee.feecategory,feeitem:fee.feeeitem,amount:cents(fee.amount)/100,balance:cents(fee.amount)/100,classdate:fee.classdate,duedate:fee.classdate,feebook:fee.feebook,cashbook:fee.cashbook,refundable:fee.refundable,feeid:`category-transfer:${auditid}:${fee._id}`};});
   creditid=new mongoose.Types.ObjectId();fresh.push({...common,_id:creditid,semester:student.semester,feegroup:'Fee category transfer',feecategory:'Fee category transfer credit',feeitem:'All payments carried forward',type:'Credit',amount:totals.paid,balance:-totals.paid,classdate:new Date(),duedate:new Date(),feeid:`category-transfer:${auditid}:credit`});
   await Ledger.insertMany(fresh,{session});
  }
  const [audit]=await Audit.create([{_id:auditid,colid,requestid:body.requestid,requesthash,studentid:student._id,regno:student.regno,student:student.name,actor,oldcategory:student.category,oldquota:student.quota,category:text(body.category),quota:text(body.quota),changefees:body.changefees===true,mode:body.mode,templateid:body.templateid,totalpaid:totals.paid,oldbalance:totals.balance,newfees:fees.reduce((sum,fee)=>sum+cents(fee.amount),0)/100,creditid,newledgerids,feeids:fees.map(fee=>fee._id),oldrows:body.changefees===true?rows.map(row=>({ledgerid:row._id,amount:row.amount,paid:row.paid,balance:row.balance})):[]}],{session});result=audit.toObject();
 });}catch(e){if(e.code===11000){const existing=await Audit.findOne({colid,requestid:body.requestid}).lean();if(existing?.requesthash===requesthash)result={...existing,alreadyApplied:true};else throw e;}else throw e;}finally{await session.endSession();}
 return result;
}
module.exports={getSummary,studentFor,summary,snapshot,feeHash,templateId,templateFields,matches,apply};
