const mongoose=require('mongoose');
// Course to marks-structure mapping. One structure per course per academic year, regulation and semester.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  structureid:{type:mongoose.Schema.Types.ObjectId,required:true,index:true},
  academicyear:{type:String,required:true,trim:true},
  regulation:{type:String,required:true,trim:true},
  program:String,
  programcode:{type:String,required:true,trim:true},
  semester:{type:String,required:true,trim:true},
  course:String,
  coursecode:{type:String,required:true,trim:true},
  user:String
},{timestamps:true});
schema.index({colid:1,academicyear:1,regulation:1,programcode:1,semester:1,coursecode:1},{unique:true});
module.exports=mongoose.models.pharmamarkcoursemapds||mongoose.model('pharmamarkcoursemapds',schema);
