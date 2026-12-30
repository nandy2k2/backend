const mongoose=require('mongoose');
// The grading and gracing template of each course in one academic year.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, academicyear:{type:String,required:true}, coursekey:{type:String,required:true}, kind:{type:String,enum:['grading','gracing'],required:true}, templateid:{type:mongoose.Schema.Types.ObjectId,required:true},
  regulation:String, program:String, programcode:String, semester:String, course:String, coursecode:String, user:String
},{timestamps:true});
schema.index({colid:1,academicyear:1,coursekey:1,kind:1},{unique:true}); schema.index({colid:1,templateid:1});
module.exports=mongoose.models.marksrulemapds||mongoose.model('marksrulemapds',schema);
