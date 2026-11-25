const router=require('express').Router(),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Menu=require('../Models/menuaccessds'),Fees=require('../Models/fees'),service=require('../services/feeCategoryTransfer');
const wrap=fn=>async(req,res)=>{try{let identity;try{identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.sendStatus(401);}const a=await User.findOne({colid:Number(identity.colid),email:identity.user}).select('colid email role').lean();if(!a||/^student$/i.test(a.role))return res.sendStatus(403);if(!/^all$/i.test(a.role)&&!await Menu.exists({colid:a.colid,role:a.role,path:'/fee-category-transfer',access:'Allow'})&&!await require('../services/additionalAccess').hasPage(a,'/fee-category-transfer'))return res.sendStatus(403);await fn(req,res,a);}catch(e){res.status(400).json({message:e.message});}};
router.get('/summary',wrap(async(req,res,a)=>res.json(await service.getSummary(a.colid,req.query.studentid))));
router.get('/options',wrap(async(req,res,a)=>{
 const quota=require('../Models/crm2ds').masterModels.quota;
 const [categories,quotas,configured]=await Promise.all([User.distinct('category',{colid:a.colid}),quota.find({colid:a.colid}).select('name').lean(),Fees.distinct('quota',{colid:a.colid})]);
 res.json({categories:[...new Set(['General','SC','ST','OBC','EWS',...categories].filter(Boolean))].sort(),quotas:[...new Set([...quotas.map(row=>row.name),...configured].filter(Boolean))].sort()});
}));
router.get('/templates',wrap(async(req,res,a)=>{
 const fees=await Fees.find({colid:a.colid}).select(service.templateFields.join(' ')).lean(),map=new Map();
 for(const fee of fees){const id=service.templateId(fee);if(!map.has(id))map.set(id,{_id:id,...Object.fromEntries(service.templateFields.map(field=>[field,fee[field]||''])),label:[fee.academicyear,fee.regulation,`${fee.program||''} (${fee.programcode})`,fee.category||'All categories',fee.quota||'All quotas',fee.gender].filter(Boolean).join(' · ')});}
 res.json([...map.values()].sort((a,b)=>a.label.localeCompare(b.label)));
}));
router.post('/fees',wrap(async(req,res,a)=>{
 const student=await service.studentFor(a.colid,req.body.studentid);
 const all=await Fees.find({colid:a.colid}).sort({semester:1,feegroup:1,feeeitem:1}).lean();
 if(!['automatic','manual'].includes(req.body.mode))throw Error('Select assignment mode');
 const rows=all.filter(fee=>req.body.mode==='automatic'?service.matches(fee,student,req.body.category,req.body.quota):service.templateId(fee)===req.body.templateid);
 res.json(rows.map(fee=>({...fee,fingerprint:service.feeHash(fee)})));
}));
router.post('/apply',wrap(async(req,res,a)=>res.json(await service.apply({colid:a.colid,actor:a.email,body:req.body}))));
module.exports=router;
