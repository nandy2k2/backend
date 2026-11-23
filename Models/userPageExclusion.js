const mongoose=require('mongoose');
const schema=new mongoose.Schema({colid:{type:Number,required:true},userid:{type:mongoose.Schema.Types.ObjectId,required:true},role:{type:String,required:true},denied:[String],updatedby:String},{timestamps:true});
schema.index({colid:1,userid:1,role:1},{unique:true});
module.exports=mongoose.model('userpageexclusion',schema);
