const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken'),crypto=require('crypto');
const Syllabus=require('../Models/syllabusds'),Course=require('../Models/regulationcoursemapds'),Program=require('../Models/mprograms'),Regulation=require('../Models/regulationmasterds'),Semester=require('../Models/semestermasterds'),User=require('../Models/user'),Menu=require('../Models/menuaccessds');
const types=['Theory','Practical','Tutorial','Non Lecture','Experiential Learning','Modular Assessment','Synopsis','Dissertation'];
const text=value=>typeof value==='string'?value.trim():value==null?'':String(value).trim();
const wrap=fn=>async(req,res)=>{try{
 let identity;try{identity=jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.sendStatus(401);}
 const a=await User.findOne({colid:Number(identity.colid),email:identity.user}).select('role colid email').lean();
 if(!a||/^student$/i.test(a.role))return res.sendStatus(403);
 if(!/^all$/i.test(a.role)&&!await Menu.exists({colid:a.colid,role:a.role,path:'/syllabus-ayurveda',access:'Allow'})&&!await require('../services/additionalAccess').hasPage(a,'/syllabus-ayurveda'))return res.sendStatus(403);
 await fn(req,res,a);
}catch(e){res.status(400).json({message:e.message});}};
router.get('/options',wrap(async(req,res,a)=>{
 const q={colid:a.colid};for(const field of ['academicyear','regulation','programcode','semester'])if(text(req.query[field]))q[field]=text(req.query[field]);
 const [years,courseYears,regulations,programs,semesters,courses]=await Promise.all([
  Program.distinct('year',{colid:a.colid}),Course.distinct('academicyear',{colid:a.colid}),Regulation.find({colid:a.colid}).select('regulation').lean(),
  Program.find({colid:a.colid,...(q.academicyear?{year:q.academicyear}:{})}).select('program programcode').sort({program:1}).lean(),
  Semester.find({colid:a.colid,status:{$ne:'Inactive'}}).select('semester').lean(),
  q.academicyear&&q.regulation&&q.programcode&&q.semester?Course.find(q).sort({course:1}).lean():[]
 ]);res.json({years:[...new Set([...years,...courseYears].filter(Boolean))].sort(),regulations:[...new Set(regulations.map(row=>row.regulation).filter(Boolean))],programs,semesters:[...new Set(semesters.map(row=>row.semester).filter(Boolean))],courses,types});
}));
function groups(rows){const map=new Map();for(const row of rows){if(!map.has(row.ayurvedagroupid))map.set(row.ayurvedagroupid,{...row,_id:row.ayurvedagroupid,contents:[]});map.get(row.ayurvedagroupid).contents.push({chaptercontentslno:row.chaptercontentslno,chaptercontent:row.chaptercontent||row.syllabus});}return [...map.values()].map(row=>({...row,contents:row.contents.sort((a,b)=>a.chaptercontentslno.localeCompare(b.chaptercontentslno,undefined,{numeric:true}))}));}
router.get('/',wrap(async(req,res,a)=>res.json(groups(await Syllabus.find({colid:a.colid,ayurvedagroupid:{$type:'string',$ne:''}}).sort({updatedAt:-1}).lean()))));
async function save(body,a){
 const q={colid:a.colid};for(const field of ['academicyear','regulation','programcode','semester','coursecode']){q[field]=text(body[field]);if(!q[field])throw Error('Select academic year, regulation, program, Year/Sem and course');}
 if(!mongoose.isValidObjectId(body.courseid))throw Error('Select a course');
 const course=await Course.findOne({...q,_id:body.courseid}).lean();if(!course)throw Error('Select a matching course from regulation course map');
 if(!await Semester.exists({colid:a.colid,semester:q.semester,status:{$ne:'Inactive'}}))throw Error('Select Year/Sem from Semester master');
 if(!types.includes(body.coursetype)||!text(body.unit)||!text(body.module))throw Error('Select course type and enter unit and module');
 const numeric={};for(const field of ['coveragepercentage','lhweightage','nlhweightage']){numeric[field]=Number(body[field]??0);if(!Number.isFinite(numeric[field])||numeric[field]<0||(field==='coveragepercentage'&&numeric[field]>100))throw Error('Enter non-negative weightages and coverage between 0 and 100');}
 if(![1,2,3].includes(Number(body.term)))throw Error('Select term 1, 2 or 3');
 if(!Array.isArray(body.contents)||!body.contents.length||body.contents.length>500)throw Error('Add between 1 and 500 chapter-content rows');
 const contents=body.contents.map(row=>({chaptercontentslno:text(row.chaptercontentslno),chaptercontent:text(row.chaptercontent)}));
 if(contents.some(row=>!row.chaptercontentslno||!row.chaptercontent)||new Set(contents.map(row=>row.chaptercontentslno)).size!==contents.length)throw Error('Each row needs a unique serial number and chapter content');
 const groupid=body.id?text(body.id):crypto.randomUUID();
 if(body.id&&!await Syllabus.exists({colid:a.colid,ayurvedagroupid:groupid}))throw Error('Syllabus group not found');
 const common={...q,ayurvedacourseid:String(course._id),program:course.program,course:course.course,type:course.type||'Major',subject:course.subject||course.course,coursetype:body.coursetype,unit:text(body.unit),module:text(body.module),referencebook:text(body.referencebook),...numeric,term:Number(body.term),ayurvedagroupid:groupid,user:a.email};
 const session=await mongoose.startSession();try{await session.withTransaction(async()=>{
  await Syllabus.deleteMany({colid:a.colid,ayurvedagroupid:groupid},{session});
  await Syllabus.insertMany(contents.map(row=>({...common,...row,syllabus:row.chaptercontent})),{session});
 });}finally{await session.endSession();}
 return {...common,_id:groupid,contents,courseid:String(course._id)};
}
router.post('/save',wrap(async(req,res,a)=>res.json(await save(req.body,a))));
router.post('/delete',wrap(async(req,res,a)=>{if(!Array.isArray(req.body.ids)||!req.body.ids.length||req.body.ids.some(id=>typeof id!=='string'))throw Error('Select syllabus groups');await Syllabus.deleteMany({colid:a.colid,ayurvedagroupid:{$in:req.body.ids}});res.json({message:'Syllabus deleted'});}));
router.post('/bulk',wrap(async(req,res,a)=>{
 if(!Array.isArray(req.body.rows)||req.body.rows.length>2000)throw Error('Upload up to 2000 rows');
 const map=new Map();for(const row of req.body.rows){const key=JSON.stringify(['academicyear','regulation','programcode','semester','coursecode','unit','module','coursetype','referencebook','coveragepercentage','term','lhweightage','nlhweightage'].map(field=>text(row[field])));if(!map.has(key))map.set(key,{...row,contents:[]});map.get(key).contents.push({chaptercontentslno:row.chaptercontentslno,chaptercontent:row.chaptercontent});}
 let saved=0;const errors=[];for(const group of map.values()){try{const course=await Course.findOne({colid:a.colid,academicyear:text(group.academicyear),regulation:text(group.regulation),programcode:text(group.programcode),semester:text(group.semester),coursecode:text(group.coursecode)}).select('_id').lean();await save({...group,id:undefined,courseid:course?._id?.toString()},a);saved++;}catch(e){errors.push(`${group.coursecode} / ${group.module}: ${e.message}`);}}res.json({saved,errors});
}));
module.exports=router;
