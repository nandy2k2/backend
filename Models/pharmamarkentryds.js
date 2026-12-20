const mongoose=require('mongoose');
// Question-wise marks with their total, one row per student per sub-component per course and exam.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  academicyear:{type:String,required:true},
  regulation:String,
  program:String,
  programcode:{type:String,required:true},
  semester:String,
  course:String,
  coursecode:{type:String,required:true},
  exam:String,
  examcode:{type:String,required:true},
  structureid:{type:mongoose.Schema.Types.ObjectId,required:true},
  componentcode:{type:String,required:true},
  mode:{type:String,default:'Regular'},
  subcomponentid:{type:String,required:true},
  subcomponent:String,
  regno:{type:String,required:true},
  student:String,
  questions:[{type:Number,default:null}],
  total:{type:Number,required:true},
  fullmarks:Number,
  assignmentid:mongoose.Schema.Types.ObjectId,
  user:String
},{timestamps:true});
schema.index({colid:1,academicyear:1,examcode:1,programcode:1,coursecode:1,subcomponentid:1,regno:1},{unique:true});
module.exports=mongoose.models.pharmamarkentryds||mongoose.model('pharmamarkentryds',schema);
