const router=require('express').Router();
const service=require('../services/purchase2PrCategoryApproval'),Workflow=require('../Models/purchase2prcategoryworkflow'),PR=require('../Models/storeprrequestds2'),Item=require('../Models/storeprrequestitemsds2');
const wrap=fn=>async(req,res)=>{try{req.actor=await require('../services/purchase2PoAccess').staff(req);await fn(req,res);}catch(error){res.status(400).json({message:error.message});}};
async function configAccess(actor){
  if(actor.admin)return;
  if(!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:'/purchase2-pr-category-workflow',access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,'/purchase2-pr-category-workflow'))throw Error('Category workflow configuration access required');
}
router.get('/options',wrap(async(req,res)=>{
  const [categories,used,users]=await Promise.all([require('../Models/itemcategoryds2').distinct('categoryname',{colid:req.actor.colid}),require('../Models/itemmasterds2').distinct('category',{colid:req.actor.colid}),require('../Models/user').find({colid:req.actor.colid,role:{$not:/^Student$/i}}).select('name email').sort({name:1}).lean()]);res.json({categories:[...new Set([...categories,...used].filter(Boolean))].sort(),users});
}));
router.get('/workflows',wrap(async(req,res)=>{await configAccess(req.actor);res.json(await Workflow.find({colid:req.actor.colid}).sort({category:1}).lean());}));
router.post('/workflows',wrap(async(req,res)=>{
  await configAccess(req.actor);const category=String(req.body.category||'').trim(),levels=service.validateLevels(req.body.levels);
  if(!category)throw Error('Select a category');
  const users=await require('../Models/user').find({colid:req.actor.colid,email:{$in:levels.map(row=>new RegExp('^'+row.approveremail.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i'))},role:{$not:/^Student$/i}}).select('name email').lean();
  if(levels.some(row=>!users.some(user=>user.email.toLowerCase()===row.approveremail)))throw Error('Select approvers from this institution');
  for(const row of levels)row.approvername=users.find(user=>user.email.toLowerCase()===row.approveremail).name;
  const fields={category,categorykey:category.toLowerCase(),active:req.body.active==='No'?'No':'Yes',levels};
  const data=req.body.id?await Workflow.findOneAndUpdate({_id:req.body.id,colid:req.actor.colid},{$set:fields},{new:true,runValidators:true}):await Workflow.create({...fields,colid:req.actor.colid});
  if(!data)throw Error('Workflow not found');res.json({data});
}));
router.post('/workflows/delete',wrap(async(req,res)=>{await configAccess(req.actor);await Workflow.deleteMany({colid:req.actor.colid,_id:{$in:req.body.ids||[]}});res.json({message:'Workflows deleted. Existing approvals retain their saved levels.'});}));
router.post('/create',wrap(async(req,res)=>res.json({data:await service.create(req.actor,req.body)})));
router.get('/requests',wrap(async(req,res)=>{
  const rows=await PR.find({colid:req.actor.colid,categoryapprovalstatus:{$in:['Unrouted','Pending','Approved','Rejected']}}).sort({createdAt:-1}).lean();
  res.json(rows.filter(row=>req.actor.admin||row.categorylevels?.some(level=>String(level.approveremail).toLowerCase()===req.actor.email.toLowerCase())||String(row.requestedbyemail).toLowerCase()===req.actor.email.toLowerCase()));
}));
router.get('/requests/:id',wrap(async(req,res)=>{
  const header=await PR.findOne({_id:req.params.id,colid:req.actor.colid}).lean();
  if(!header||!req.actor.admin&&!header.categorylevels?.some(level=>String(level.approveremail).toLowerCase()===req.actor.email.toLowerCase())&&String(header.requestedbyemail).toLowerCase()!==req.actor.email.toLowerCase())throw Error('PR not available to you');
  res.json({header,items:await Item.find({colid:req.actor.colid,prnumber:header.prnumber}).lean()});
}));
router.post('/requests/:id/action',wrap(async(req,res)=>res.json({data:await service.action(req.actor,req.params.id,req.body)})));
router.post('/requests/:id/submit',wrap(async(req,res)=>res.json({data:await service.submit(req.actor,req.params.id)})));
module.exports=router;
