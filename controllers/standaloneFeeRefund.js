const router=require('express').Router(),jwt=require('jsonwebtoken');
const {Book,Workflow,Request,Payment}=require('../Models/standaloneFeeRefundds');
const User=require('../Models/user'),Ledger=require('../Models/ledgerstud'),Program=require('../Models/mprograms'),FeeBook=require('../Models/feebook'),Institution=require('../Models/insdetails');
const InstitutionMaster=require('../Models/academicmasterinstitutionds');
const service=require('../services/feeRefund'),{text,canReview}=require('../utils/feeRefundRules');
const receipts=require('../services/feeRefundReceipts');
const paths=['books','workflow','requests','approvals','payments','report','receipts','cancellation','cancellation-report'];
const studentFields=['academicyear','admissionyear','regulation','program','programcode','semester','section','institution','quota','category','gender','regno','name','email'];
const requestFields=['state','requestno','snapshot.student','snapshot.regno','snapshot.academicyear','snapshot.admissionyear','snapshot.program','snapshot.programcode','snapshot.semester','snapshot.institution','snapshot.quota','snapshot.feecategory','snapshot.feeitem','snapshot.bookshortname','snapshot.studentstatus'];
function filters(body,allowed){const and=[];for(const f of (Array.isArray(body.filters)?body.filters:[])){if(!allowed.includes(f.field))throw Error('Invalid filter field');const values=(Array.isArray(f.values)?f.values:[]).map(text).filter(Boolean);if(!values.length)continue;if(f.operator==='contains')and.push({[f.field]:{$regex:values[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}});else and.push({[f.field]:{$in:values}});}return and.length?{$and:and}:{};}
function dateRange(body){const field=body.datefield==='approvedAt'?'approvedAt':'createdAt',range={};for(const key of ['from','to'])if(body[key]){const date=new Date(body[key]);if(!Number.isFinite(date.getTime()))throw Error('Invalid date range');range[key==='from'?'$gte':'$lte']=date;}if(range.$gte&&range.$lte&&range.$gte>range.$lte)throw Error('From date must precede To date');return Object.keys(range).length?{[field]:range}:{};}
router.use(async(req,res,next)=>{try{const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(!identity.user||!Number(identity.colid))throw Error();const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid email name role').lean();if(!actor)return res.status(403).json({message:'Staff login required'});req.actor=actor;next();}catch(error){res.status(401).json({message:'Please log in again'});}});
async function permit(req,res,next){try{const section=req.params.section;if(!paths.includes(section))return res.status(404).json({message:'Page not found'});const path='/fee-refund-'+section,actor=req.actor;const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});if(excluded)return res.status(403).json({message:'This page is disabled for your account'});if(!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Fee Refund page access required'});next();}catch(error){res.status(403).json({message:'Unable to verify page access'});}}
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({message:error.code===20?'MongoDB transactions are required. No refund was changed.':error.code===11000?'This record already exists. Reload and try again.':error.message});}};
router.get('/:section/options',permit,handle(async(req,res)=>{
 const colid=req.actor.colid,section=req.params.section;
 if(['receipts','cancellation','cancellation-report'].includes(section)){const rows=await receipts.loadRows(colid,{},section==='cancellation-report'),options={};for(const key of Object.keys(receipts.fields))if(key!=='amount')options[key]=[...new Set(rows.map(row=>text(row[key])).filter(Boolean))].sort();return res.json({options});}
 const users=await User.find({colid,role:{$not:/^Student$/i}}).select('name email role').lean();
 const programs=await Program.find({colid}).select('year program programcode displayname institution').lean();
 const feebooks=await FeeBook.find({colid}).select('feebook description').lean(),books=await Book.find({colid}).lean(),institutions=await InstitutionMaster.find({colid}).select('institution shortname').lean();
 const options={};
 // Filter choices are scoped distinct values, not full student/ledger collections.
 const tasks=['books','workflow'].includes(section)?[]:requestFields.map(field=>({model:Request,field,query:{colid}}));
 if(section==='requests')tasks.push(...studentFields.map(field=>({model:User,field,query:{colid,role:/^Student$/i}})));
 await Promise.all(tasks.map(async({model,field,query})=>{options[field]=(await model.distinct(field,query)).filter(value=>value!=null&&String(value).trim()).map(String).sort();}));
 res.json({users,programs,feebooks,books,institutions,options});
}));
router.post('/requests/students',permitFor('requests'),handle(async(req,res)=>{const rows=await User.find({colid:req.actor.colid,role:/^Student$/i,...filters(req.body,studentFields)}).select('name regno email academicyear admissionyear regulation program programcode semester section institution quota').sort({name:1}).lean();res.json({rows});}));
function permitFor(section){return (req,res,next)=>{req.params.section=section;return permit(req,res,next);};}
router.get('/:section/student-attendance',permit,handle(async(req,res)=>{
 if(!['requests','approvals','payments','report'].includes(req.params.section))throw Error('Refund page access required');
 const colid=req.actor.colid;
 let student;
 if(req.query.requestid){
  const request=await Request.findOne({_id:service.objectId(req.query.requestid),colid}).select('snapshot').lean();
  if(!request)throw Error('Refund request not found');
  const identity=request.snapshot.email?{email:request.snapshot.email}:{regno:request.snapshot.regno};
  if(!identity.email&&!identity.regno)throw Error('Refund request has no student identifier');
  const matches=await User.find({colid,role:/^Student$/i,...identity}).select('name regno email program programcode').limit(2).lean();
  if(matches.length!==1)throw Error('Student record is missing or ambiguous. Resolve it in User master before viewing attendance');
  student=matches[0];
 }else{
  student=await User.findOne({_id:service.objectId(req.query.studentid),colid,role:/^Student$/i}).select('name regno email program programcode').lean();
  if(!student)throw Error('Student not found in your institution');
 }
 res.json(await require('../services/feeRefundAttendance').load(colid,student,{User,model:name=>require('../Models/'+name)}));
}));
router.get('/requests/ledger',permitFor('requests'),handle(async(req,res)=>{if(!text(req.query.regno))throw Error('Select a student');const rows=await Ledger.find({colid:req.actor.colid,regno:text(req.query.regno),paid:{$gt:0}}).lean();const result=[];for(const row of rows)result.push({...Object.fromEntries(['_id','regno','academicyear','semester','program','programcode','feebook','feegroup','feecategory','feeitem','paid','refundable'].map(key=>[key,row[key]])),available:(await service.capacity(row,null))/100});res.json({rows:result});}));
router.post('/:section/search',permit,handle(async(req,res)=>{const colid=req.actor.colid,section=req.params.section;
 if(['receipts','cancellation','cancellation-report'].includes(section))return res.json({rows:await receipts.loadRows(colid,req.body,section==='cancellation-report'),institution:await Institution.findOne({colid}).lean()||{}});
 if(['books','workflow'].includes(section)){const Model=section==='books'?Book:Workflow;return res.json({rows:await Model.find({colid}).sort({createdAt:-1}).lean()});}
 let rows=await Request.find({colid,...filters(req.body,requestFields),...dateRange(req.body),...(section==='report'?{state:{$in:['Approved','Partially Paid','Paid']}}:section==='payments'?{state:{$in:['Approved','Partially Paid','Paid']}}:section==='approvals'?{state:{$in:['Submitted','In Review']}}:{})}).sort({createdAt:-1}).lean();
 if(section==='approvals')rows=rows.filter(row=>canReview(row,req.actor));
 const institution=section==='report'?await Institution.findOne({colid}).lean():{};
 res.json({rows,institution});
}));
router.post('/:section/save',permit,handle(async(req,res)=>{const section=req.params.section,colid=req.actor.colid,b=req.body;
 if(!['books','workflow'].includes(section))throw Error('Invalid configuration page');
 let data,Model;
 if(section==='books'){const fee=await FeeBook.findOne({_id:service.objectId(b.feebookid),colid}).lean();if(!fee||!text(b.shortname)||!text(b.fullname))throw Error('Select fee book and enter short and full names');Model=Book;data={feebookid:String(fee._id),feebook:fee.feebook,shortname:text(b.shortname),fullname:text(b.fullname),active:b.active===true};}
 else{Model=Workflow;if(!text(b.name)||!Array.isArray(b.levels)||!b.levels.length||b.levels.length>20)throw Error('Enter workflow name and 1–20 approval levels');if(!Number.isFinite(Number(b.priority)))throw Error('Invalid priority');const levels=[];for(const level of b.levels){if(!text(level.title)||!['Role','Users'].includes(level.kind))throw Error('Enter level title and approver type');const emails=[...new Set((level.emails||[]).map(text).filter(Boolean))];if(level.kind==='Users'){const count=await User.countDocuments({colid,email:{$in:emails},role:{$not:/^Student$/i}});if(!emails.length||count!==emails.length)throw Error('Choose existing non-student approvers');}else if(!text(level.role)||!await User.exists({colid,role:{$eq:text(level.role),$not:/^Student$/i}}))throw Error('Choose a non-student role');levels.push({title:text(level.title),kind:level.kind,emails:level.kind==='Users'?emails:[],role:level.kind==='Role'?text(level.role):''});}data={name:text(b.name),academicyear:text(b.academicyear),programcode:text(b.programcode),institution:text(b.institution),priority:Number(b.priority),active:b.active===true,allowSelfApproval:b.allowSelfApproval===true,levels};}
 const row=b._id?await Model.findOneAndUpdate({_id:service.objectId(b._id),colid},{$set:data},{new:true,runValidators:true}):await Model.create({...data,colid});if(!row)throw Error('Configuration not found');res.json({row,message:'Configuration saved'});
}));
router.post('/:section/delete',permit,handle(async(req,res)=>{const section=req.params.section;if(!['books','workflow','requests'].includes(section))throw Error('Approved refunds and payment records cannot be deleted');const ids=(req.body.ids||[]).map(service.objectId);const Model=section==='books'?Book:section==='workflow'?Workflow:Request;const result=await Model.deleteMany({colid:req.actor.colid,_id:{$in:ids},...(section==='requests'?{state:'Draft'}:{})});res.json({message:`${result.deletedCount} ${section==='requests'?'drafts':'configurations'} deleted`});}));
router.post('/requests/draft',permitFor('requests'),handle(async(req,res)=>{const row=req.body._id?await service.editDraft(req.actor,req.body._id,req.body):await service.createDraft(req.actor,req.body);res.json({row,message:'Draft saved'});}));
router.post('/requests/:id/submit',permitFor('requests'),handle(async(req,res)=>res.json({row:await service.submit(req.actor,req.params.id),message:'Refund submitted for approval'})));
router.post('/approvals/:id/review',permitFor('approvals'),handle(async(req,res)=>res.json({row:await service.review(req.actor,req.params.id,req.body),message:'Review recorded'})));
router.post('/payments/:id/pay',permitFor('payments'),handle(async(req,res)=>{const row=await service.pay(req.actor,req.params.id,req.body);res.json({row,message:row.cancelled?'The original receipt was cancelled. No new payment was made. Reload to record a new payment.':'Actual refund payment recorded'});}));
router.post('/cancellation/:id/cancel',permitFor('cancellation'),handle(async(req,res)=>{const result=await service.cancelPayment(req.actor,req.params.id,req.body);res.json({...result,message:result.alreadyCancelled?'Receipt was already cancelled; no second reversal was made':'Refund receipt cancelled and refund balances reversed'});}));
router.get('/:section/receipt/:id',permit,handle(async(req,res)=>{if(['books','workflow'].includes(req.params.section))throw Error('Receipt page access required');res.json(await receipts.getReceipt(req.actor.colid,req.params.id));}));
router.get('/:section/:id/history',permit,handle(async(req,res)=>{if(!['requests','approvals','payments','report'].includes(req.params.section))throw Error('Refund page access required');const row=await Request.findOne({_id:service.objectId(req.params.id),colid:req.actor.colid}).lean();if(!row)throw Error('Refund not found');res.json({row,payments:await Payment.find({colid:req.actor.colid,requestid:row._id}).sort({paidAt:1}).lean()});}));
module.exports=router;
