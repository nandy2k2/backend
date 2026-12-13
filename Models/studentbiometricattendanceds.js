const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid:{type:Number,required:true},userid:{type:mongoose.Schema.Types.ObjectId,required:true},
  biometricid:{type:String,required:true},academicyear:{type:String,required:true},date:{type:String,required:true},
  name:String,email:String,regno:String,institution:String,regulation:String,program:String,programcode:String,semester:String,section:String,
  attendance:{type:Number,enum:[0,1],required:true},intime:String,outtime:String,updatedby:String,revision:{type:Number,default:1},
  history:[{at:Date,actor:String,before:mongoose.Schema.Types.Mixed}]
},{timestamps:true});
schema.index({colid:1,userid:1,date:1},{unique:true});
schema.index({colid:1,academicyear:1,date:1});
module.exports=mongoose.model('studentbiometricattendanceds',schema);
