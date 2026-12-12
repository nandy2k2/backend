const jwt = require('jsonwebtoken');
const Exam = require('../Models/conductexamds');
const Course = require('../Models/conductexamcourseds');
const Roll = require('../Models/conductexamrollds');
const Institution = require('../Models/insdetails');
const User = require('../Models/user');
const text = value => typeof value === 'string' ? value.trim() : '';
const handle = fn => async (req,res) => { try { await fn(req,res); } catch (e) { res.status(400).json({message:e.message}); } };
function createRouter(page='/conduct-exam-daba-report-new-2b'){
if(!['/conduct-exam-daba-report-new-2b','/conduct-exam-daba-report-new-2c1'].includes(page))throw Error('Invalid DABA page');
const router = require('express').Router();
router.use(async(req,res,next)=>{
  try {
    const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
    if(identity.purpose)throw Error('Invalid login');
    const actor=await require('../services/linkedInstitutionSession').actor(identity);
    if(!actor||!Number(actor.colid))throw Error('Invalid login');
    if(req.query.colid!==undefined&&Number(req.query.colid)!==Number(actor.colid))return res.status(403).json({message:'Institution mismatch'});
    if(!/^Sysadmin$/i.test(actor.role)){
      const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:page});
      if(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:page,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,page))return res.status(403).json({message:page.endsWith('2c1')?'DABA New 2c1 access required':'DABA New 2b access required'});
    }
    req.dabaScope={colid:Number(actor.colid)};next();
  }catch{res.status(401).json({message:'Please log in again'});}
});
router.get('/options',handle(async(req,res)=>{
  const filter={...req.dabaScope};
  if(text(req.query.academicyear))filter.academicyear=text(req.query.academicyear);
  const [exams,courses]=await Promise.all([
    Exam.find(filter).select('academicyear examname examcode').lean(),
    text(req.query.examcode)?Course.find({...filter,examcode:text(req.query.examcode)}).select('program programcode course coursecode semester').lean():[]
  ]);
  res.json({exams,courses});
}));
router.get('/sheet',handle(async(req,res)=>{
  const filter={...req.dabaScope};
  for(const field of ['academicyear','examcode','programcode','coursecode']){
    if(!text(req.query[field]))throw Error('Select academic year, exam, program and course');
    filter[field]=text(req.query[field]);
  }
  const consider=req.query.consider===undefined?'All':text(req.query.consider);
  if(!['All','Admit Eligible'].includes(consider))throw Error('Select All or Admit Eligible');
  const [exam,course,institution]=await Promise.all([
    Exam.findOne({colid:filter.colid,academicyear:filter.academicyear,examcode:filter.examcode}).lean(),
    Course.findOne(filter).lean(),Institution.findOne({colid:filter.colid}).lean()
  ]);
  const rollFilter={...filter,...(consider==='Admit Eligible'?{admitcardeligible:'Yes'}:{})};
  const rows=await Roll.find(rollFilter).select('student seatno examseatno shortbarcode blockno building examroom campus examdate examslot section semester regno admitcardeligible program programcode course coursecode exam coursetype papertype').lean();
  const regnos=[...new Set(rows.map(row=>text(row.regno)).filter(Boolean))];
  const users=regnos.length?await User.find({colid:filter.colid,role:'Student',regno:{$in:regnos}}).select('regno name photo').lean():[];
  const byRegno=new Map();
  for(const user of users){const regno=text(user.regno);byRegno.set(regno,[...(byRegno.get(regno)||[]),user]);}
  // Preserve every Examroll row; ambiguous duplicate User regnos must not replace
  // another student's identity or photo. Student matching remains colid + regno.
  // Masters supply print headings only; their absence must not hide matching rolls.
  const first=rows[0]||{};
  const examDetails=exam||{examname:first.exam||text(req.query.exam),examcode:filter.examcode,academicyear:filter.academicyear};
  const courseDetails=course||{program:first.program||text(req.query.program),programcode:filter.programcode,course:first.course||text(req.query.course),coursecode:filter.coursecode,coursetype:first.coursetype,papertype:first.papertype};
  res.json({institution:institution||{},exam:examDetails,course:courseDetails,consider,rows:rows.map(row=>{
    const matches=byRegno.get(text(row.regno))||[], user=matches.length===1?matches[0]:null;
    return {...row,student:row.student||user?.name||'',photo:user?.photo||''};
  })});
}));
return router;
}
module.exports=createRouter();
module.exports.forPage=createRouter;
