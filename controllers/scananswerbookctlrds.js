const express=require('express'),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Exam=require('../Models/conductexamds'),Course=require('../Models/conductexamcourseds'),Roll=require('../Models/conductexamrollds');
const {answerbookLookup,saveAnswerbook}=require('../services/scanAnswerbook');
const fields='colid academicyear exam examcode program programcode course coursecode semester section student regno shortbarcode examdate examslot examroom blockno answerbooklink updatedAt';
function forPage(path='/conduct-exam-scan-answerbook'){
const router=express.Router();
router.use(async(req,res,next)=>{
  try{
    const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
    if(identity.purpose||!identity.user||!Number(identity.colid))return res.status(401).json({message:'Please log in again'});
    const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid email role').lean();
    if(!actor)return res.status(403).json({message:'Staff login required'});
    if(!/^Sysadmin$/i.test(actor.role)&&await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path}))return res.status(403).json({message:'Page access is excluded for this user'});
    if(!/^(All|Sysadmin)$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Scan answerbook access required'});
    req.actor=actor;next();
  }catch(error){res.status(401).json({message:'Please log in again'});}
});
router.get('/options',async(req,res)=>{
  try{
    const colid=req.actor.colid,year=String(req.query.academicyear||'').trim(),examcode=String(req.query.examcode||'').trim();
    const years=await Exam.distinct('academicyear',{colid});
    const exams=year?await Exam.find({colid,academicyear:year}).select('examname exam examcode academicyear').sort({examcode:1}).lean():[];
    const rows=year&&examcode?await Course.find({colid,academicyear:year,examcode}).select('program programcode course coursecode semester').sort({program:1,course:1}).lean():[];
    const programs=[...new Map(rows.map(row=>[row.programcode,{program:row.program,programcode:row.programcode}])).values()];
    const courses=[...new Map(rows.filter(row=>row.programcode===String(req.query.programcode||'')).map(row=>[row.coursecode,{course:row.course,coursecode:row.coursecode}])).values()];
    res.json({years:years.filter(Boolean).sort().reverse(),exams,programs,courses});
  }catch(error){res.status(400).json({message:error.message});}
});
router.get('/lookup',async(req,res)=>{
  try{const rows=await Roll.find(answerbookLookup(req.actor.colid,req.query)).select(fields).sort({semester:1,regno:1,_id:1}).lean();res.json({rows});}
  catch(error){res.status(400).json({message:error.message});}
});
router.post('/link',async(req,res)=>{
  try{const row=await saveAnswerbook(req.actor,req.body);const visible=Object.fromEntries(['_id',...fields.split(' ')].map(field=>[field,row[field]]));res.json({row:visible,message:'Answerbook link saved in examroll'});}
  catch(error){res.status(error.statusCode||400).json({message:error.code===20?'Saving requires MongoDB transaction support. No examroll or assignment was changed.':error.message});}
});
return router;
}
module.exports=forPage();
module.exports.forPage=forPage;
