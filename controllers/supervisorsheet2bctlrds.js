const router = require('express').Router();
const Roll = require('../Models/conductexamrollds');
const Institution = require('../Models/insdetails');
const {supervisorPaymentState} = require('../utils/supervisorPaymentFilter');
function scope(req) {
  const colid=Number(req.query.colid);
  if(!Number.isSafeInteger(colid) || colid<=0) throw Error('Institution is required');
  return {colid};
}
router.get('/options',async(req,res)=>{
  try {
    const base=scope(req);
    const exams=await Roll.aggregate([
      {$match:base},{$sort:{updatedAt:-1,_id:-1}},
      {$group:{_id:{academicyear:'$academicyear',examcode:'$examcode'},examname:{$first:'$exam'}}},
      {$sort:{'_id.academicyear':-1,examname:1,'_id.examcode':1}}
    ]);
    const courses=req.query.academicyear && req.query.examcode ? await Roll.aggregate([
      {$match:{...base,academicyear:String(req.query.academicyear),examcode:String(req.query.examcode)}},
      {$sort:{updatedAt:-1,_id:-1}},
      {$group:{_id:{programcode:'$programcode',coursecode:'$coursecode'},program:{$first:'$program'},course:{$first:'$course'}}},
      {$sort:{program:1,course:1,'_id.coursecode':1}}
    ]) : [];
    res.json({exams:exams.map(row=>({...row._id,examname:row.examname,_id:JSON.stringify(row._id)})),courses:courses.map(row=>({...row._id,program:row.program || '',course:row.course || '',_id:JSON.stringify(row._id)}))});
  } catch(error){res.status(400).json({message:error.message});}
});
router.get('/sheet',async(req,res)=>{
  try {
    const filter=scope(req);
    for(const field of ['academicyear','examcode','programcode','coursecode']) {
      const value=String(req.query[field] || '').trim();
      if(!value) throw Error('Select academic year, exam, program and course');
      filter[field]=value;
    }
    const payment=String(req.query.payment || 'All');
    if(!['All','Paid','Unpaid'].includes(payment)) throw Error('Select All, Paid or Unpaid');
    // No eligibility predicates, name matching, deduplication or result cap.
    const [matches,institution]=await Promise.all([
      Roll.find(filter).sort({regno:1,_id:1}).lean(),
      Institution.findOne({colid:filter.colid}).sort({_id:-1}).lean()
    ]);
    const rows=matches.filter(row=>payment==='All' || supervisorPaymentState(row)===payment);
    const first=matches[0] || {};
    res.json({rows,totalMatching:matches.length,payment,institution:institution || {},exam:{examname:first.exam || '',examcode:filter.examcode,academicyear:filter.academicyear},course:{program:first.program || String(req.query.program || ''),programcode:filter.programcode,course:first.course || String(req.query.course || ''),coursecode:filter.coursecode}});
  } catch(error){res.status(400).json({message:error.message});}
});
module.exports=router;
