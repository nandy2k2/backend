const mongoose=require('mongoose');
// Grading template of Marks entry dashboard: each grade starts at a percentage and runs up to the next one.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, name:{type:String,required:true}, namekey:{type:String,required:true}, description:String, standard:{type:String,enum:['UGC','Custom'],default:'Custom'},
  bands:[{_id:false,grade:String,from:Number,point:Number,meaning:String,pass:Boolean}], absentgrade:String, roundpercent:{type:Boolean,default:false}, user:String
},{timestamps:true});
schema.index({colid:1,namekey:1},{unique:true});
module.exports=mongoose.models.marksgradeschemeds||mongoose.model('marksgradeschemeds',schema);
