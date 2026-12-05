const router=require('express').Router(),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Refund=require('../Models/admissionrefundds'),Institution=require('../Models/insdetails');
const {cancelledStudentsReport,filterCancelledStudents,reportOptions}=require('../utils/cancelledStudentsReport');
router.use(async(req,res,next)=>{
  try {
    const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
    if(!Number(identity.colid)||!identity.user)return res.status(401).json({message:'Please log in again'});
    const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid email role').lean();
    if(!actor)return res.status(403).json({message:'Staff login required'});
    if(!/^All$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:'/cancelled-students-report',access:'Allow'}) && !await require('../services/additionalAccess').hasPage(actor,'/cancelled-students-report'))return res.status(403).json({message:'Cancelled students report access required'});
    req.colid=actor.colid;next();
  }catch(error){res.status(401).json({message:'Please log in again'});}
});
async function read(colid){
  const refunds=await Refund.find({colid,regno:{$nin:['',null]}}).sort({createdAt:-1,_id:-1}).lean();
  const users=await User.find({colid,role:/^Student$/i,$or:[{status1:/^Admission Cancelled$/i},{regno:{$in:[...new Set(refunds.map(row=>row.regno).filter(Boolean))]}}]}).select('colid regno name email phone institution academicyear program programcode regulation semester section status1').sort({updatedAt:-1,_id:-1}).lean();
  return cancelledStudentsReport(refunds,users,colid);
}
router.get('/options',async(req,res)=>{
  try{res.json({options:reportOptions(await read(req.colid))});}
  catch(error){res.status(400).json({message:error.message});}
});
router.post('/',async(req,res)=>{
  try {
    const rows=filterCancelledStudents(await read(req.colid),req.body);
    const institution=await Institution.findOne({colid:req.colid}).sort({_id:-1}).lean();
    res.json({rows,institution:institution||{},generatedAt:new Date()});
  }catch(error){res.status(400).json({message:error.message});}
});
module.exports=router;
