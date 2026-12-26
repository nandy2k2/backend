const mongoose=require('mongoose');
// How the marks of several examiners become one mark, for each course of an exam.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, academicyear:{type:String,required:true}, examcode:{type:String,required:true}, programcode:{type:String,required:true}, coursecode:{type:String,required:true}, mode:{type:String,default:'Regular'},
  method:{type:String,default:'average'}, finalmethod:{type:String,default:'average'}, limittype:{type:String,enum:['marks','percent'],default:'marks'}, limit:{type:Number,default:null}, rounding:{type:String,default:'none'},
  accepted:[String], user:String
},{timestamps:true});
schema.index({colid:1,academicyear:1,examcode:1,programcode:1,coursecode:1,mode:1},{unique:true});
module.exports=mongoose.models.marksprocessruleds||mongoose.model('marksprocessruleds',schema);
