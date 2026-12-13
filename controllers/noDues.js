const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const Application=require('../Models/noduesapplicationds'),User=require('../Models/user'),logic=require('../services/noDues'),details=require('../services/noDuesDetails');
const {text,stages}=logic,paths={fees:'/no-dues-fees',library:'/no-dues-library',hostel:'/no-dues-hostel',hod:'/no-dues-hod',admin:'/no-dues-admin',certificate:'/no-dues-certificates'};
const projection='name email regno role colid academicyear admissionyear institution department program programcode regulation semester section';
const validId=v=>{if(!mongoose.isValidObjectId(v))throw Error('Select a valid application');return v;};
async function access(a,key){if(/^Sysadmin$/i.test(a.role))return true;const path=paths[key];if(!path)return false;if(await require('../Models/userPageExclusion').exists({colid:a.colid,userid:a._id,role:a.role,denied:path}))return false;return /^All$/i.test(a.role)||await require('../Models/menuaccessds').exists({colid:a.colid,role:a.role,path,access:'Allow'})||await require('../services/additionalAccess').hasPage(a,path);}
const wrap=(keys,fn)=>async(req,res)=>{
 let identity;try{identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.status(401).json({message:'Please log in again'});}
 try{
  if(identity.purpose||typeof identity.user!=='string')return res.sendStatus(401);
  const login=await require('../services/linkedInstitutionSession').actor(identity);if(!login)return res.sendStatus(401);
  const person=await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select(projection).lean();if(!person)return res.sendStatus(401);
  const a={...person,colid:login.colid},student=/^Student$/i.test(a.role);
  if(keys==='student'){if(!student||Number(login.authenticationcolid||a.colid)!==Number(a.colid))return res.sendStatus(403);}
  else{
   if(student)return res.sendStatus(403);req.allowed=[];
   const requested=text(req.query?.stage||req.body?.stage),candidates=[].concat(keys);
   for(const key of requested&&candidates.includes(requested)?[requested]:candidates)if(await access(a,key))req.allowed.push(key);
   if(!req.allowed.length)return res.status(403).json({message:'No dues page access is required'});
  }
  res.set('Cache-Control','no-store');await fn(req,res,a);
 }catch(e){res.status(e.code===11000||e.status===409?409:400).json({message:e.code===11000?'An application already exists for this student and academic year. Reload to view its status.':e.message});}
};
async function years(a){
 if(!a.regno)return [a.academicyear].filter(Boolean);
 const scope={colid:a.colid,regno:a.regno};
 return [...new Set([a.academicyear,...await require('../Models/ledgerstud').distinct('academicyear',scope),...await require('../Models/nepclassenrollmentds').distinct('academicyear',scope)].filter(Boolean))].sort().reverse();
}
const notify=(a,email,title,message,link)=>require('../Models/userinboxnotification').create({colid:a.colid,recipient:email,title,text:message,link});
router.get('/mine',wrap('student',async(req,res,a)=>res.json({student:a,years:await years(a),rows:await Application.find({colid:a.colid,studentid:a._id}).sort({submittedat:-1}).lean()})));
router.post('/request',wrap('student',async(req,res,a)=>{
 const b=req.body,academicyear=text(b.academicyear),reason=text(b.reason);
 if(!a.regno||!academicyear||!(await years(a)).includes(academicyear)||reason.length>2000)throw Error('Select your academic year and ensure your enrollment number is available; reason may contain up to 2000 characters');
 if(await User.countDocuments({colid:a.colid,role:/^Student$/i,regno:a.regno})!==1)throw Error('Enrollment number is duplicated in student records. Ask the administrator to correct it before requesting clearance.');
 const current=await Application.findOne({colid:a.colid,studentid:a._id,academicyear}).lean();
 const values={...logic.profile(a),student:a.name,reason,status:'Pending',submittedat:new Date(),stages:Object.fromEntries(stages.map(s=>[s,{status:'Pending'}]))};
 const event={event:current?'Resubmitted':'Submitted',attempt:current?current.attempt+1:1,actorid:String(a._id),actor:a.name,email:a.email,date:new Date(),comments:reason};
 let row;if(current){
  if(current.status!=='Rejected'||b.revision!==current.revision||String(b.id)!==String(current._id))throw Object.assign(Error('This application is already pending/approved or has changed. Reload its status.'),{status:409});
  row=await Application.findOneAndUpdate({_id:current._id,colid:a.colid,status:'Rejected',revision:current.revision},{$set:values,$inc:{revision:1,attempt:1},$push:{history:event}},{new:true,runValidators:true}).lean();
  if(!row)throw Object.assign(Error('Application changed. Reload before resubmitting.'),{status:409});
 }else row=(await Application.create({...values,colid:a.colid,studentid:a._id,academicyear,history:[event]})).toObject();
 res.json({message:current?'Request resubmitted to all four departments':'Request submitted to Fees, Library, Hostel and HoD',row});
}));
router.get('/setup',wrap(Object.keys(paths),async(req,res,a)=>{
 const stage=text(req.query.stage);if(!req.allowed.includes(stage))return res.sendStatus(403);
 const options=Object.fromEntries(await Promise.all(logic.fields.filter(f=>f!=='academicyear').map(async f=>[f,[...new Set((await Application.distinct(logic.path(f),{colid:a.colid})).map(v=>v==null?'':String(v)))].sort()])));
 const years=[...new Set([...await Application.distinct('academicyear',{colid:a.colid}),...await require('../Models/mprograms').distinct('year',{colid:a.colid})].filter(Boolean))].sort().reverse();
 res.json({years,options});
}));
router.post('/search',wrap(Object.keys(paths),async(req,res,a)=>{
 const b=req.body,stage=text(b.stage);if(!req.allowed.includes(stage))return res.sendStatus(403);
 const q=logic.filters(b,a.colid);
 if(stages.includes(stage)){if(!['Pending','Completed'].includes(b.tab))throw Error('Select Pending or Completed');q.$and=[{['stages.'+stage+'.status']:b.tab==='Pending'?'Pending':{$in:['Approved','Rejected']}}];}
 if(stage==='certificate')q.$and=[{status:'Approved'}];
 const page=Math.max(0,Math.floor(logic.number(b.page))),limit=Math.min(100,Math.max(1,Math.floor(logic.number(b.pageSize)||25)));
 const totals={_id:null};for(const s of stages)for(const status of ['Pending','Approved','Rejected'])totals[s+status]={$sum:{$cond:[{$eq:['$stages.'+s+'.status',status]},1,0]}};
 const [result]=await Application.aggregate([{$match:q},{$facet:{rows:[{$sort:{submittedat:-1,_id:-1}},{$skip:page*limit},{$limit:limit},{$project:{history:0}}],count:[{$count:'total'}],summary:[{$group:{_id:'$status',count:{$sum:1}}}],stages:[{$group:totals}]}}]);
 res.json({rows:result.rows,total:result.count[0]?.total||0,summary:result.summary,stages:result.stages[0]||{}});
}));
router.get('/applications/:id',wrap(Object.keys(paths),async(req,res,a)=>{
 const stage=text(req.query.stage);if(!req.allowed.includes(stage))return res.sendStatus(403);
 const application=await Application.findOne({_id:validId(req.params.id),colid:a.colid}).lean();if(!application)throw Error('Application not found');
 const data=stages.includes(stage)?await details(application,stage):{};
 res.json({application,data});
}));
router.post('/review/:id',wrap(stages,async(req,res,a)=>{
 const b=req.body,stage=text(b.stage);if(!req.allowed.includes(stage))return res.sendStatus(403);
 const row=await Application.findOne({_id:validId(req.params.id),colid:a.colid}).lean();if(!row)throw Error('Application not found');
 if(String(row.studentid)===String(a._id))throw Error('You cannot clear your own application');
 if(row.revision!==b.revision||row.stages[stage].status!=='Pending'||row.status==='Approved')throw Object.assign(Error('This clearance was already reviewed or the application changed. Reload it.'),{status:409});
 const data=await details(row,stage);logic.review(stage,b.status,b.comments,data.summary);
 const decision={status:b.status,comments:text(b.comments),reviewerid:String(a._id),reviewer:a.name,revieweremail:a.email,date:new Date(),summary:data.summary};
 const next={...row.stages,[stage]:decision},status=logic.outcome(next);
 const updated=await Application.findOneAndUpdate({_id:row._id,colid:a.colid,revision:row.revision,['stages.'+stage+'.status']:'Pending'},{$set:{['stages.'+stage]:decision,status},$inc:{revision:1},$push:{history:{event:'Reviewed',attempt:row.attempt,stage,decision:b.status,comments:decision.comments,actorid:String(a._id),actor:a.name,email:a.email,date:decision.date,summary:data.summary}}},{new:true,runValidators:true}).lean();
 if(!updated)throw Object.assign(Error('Application changed during review. Reload before deciding.'),{status:409});
 let notificationWarning=false;try{await notify(a,row.email,'No dues '+stage+' clearance '+b.status.toLowerCase(),status==='Approved'?'All departments have approved your no dues request. Your certificate is ready.':stage+' clearance: '+b.status+(decision.comments?'. '+decision.comments:''),'/student-no-dues');}catch{notificationWarning=true;}
 res.json({message:'Clearance '+b.status.toLowerCase()+(notificationWarning?'; notification delivery failed, application status is saved.':''),row:updated});
}));
async function certificate(req,res,a,student){
 const row=await Application.findOne({_id:validId(req.params.id),colid:a.colid,...(student?{studentid:a._id}:{})}).lean();
 if(!row)throw Error('Application not found');if(logic.outcome(row.stages)!=='Approved'||row.status!=='Approved')throw Error('No dues certificate is available only after Fees, Library, Hostel and HoD approve');
 let updated=row;
 if(!row.certificate?.number){
  const institution=await require('../Models/insdetails').findOne({colid:a.colid}).lean();if(!institution?.institutionname)throw Error('Configure institution name, logo and address in Institution details before generating the certificate');
  const value={number:'NDC-'+a.colid+'-'+row.academicyear.replace(/[^a-z0-9-]/gi,'')+'-'+String(row._id).toUpperCase(),issuedat:new Date(),issuedby:a.email,institutionname:institution.institutionname,address:institution.address||'',logolink:institution.logolink||''};
  updated=await Application.findOneAndUpdate({_id:row._id,colid:a.colid,revision:row.revision,status:'Approved','certificate.number':{$exists:false}},{$set:{certificate:value},$inc:{revision:1},$push:{history:{event:'Certificate issued',attempt:row.attempt,actorid:String(a._id),actor:a.name,email:a.email,date:value.issuedat}}},{new:true,runValidators:true}).lean();
  if(!updated)updated=await Application.findOne({_id:row._id,colid:a.colid}).lean();
 }
 if(!updated?.certificate?.number||logic.outcome(updated.stages)!=='Approved')throw Error('Certificate could not be generated. Reload and retry');
 res.json(updated);
}
router.post('/student-certificate/:id',wrap('student',async(req,res,a)=>certificate(req,res,a,true)));
router.post('/certificate/:id',wrap(['admin','certificate'],async(req,res,a)=>certificate(req,res,a,false)));
router.post('/delete',wrap('admin',async(req,res,a)=>{
 const ids=req.body.ids;if(!Array.isArray(ids)||!ids.length||ids.length>200)throw Error('Select 1 to 200 applications');ids.forEach(validId);const selected=[...new Set(ids)];
 const q={colid:a.colid,_id:{$in:selected},status:'Pending',...Object.fromEntries(stages.map(s=>['stages.'+s+'.status','Pending'])),'history.event':{$nin:['Reviewed','Certificate issued']}};
 if(await Application.countDocuments(q)!==selected.length)throw Error('Only never-reviewed pending requests can be deleted; reviewed and certified applications are retained for audit');
 const result=await Application.deleteMany(q);res.json({message:result.deletedCount+' unreviewed requests deleted'});
}));
module.exports=router;
