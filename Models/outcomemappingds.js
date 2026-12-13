const mongoose=require('mongoose'),{Schema}=mongoose;
const statement=new Schema({colid:{type:Number,required:true},kind:{type:String,enum:['vision','mission'],required:true},institution:String,title:{type:String,required:true},statement:{type:String,required:true},status:{type:String,enum:['Active','Inactive'],default:'Active'},revision:{type:Number,default:0},createdby:String,updatedby:String},{timestamps:true});
statement.index({colid:1,kind:1,institution:1,title:1},{unique:true});
const context={colid:{type:Number,required:true},kind:{type:String,enum:['PO','PEO','PSO'],required:true},academicyear:{type:String,required:true},regulation:{type:String,required:true},program:String,programcode:{type:String,required:true},semester:{type:String,required:true},course:String,coursecode:{type:String,required:true}};
const cell=new Schema({coid:{type:String,required:true},targetid:{type:String,required:true},value:{type:Number,required:true,min:0}},{_id:false});
const mapping=new Schema({...context,cells:[cell],revision:{type:Number,default:1},sourcehash:String,updatedby:String,rowsnapshot:Schema.Types.Mixed,targetsnapshot:Schema.Types.Mixed},{timestamps:true});
mapping.index({colid:1,kind:1,academicyear:1,regulation:1,programcode:1,semester:1,coursecode:1},{unique:true});
module.exports={Statement:mongoose.model('universitystatementds',statement),Mapping:mongoose.model('courseoutcomemappingds',mapping)};
