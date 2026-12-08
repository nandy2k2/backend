const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},centername:{type:String,required:true,trim:true},centercode:{type:String,required:true,trim:true},description:{type:String,trim:true},institution:{type:String,required:true,trim:true},active:{type:String,enum:['Yes','No'],default:'Yes'},user:String},{timestamps:true});
schema.index({colid:1,centercode:1},{unique:true});
module.exports=mongoose.models.examinationcenterds||mongoose.model('examinationcenterds',schema);
