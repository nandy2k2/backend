const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true},owner:{type:String,required:true},messageid:{type:String,required:true},
 requestkey:String,status:{type:String,enum:['Ready','Preparing','Processing','Completed','Failed'],default:'Ready'},
 script:String,photo:String,voiceid:String,model:String,audiourl:String,videoid:String,url:String,error:String,
 consentat:Date,startedAt:Date,checkedAt:Date
},{timestamps:true});
schema.index({colid:1,owner:1,messageid:1},{unique:true});
module.exports=mongoose.model('nepheygenvideods',schema);
