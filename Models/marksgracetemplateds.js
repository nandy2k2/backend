const mongoose=require('mongoose');
// Gracing template of Marks entry dashboard. A limit left empty (null) is not checked.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true}, name:{type:String,required:true}, namekey:{type:String,required:true}, description:String,
  type:{type:String,enum:['pass','fixed'],default:'pass'}, fixedmarks:{type:Number,default:null}, applyto:{type:String,enum:['both','overall','component'],default:'both'},
  subjectin:{type:String,enum:['marks','percent'],default:'marks'}, maxsubject:{type:Number,required:true}, maxcomponent:{type:Number,default:null}, maxstudent:{type:Number,default:null}, maxsubjects:{type:Number,default:null}, maxfailed:{type:Number,default:null}, minpercent:{type:Number,default:null}, user:String
},{timestamps:true});
schema.index({colid:1,namekey:1},{unique:true});
module.exports=mongoose.models.marksgracetemplateds||mongoose.model('marksgracetemplateds',schema);
