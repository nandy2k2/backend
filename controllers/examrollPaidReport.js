const router=require('express').Router();
const jwt=require('jsonwebtoken');
const mongoose=require('mongoose');
const Roll=require('../Models/conductexamrollds');
const Email=require('../Models/emailconfigurationds');
require('./crm2MailIntake');
const Log=require('../Models/bulkemaillogds');
const {fields,query,bucket,summarize}=require('../services/examrollPaidReport');
const path='/conduct-exam-examroll-paid-report';
router.use(async(req,res,next)=>{try{
  const token=jwt.verify((req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(token.purpose)return res.sendStatus(401);
  const actor=await require('../services/linkedInstitutionSession').actor(token);
  if(!actor || /^Student$/i.test(actor.role))return res.sendStatus(403);
  if(!/^(All|Sysadmin)$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'}) && !await require('../services/additionalAccess').hasPage(actor,path))return res.sendStatus(403);
  if(!/^Sysadmin$/i.test(actor.role) && await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path}))return res.sendStatus(403);
  req.actor=actor;next();
}catch{res.status(401).json({message:'Please log in again'});}});
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({message:error.message});}};
router.get('/options',wrap(async(req,res)=>{
  const colid=req.actor.colid;
  const legacy=await Email.find({colid,isactive:/^yes$/i}).select('username provider type').lean();
  const smtp=await mongoose.model('crm2mailconfig').find({colid,active:true,smtpHost:{$nin:['',null]}}).select('name username').lean();
  res.json({fields,configs:[...legacy.map(r=>({id:String(r._id),mode:'legacy',label:`Gmail / Email: ${r.provider||''} ${r.username}`})),...smtp.map(r=>({id:String(r._id),mode:'smtp',label:`SMTP: ${r.name} (${r.username})`}))]});
}));
router.post('/values',wrap(async(req,res)=>{if(!fields.includes(req.body.field))throw Error('Invalid field');res.json({values:(await Roll.distinct(req.body.field,query(req.actor.colid,req.body.filters))).filter(v=>v!=null && v!=='').sort()});}));
router.post('/load',wrap(async(req,res)=>{
  const rows=await Roll.find(query(req.actor.colid,req.body.filters)).select(fields.join(' ')).sort({coursecode:1,student:1}).lean();
  res.json({rows:rows.map(row=>({...row,paymentcategory:bucket(row)})),groups:summarize(rows)});
}));
router.post('/send',wrap(async(req,res)=>{
  const {ids,subject,text,configid,mode}=req.body;
  if(!Array.isArray(ids)||!ids.length||ids.length>50||!ids.every(mongoose.isValidObjectId))throw Error('Select 1 to 50 examroll entries per email batch');
  if(!subject?.trim()||!text?.trim()||subject.length>500||text.length>50000)throw Error('Enter subject and message');
  if(!mongoose.isValidObjectId(configid))throw Error('Select an email configuration');
  const {transport,from}=await require('./crm2campaignctlrds').mailTransport({colid:req.actor.colid},{configid,mailType:mode});
  const rows=await Roll.find({colid:req.actor.colid,_id:{$in:ids}}).select('student email regno').lean();
  const seen=new Set(),results=[];
  for(const row of rows){
    const email=String(row.email||'').trim().toLowerCase();
    if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){results.push({regno:row.regno,status:'Failed',error:'Missing or invalid email'});continue;}
    if(seen.has(email))continue;seen.add(email);
    const log=await Log.create({colid:req.actor.colid,module:'User',recipienttype:'Examroll',recipientid:String(row._id),recipientname:row.student,recipientemail:email,subject,body:text,emailconfigid:configid,fromemail:from,status:'Pending',user:req.actor.email});
    try{await transport.sendMail({from,to:email,subject,text});log.status='Sent';log.sentat=new Date();}
    catch(error){log.status='Failed';log.error=error.message;}
    await log.save();results.push({email,status:log.status,error:log.error});
  }
  transport.close();res.json({results,sent:results.filter(r=>r.status==='Sent').length,failed:results.filter(r=>r.status==='Failed').length});
}));
module.exports=router;
