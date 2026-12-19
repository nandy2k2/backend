const mongoose=require('mongoose');
// Pharmacy marks structure: full marks scaled to a final figure, split across components E, M, I and V.
const sub=new mongoose.Schema({name:{type:String,required:true,trim:true},fullmarks:{type:Number,required:true},scaledmarks:{type:Number,required:true},questions:{type:Number,required:true}});
const component=new mongoose.Schema({code:{type:String,enum:['E','M','I','V'],required:true},name:{type:String,trim:true},fullmarks:{type:Number,default:0},subcomponents:[sub]},{_id:false});
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  name:{type:String,required:true,trim:true},
  description:{type:String,trim:true},
  fullmarks:{type:Number,required:true},
  scaledfullmarks:{type:Number,required:true},
  roundoff:{type:Boolean,default:false},
  components:[component],
  status:{type:String,default:'Active'},
  user:String
},{timestamps:true});
schema.index({colid:1,name:1},{unique:true,collation:{locale:'en',strength:2}});
module.exports=mongoose.models.pharmamarkstructureds||mongoose.model('pharmamarkstructureds',schema);
