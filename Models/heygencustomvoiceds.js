const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 colid:{type:Number,required:true},fingerprint:{type:String,required:true},requestkey:String,
 name:String,language:String,similarity:String,removeNoise:Boolean,filename:String,size:Number,
 assetid:String,voiceid:String,status:{type:String,default:'Ready'},preview:String,error:String,
 createdby:String,consentat:Date,startedAt:Date,checkedAt:Date
},{timestamps:true});
schema.index({colid:1,fingerprint:1},{unique:true});
module.exports=mongoose.model('heygencustomvoiceds',schema);
