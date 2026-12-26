const mongoose=require('mongoose');
// Marks-entry assignment: one course, one component and its chosen sub-components, for one user, exam and date window.
const schema=new mongoose.Schema({
  colid:{type:Number,required:true,index:true},
  academicyear:{type:String,required:true},
  regulation:{type:String,required:true},
  program:String,
  programcode:{type:String,required:true},
  semester:{type:String,required:true},
  course:String,
  coursecode:{type:String,required:true},
  structureid:{type:mongoose.Schema.Types.ObjectId,required:true},
  componentcode:{type:String,required:true},
  mode:{type:String,enum:['Regular','Remedial'],default:'Regular'},
  kind:{type:String,enum:['pharmacy','general'],default:'pharmacy'},
  subcomponentids:[String],
  useremail:{type:String,required:true,lowercase:true,trim:true},
  username:String,
  startdate:{type:String,required:true},
  enddate:{type:String,required:true},
  exam:String,
  examcode:{type:String,required:true},
  // Set only when a component has several examiners: 1, 2, 3… Their marks are then kept apart in marksexaminerentryds.
  examinerno:{type:Number,default:null}, purpose:{type:String,enum:['','Deviation'],default:''}, regnos:{type:[String],default:undefined},
  reassigned:{type:[{_id:false,from:String,fromname:String,to:String,toname:String,marks:String,reason:String,by:String,at:Date}],default:undefined},
  status:{type:String,default:'Active'},
  user:String
},{timestamps:true});
schema.index({colid:1,useremail:1,status:1});
schema.index({colid:1,academicyear:1,examcode:1});
module.exports=mongoose.models.pharmamarkassignds||mongoose.model('pharmamarkassignds',schema);
