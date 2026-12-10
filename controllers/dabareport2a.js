const router = require('express').Router();
const Roll = require('../Models/conductexamrollds');
const Institution = require('../Models/insdetails');
const User = require('../Models/user');
const text = value => String(value ?? '').trim();
const fields = ['academicyear', 'examcode', 'program', 'programcode', 'course', 'coursecode'];
function scope(req) {
 const colid = Number(req.query.colid);
 if (!Number.isSafeInteger(colid) || colid <= 0) throw Error('Institution is required');
 if (req.user?.colid && Number(req.user.colid) !== colid) throw Error('Institution mismatch');
 return {colid};
}
router.get('/options', async (req,res) => {
 try {
  const base=scope(req), filter={...base};
  const exams=await Roll.aggregate([{$match:base},{$group:{_id:{academicyear:'$academicyear',examcode:'$examcode',exam:'$exam'}}},{$sort:{'_id.academicyear':-1,'_id.exam':1}}]);
  if(req.query.academicyear)filter.academicyear=text(req.query.academicyear);
  if(req.query.examcode)filter.examcode=text(req.query.examcode);
  const courses=req.query.academicyear&&req.query.examcode?await Roll.aggregate([{$match:filter},{$group:{_id:{program:'$program',programcode:'$programcode',course:'$course',coursecode:'$coursecode',semester:'$semester'}}},{$sort:{'_id.program':1,'_id.course':1}}]):[];
  res.json({exams:exams.map(r=>({...r._id,examname:r._id.exam,_id:JSON.stringify(r._id)})),courses:courses.map(r=>({...r._id,_id:JSON.stringify(r._id)}))});
 }catch(e){res.status(400).json({message:e.message});}
});
router.get('/sheet',async(req,res)=>{
 try {
  const filter=scope(req);
  for(const f of fields){if(!text(req.query[f]))throw Error('Select academic year, exam, program and course');filter[f]=text(req.query[f]);}
  // Keep each Examroll document: neither regno grouping nor eligibility filters apply here.
  const [rows,institution]=await Promise.all([Roll.find(filter).sort({regno:1,_id:1}).lean(),Institution.findOne({colid:filter.colid}).lean()]);
  const regnos=[...new Set(rows.map(r=>text(r.regno)).filter(Boolean))];
  const users=regnos.length?await User.find({colid:filter.colid,role:'Student',regno:{$in:regnos}}).select('regno name photo').lean():[];
  const byRegno=new Map();
  for(const user of users){const key=text(user.regno);byRegno.set(key,[...(byRegno.get(key)||[]),user]);}
  const enriched=rows.map(row=>{
   const candidates=byRegno.get(text(row.regno))||[];
   const matching=candidates.filter(u=>text(u.name).toLowerCase()===text(row.student).toLowerCase());
   const user=candidates.length===1?candidates[0]:matching.length===1?matching[0]:null;
   return {...row,student:text(row.student)||user?.name||'',photo:row.photo||user?.photo||''};
  });
  const first=rows[0]||{};
  res.json({institution:institution||{},exam:{examname:first.exam||'',examcode:filter.examcode,academicyear:filter.academicyear},course:{program:filter.program,programcode:filter.programcode,course:filter.course,coursecode:filter.coursecode,coursetype:first.coursetype,papertype:first.papertype},rows:enriched});
 }catch(e){res.status(400).json({message:e.message});}
});
module.exports=router;
