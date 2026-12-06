const mongoose=require('mongoose'),Roll=require('../Models/conductexamrollds'),Assignment=require('../Models/conductexamscanningassignmentds');
const clean=value=>String(value || '').trim();
function answerbookScope(colid,input){
  const query={colid:Number(colid)};
  if(!Number.isSafeInteger(query.colid)||query.colid<=0)throw Error('Institution is required');
  for(const field of ['academicyear','examcode','programcode','coursecode']){if(!clean(input[field]))throw Error('Select academic year, exam, program and course');query[field]=clean(input[field]);}
  return query;
}
function answerbookLookup(colid,input){
  const query=answerbookScope(colid,input);
  if(clean(input.shortbarcode))query.shortbarcode=clean(input.shortbarcode).toUpperCase();
  if(clean(input.regno))query.regno=clean(input.regno);
  if(clean(input.mongodbid)){if(!/^[a-f\d]{24}$/i.test(clean(input.mongodbid)))throw Error('MongoDB ID must contain 24 hexadecimal characters');query._id=clean(input.mongodbid);}
  if(!query.shortbarcode&&!query.regno&&!query._id)throw Error('Enter or scan a shortcode, regno or MongoDB ID');
  return query;
}
function answerbookUrl(value){
  const link=clean(value);let url;
  try{url=new URL(link);}catch(error){throw Error('Enter a valid HTTP or HTTPS answerbook link');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||link.length>4096)throw Error('Enter a valid HTTP or HTTPS answerbook link');
  return link;
}
async function saveAnswerbook(actor,body){
  const scope=answerbookScope(actor.colid,body),id=clean(body.id),link=answerbookUrl(body.answerbooklink);
  if(!/^[a-f\d]{24}$/i.test(id))throw Error('Select a valid examroll entry');
  if(typeof body.expectedLink!=='string')throw Error('Reload the entry before saving');
  const previous=body.expectedLink,session=await mongoose.startSession();let row;
  try{
    await session.withTransaction(async()=>{
      const match={...scope,_id:id,...(previous?{answerbooklink:previous}:{$or:[{answerbooklink:''},{answerbooklink:null},{answerbooklink:{$exists:false}}]})};
      const date=new Date(),update={$set:{answerbooklink:link,user:actor.email}};
      if(link!==previous)update.$push={answerbookhistory:{oldlink:previous,newlink:link,updatedby:actor.email,updatedat:date}};
      row=await Roll.findOneAndUpdate(match,update,{new:true,runValidators:true,session}).lean();
      if(!row)throw Object.assign(Error('Entry changed or no longer matches your selection. Reload it before saving.'),{statusCode:409});
      await Assignment.updateMany({colid:actor.colid,examrollid:row._id},{$set:{answerbooklink:link,status:'Completed',uploadedby:actor.email,uploadeddate:date}},{session});
    });
    return row;
  }finally{await session.endSession();}
}
module.exports={answerbookScope,answerbookLookup,answerbookUrl,saveAnswerbook};
