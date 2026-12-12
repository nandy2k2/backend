const mongoose=require('mongoose');
const section=new mongoose.Schema({id:String,title:String,questions:[{id:String,question:String}]},{_id:false});
const form=new mongoose.Schema({colid:{type:Number,required:true,index:true},academicyear:{type:String,required:true},feedback:{type:String,required:true},role:{type:String,required:true},active:{type:String,enum:['Yes','No'],default:'Yes'},questionnaires:{Self:[section],Peer:[section],Manager:[section],Reportee:[section],Students:[section]},responses:{type:Number,default:0},revision:{type:Number,default:0},user:String},{timestamps:true});
form.add({lockedDomains:{type:[String],default:[]}});
const response=new mongoose.Schema({colid:{type:Number,required:true},feedbackid:{type:mongoose.Schema.Types.ObjectId,required:true},academicyear:String,feedback:String,role:String,domain:{type:String,enum:require('../services/feedback360').domains},respondentid:{type:mongoose.Schema.Types.ObjectId,required:true},respondent:String,respondentemail:String,targetid:{type:mongoose.Schema.Types.ObjectId,required:true},target:String,targetemail:String,program:String,programcode:String,semester:String,course:String,coursecode:String,answers:[{questionid:String,question:String,section:String,score:{type:Number,min:1,max:5}}],average:Number},{timestamps:true});
response.index({colid:1,feedbackid:1,respondentid:1,targetid:1},{unique:true});
response.index({colid:1,feedbackid:1,domain:1,targetid:1});
module.exports={Form:mongoose.model('feedback360formds',form),Response:mongoose.model('feedback360responseds',response)};
