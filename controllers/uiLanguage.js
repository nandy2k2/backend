const router=require('express').Router(),jwt=require('jsonwebtoken'),User=require('../Models/user');
const supported=['en','hi','kn','bn','gu'];
router.use(async(req,res,next)=>{try{
 const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
 if(!identity.user||!Number.isSafeInteger(Number(identity.colid))||Number(identity.colid)<=0)throw Error();
 req.userFilter={email:identity.user,colid:Number(identity.colid)};
 next();
}catch{res.status(401).json({message:'Please log in again'});}});
router.get('/',async(req,res)=>{try{const user=await User.findOne(req.userFilter).select('uilanguage').lean();if(!user)return res.status(404).json({message:'User not found'});res.json({language:supported.includes(user.uilanguage)?user.uilanguage:null});}catch{res.status(500).json({message:'Unable to load language preference'});}});
router.put('/',async(req,res)=>{try{if(!supported.includes(req.body.language))return res.status(400).json({message:'Unsupported language'});const result=await User.updateOne(req.userFilter,{$set:{uilanguage:req.body.language}},{runValidators:true});if(!result.matchedCount)return res.status(404).json({message:'User not found'});res.json({language:req.body.language});}catch{res.status(500).json({message:'Unable to save language preference'});}});
router.get('/translation-status',async(req,res)=>{
 const user=await User.findOne(req.userFilter).select('_id').lean().catch(()=>null);
 if(!user)return res.status(403).json({message:'User not found'});
 const configured=await require('../Models/googletranslationconfigds').exists({colid:req.userFilter.colid,active:'Yes',keycipher:{$exists:true,$ne:''}}).catch(()=>null);
 res.json({configured:!!configured});
});
router.post('/translate',async(req,res)=>{try{
 const user=await User.findOne(req.userFilter).select('_id').lean();if(!user)return res.status(403).json({message:'User not found'});
 const translations=await require('../services/uiCloudTranslation').translate({colid:req.userFilter.colid,ids:req.body.ids,language:req.body.language,consent:req.body.consent});res.json({translations});
}catch(error){res.status(400).json({message:error.message});}});
async function settingsAccess(req,res,next){try{
 const actor=await User.findOne(req.userFilter).select('_id role colid email').lean();
 if(!actor||/^Student$/i.test(actor.role))return res.status(403).json({message:'Settings access required'});
 const path='/google-translation-configuration';
 const denied=await require('../Models/userPageExclusion').exists({colid:req.userFilter.colid,userid:actor._id,role:actor.role,denied:path});
 if(denied||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:req.userFilter.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Google Translation configuration access required'});
 next();
}catch{res.status(403).json({message:'Settings access required'});}}
const configView=row=>({active:row?.active||'No',hasKey:!!row?.keycipher,updatedAt:row?.updatedAt||null});
router.get('/configuration',settingsAccess,async(req,res)=>{try{
 const row=await require('../Models/googletranslationconfigds').findOne({colid:req.userFilter.colid}).select('+keycipher').lean();res.json(configView(row));
}catch{res.status(500).json({message:'Unable to load Google Translation configuration'});}});
router.put('/configuration',settingsAccess,async(req,res)=>{try{
 if(!['Yes','No'].includes(req.body.active))return res.status(400).json({message:'Select an active status'});
 const Config=require('../Models/googletranslationconfigds'),colid=req.userFilter.colid;
 const existing=await Config.findOne({colid}).select('+keycipher').lean();
 const key=typeof req.body.apikey==='string'?req.body.apikey.trim():'';
 if(key&&(key.length<10||key.length>4096||/\s/.test(key)))return res.status(400).json({message:'Enter a valid Google Translation API key'});
 if(req.body.active==='Yes'&&!key&&!existing?.keycipher)return res.status(400).json({message:'Add an API key before activating Google Translation'});
 const update={active:req.body.active,updatedby:req.userFilter.email};if(key)update.keycipher=require('../services/googleTranslationSettings').seal(key,colid);
 const row=await Config.findOneAndUpdate({colid},{$set:update},{upsert:true,new:true,runValidators:true}).select('+keycipher').lean();res.json(configView(row));
}catch{res.status(500).json({message:'Unable to save Google Translation configuration'});}});
module.exports=router;
