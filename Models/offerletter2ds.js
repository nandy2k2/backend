const mongoose=require('mongoose');
const password=new mongoose.Schema({colid:{type:Number,required:true},passwordhash:{type:String,required:true,select:false},salt:{type:String,required:true,select:false},revision:{type:Number,default:1},active:{type:String,enum:['Yes','No'],default:'Yes'},user:String},{timestamps:true});
password.index({colid:1,active:1},{unique:true,partialFilterExpression:{active:'Yes'}});
const template=new mongoose.Schema({colid:{type:Number,required:true},templateid:{type:String,required:true},templatename:{type:String,required:true},jobrole:String,description:String,htmlcontent:String,status:{type:String,enum:['Active','Inactive'],default:'Active'},sourcefile:String,sourcehash:String,user:String},{timestamps:true});
template.index({colid:1,templateid:1},{unique:true});
const seed=new mongoose.Schema({colid:{type:Number,required:true,unique:true},version:String},{timestamps:true});
module.exports={Password:mongoose.models.pageaccesspasswordds||mongoose.model('pageaccesspasswordds',password),Template:mongoose.models.recruitmentoffertemplate2ds||mongoose.model('recruitmentoffertemplate2ds',template),Seed:mongoose.models.offerletter2seedds||mongoose.model('offerletter2seedds',seed)};
