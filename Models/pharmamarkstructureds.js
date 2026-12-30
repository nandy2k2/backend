const mongoose=require('mongoose');
// Marks structure: full marks scaled to a final figure, split across components (E, M, I, V for pharmacy; any names for general).
// Each component has a Regular and an optional Remedial sub-component set; remedial marks may be capped at maxmarks.
const sub=new mongoose.Schema({name:{type:String,required:true,trim:true},fullmarks:{type:Number,required:true},scaledmarks:{type:Number,required:true},questions:{type:Number,required:true}});
const remedial=new mongoose.Schema({maxmarks:{type:Number,default:null},copied:{type:Boolean,default:false},subcomponents:[sub]},{_id:false});
const component=new mongoose.Schema({code:{type:String,required:true,trim:true},name:{type:String,trim:true},fullmarks:{type:Number,default:0},trackpass:{type:Boolean,default:false},passmarks:{type:Number,default:null},subcomponents:[sub],remedial:{type:remedial,default:()=>({})}},{_id:false});
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  kind:{type:String,enum:['pharmacy','general'],default:'pharmacy'},
  name:{type:String,required:true,trim:true},
  description:{type:String,trim:true},
  fullmarks:{type:Number,required:true},
  scaledfullmarks:{type:Number,required:true},
  roundoff:{type:Boolean,default:false},
  // Pass rule: overall pass marks are out of scaledfullmarks. failany = fail when failed overall or in any component with pass marks.
  trackpass:{type:Boolean,default:false},
  passmarks:{type:Number,default:null},
  failany:{type:Boolean,default:false},
  rulesat:Date,
  components:[component],
  status:{type:String,default:'Active'},
  user:String
},{timestamps:true});
schema.index({colid:1,name:1},{unique:true,collation:{locale:'en',strength:2}});
module.exports=mongoose.models.pharmamarkstructureds||mongoose.model('pharmamarkstructureds',schema);
