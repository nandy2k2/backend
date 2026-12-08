const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},actor:String,selection:{academicyear:String,exam:String,examcode:String,program:String,programcode:String,course:String,coursecode:String},newcourse:String,newcoursecode:String,matched:Number,modified:Number},{timestamps:true});
schema.add({operation:String,courses:[{course:String,coursecode:String}],classificationfields:[String],classificationvalue:String});
schema.index({colid:1,createdAt:-1});
module.exports=mongoose.models.examrollcoursechangeauditds||mongoose.model('examrollcoursechangeauditds',schema);
