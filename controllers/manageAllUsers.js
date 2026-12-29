const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Menu=require('../Models/menuaccessds');
const Exclusion=require('../Models/userPageExclusion');
const umd=require('../services/userManagementDashboard'),masters=require('../services/studentMasters'),StudentMenu=require('../Models/studentcustommenuds'),MProgram=require('../Models/mprograms'),Institution=require('../Models/institutions');
const Role=mongoose.models.usermanagementrole||mongoose.model('usermanagementrole',new mongoose.Schema({colid:{type:Number,required:true},name:{type:String,required:true},description:String},{timestamps:true}));
Role.schema.index({colid:1,name:1},{unique:true});
const text=v=>typeof v==='string'?v.trim():'';
const exact=v=>new RegExp('^'+text(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
const paths={manage:'/manage-all-users',access:'/manage-access',roles:'/role-master',users:'/mbuser',users2:'/non-student-user-2',menu2:'/menu-access-control-2',umd:'/user-management-dashboard'};
const auth=(pages,fn)=>async(req,res)=>{try{
 let identity;try{identity=jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.sendStatus(401);}
 if(!identity.user||!Number(identity.colid))return res.sendStatus(401);
 if(req.query?.sessioncolid!==undefined&&Number(req.query.sessioncolid)!==Number(identity.colid))return res.status(403).json({message:'Your account session belongs to a different colid. Please log out and log in again.'});
 const a=await User.findOne({colid:Number(identity.colid),email:exact(identity.user)}).select('colid name email role').lean();
 if(!a||/^Student$/i.test(a.role))return res.sendStatus(403);
 if(Number(a.colid)!==Number(identity.colid))return res.sendStatus(403);
 if(!/^(All|Sysadmin)$/i.test(a.role)){let allowed=false;for(const page of [].concat(pages))if(await Menu.exists({colid:a.colid,role:a.role,path:paths[page],access:'Allow'})||await require('../services/additionalAccess').hasPage(a,paths[page])){allowed=true;break;}if(!allowed)return res.sendStatus(403);}
 res.set('Cache-Control','no-store');await fn(req,res,a);
}catch(e){res.status(e.code===11000?409:400).json({message:e.code===11000?'This role already exists':e.message});}};
const selected=value=>{if(!Array.isArray(value)||!value.length||value.length>1000||value.some(id=>!mongoose.isValidObjectId(id)))throw Error('Select valid records');return [...new Set(value)];};
const roleName=value=>{const role=text(value);if(!role||role.length>100||/^Student$/i.test(role))throw Error('Select a non-student role');return role;};
async function roles(colid){
 if(!await Role.exists({colid})){
  const names=[...new Set(['Sysadmin','Admin','Faculty','HOD','REGISTRAR','ACCOUNTS','MANAGEMENT','HOI',...await User.distinct('role',{colid}),...await Menu.distinct('role',{colid})].filter(name=>text(name)&&!/^Student$/i.test(name)))];
  await Role.bulkWrite(names.map(name=>({updateOne:{filter:{colid,name},update:{$setOnInsert:{colid,name,description:''}},upsert:true}})));
 }
 if(!await Role.exists({colid,name:/^Sysadmin$/i}))await Role.bulkWrite([{updateOne:{filter:{colid,name:'Sysadmin'},update:{$setOnInsert:{colid,name:'Sysadmin',description:'Full menu access by default'}},upsert:true}}]);
 return Role.find({colid}).sort({name:1}).lean();
}
router.get('/roles',auth(['manage','roles','users','users2','menu2','umd'],async(req,res,a)=>res.json(await roles(a.colid))));
const menu2Role = value => { const role=text(value);if(!role||role.length>100)throw Error('Select a valid role');return role; };
const menu2UserFields = ['name','phone','password','designation','department','institution','address','city','state','country','pincode','gender','dob','biometricid','regno','rollno','academicyear','regulation','program','programcode','semester','section','admissionyear','status'];
const menu2UserProjection = ['email','role',...menu2UserFields].join(' ');
router.get('/menu2/users',auth('menu2',async(req,res,a)=>{
 res.json(await User.find({colid:a.colid,role:exact(menu2Role(req.query.role))}).select(menu2UserProjection).sort({name:1,_id:1}).lean());
}));
router.post('/menu2/users/update',auth('menu2',async(req,res,a)=>{
 const changes=req.body.changes;
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length)throw Error('No changed user details to save');
 if(Object.keys(changes).some(field=>!menu2UserFields.includes(field)))throw Error('Email, role and account identity cannot be changed here');
 const update={};
 for(const [field,value] of Object.entries(changes)){
  if(field==='status'){if(value===''||value==null||!Number.isFinite(Number(value)))throw Error('Enter a valid numeric status');update.status=Number(value);}
  else if(field==='dob'){
   if(value==='')update.dob=null;
   else{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value)))throw Error('Enter a valid date of birth');update.dob=new Date(value);}
  }else{
   if(typeof value!=='string'||value.length>(field==='password'?256:4000))throw Error('Enter valid user details');
   if(['name','phone','password'].includes(field)&&!value.trim())throw Error(`${field} cannot be empty`);
   update[field]=field==='password'?value:value.trim();
  }
 }
 const row=await User.findOneAndUpdate({_id:req.body.id,colid:a.colid,role:exact(menu2Role(req.body.role))},{$set:update},{new:true,runValidators:true}).select(menu2UserProjection).lean();
 if(!row)return res.status(404).json({message:'User not found for the selected role'});
 res.json(row);
}));
router.get('/menu2/roles',auth(['menu2','umd'],async(req,res,a)=>res.json([...new Set([...(await roles(a.colid)).map(row=>row.name),...await User.distinct('role',{colid:a.colid}),...await Menu.distinct('role',{colid:a.colid})])].filter(Boolean).sort())));
router.get('/menu2',auth(['menu2','umd'],async(req,res,a)=>{
 const role=menu2Role(req.query.role);
 res.json(await Menu.find({colid:a.colid,role:exact(role)}).select('role menugroup groupname title path access displaytitle groupdisplaytitle configured2 order grouporder').sort({updatedAt:1}).lean());
}));
router.post('/menu2',auth(['menu2','umd'],async(req,res,a)=>{
 const role=menu2Role(req.body.role),pages=req.body.pages;
 if(umd.appControlled(role))throw Error(`${role} access is controlled by the app and cannot be changed`);
 if(umd.isStudent(role))throw Error('Student access is managed per academic year and program in Student menu management');
 if(!Array.isArray(pages)||!pages.length||pages.length>5000)throw Error('Select valid menu pages');
 const seen=new Set();
 const operations=pages.map(page=>{
  if(!text(page.menugroup)||!text(page.title)||!/^\/(?!\/)[^\s\\]*$/.test(text(page.path))||!['Allow','Deny'].includes(page.access)||seen.has(page.path))throw Error('Menu pages must be valid and unique');
  seen.add(page.path);
  for(const key of ['displaytitle','groupdisplaytitle','groupname'])if(text(page[key]).length>200)throw Error('Display names cannot exceed 200 characters');
  const allowed=page.access==='Allow';
  const hasOrder=Object.prototype.hasOwnProperty.call(page,'grouporder'),blankOrder=page.grouporder==null||String(page.grouporder).trim()==='';
  if(hasOrder&&!blankOrder&&!Number.isFinite(Number(page.grouporder)))throw Error('Group order must be a valid number');
  const orderUpdate=!allowed||(hasOrder&&blankOrder)?{$unset:{grouporder:1}}:{};
  return {updateMany:{filter:{colid:a.colid,role:exact(role),path:page.path},update:{...orderUpdate,$set:{colid:a.colid,role,menugroup:text(page.menugroup),groupname:allowed?(text(page.groupname)||text(page.menugroup)):text(page.menugroup),title:text(page.title),path:text(page.path),access:page.access,displaytitle:allowed?text(page.displaytitle):'',groupdisplaytitle:allowed?text(page.groupdisplaytitle):'',...(allowed&&hasOrder&&!blankOrder?{grouporder:Number(page.grouporder)}:{}),configured2:true,user:a.email}},upsert:true}};
 });
 await Menu.bulkWrite(operations,{ordered:false});res.json({message:'Role menu access and display titles saved'});
}));
router.get('/role-options',auth(['manage','access'],async(req,res,a)=>res.json([...new Set([...(await roles(a.colid)).map(row=>row.name),...await User.distinct('role',{colid:a.colid})])].filter(name=>text(name)&&!/^Student$/i.test(name)).sort())));
router.post('/roles',auth(['roles','umd'],async(req,res,a)=>{
 const name=roleName(req.body.name);if(umd.reserved(name))throw Error(`${name} is a built-in role and cannot be added`);const description=text(req.body.description).slice(0,3000);
 if(await Role.exists({colid:a.colid,name:exact(name),...(req.body.id?{_id:{$ne:req.body.id}}:{})}))throw Error('This role already exists');
 if(req.body.id){
  const old=await Role.findOne({_id:req.body.id,colid:a.colid}).lean();if(!old)throw Error('Role not found');
  if(old.name!==name&&(await User.exists({colid:a.colid,role:old.name})||await Menu.exists({colid:a.colid,role:old.name})))throw Error('An assigned role cannot be renamed');
  await Role.updateOne({_id:old._id,colid:a.colid},{$set:{name,description}});
 }else await Role.create({colid:a.colid,name,description});
 res.json({message:'Role saved'});
}));
router.post('/roles/delete',auth('roles',async(req,res,a)=>{
 const ids=selected(req.body.ids),rows=await Role.find({colid:a.colid,_id:{$in:ids}}).lean(),names=rows.map(row=>row.name);
 if(await User.exists({colid:a.colid,role:{$in:names}})||await Menu.exists({colid:a.colid,role:{$in:names}}))throw Error('Roles in use by users or menu access cannot be deleted');
 await Role.deleteMany({colid:a.colid,_id:{$in:ids}});res.json({message:'Roles deleted'});
}));
router.get('/users',auth('manage',async(req,res,a)=>res.json(await User.find({colid:a.colid,role:roleName(req.query.role)}).select('name email password status').sort({name:1,_id:1}).lean())));
router.post('/users/update',auth('manage',async(req,res,a)=>{
 const field=req.body.field,changes={};
 if(field==='password'){if(typeof req.body.value!=='string'||!req.body.value.trim()||req.body.value.length>256)throw Error('Enter a password between 1 and 256 characters');changes.password=req.body.value;}
 else if(field==='status'){if(req.body.value===''||req.body.value==null||!Number.isFinite(Number(req.body.value)))throw Error('Enter a valid numeric status');changes.status=Number(req.body.value);}
 else throw Error('Only password and status can be changed here');
 const row=await User.findOneAndUpdate({_id:req.body.id,colid:a.colid,role:roleName(req.body.role)},{$set:changes},{new:true,runValidators:true}).select('name email password status').lean();
 if(!row)throw Error('User not found for this role');res.json(row);
}));
router.get('/menu',auth('manage',async(req,res,a)=>res.json(await Menu.find({colid:a.colid,role:roleName(req.query.role)}).sort({order:1,menugroup:1,title:1}).lean())));
router.post('/menu',auth('manage',async(req,res,a)=>{
 const role=roleName(req.body.role),pages=req.body.pages;
 if(!Array.isArray(pages)||!pages.length||pages.length>2000)throw Error('Select pages');
 const operations=pages.map(page=>{
  if(!text(page.group)||!text(page.title)||!/^\/(?!\/)[\w\-/]*$/.test(text(page.path)))throw Error('Select valid menu groups and pages');
  return {updateOne:{filter:{colid:a.colid,role,path:page.path},update:{$set:{menugroup:page.group,groupname:page.group,title:page.title,path:page.path,role,colid:a.colid,access:'Allow',user:a.email}},upsert:true}};
 });await Menu.bulkWrite(operations);res.json({message:'Menu access saved'});
}));
router.post('/menu/update',auth('manage',async(req,res,a)=>{
 const b=req.body;if(!['Allow','Deny'].includes(b.access)||!text(b.title)||!text(b.groupname))throw Error('Enter display group, title and access');
 const fields={access:b.access,title:text(b.title),groupname:text(b.groupname),user:a.email};
 const update={$set:fields};if(b.order===''||b.order==null)update.$unset={order:1};else{if(!Number.isFinite(Number(b.order)))throw Error('Enter a valid order');fields.order=Number(b.order);}
 const row=await Menu.findOneAndUpdate({_id:b.id,colid:a.colid,role:roleName(b.role)},update,{new:true,runValidators:true});if(!row)throw Error('Menu rule not found');res.json({message:'Menu rule saved'});
}));
router.post('/menu/delete',auth('manage',async(req,res,a)=>{await Menu.deleteMany({colid:a.colid,role:roleName(req.body.role),_id:{$in:selected(req.body.ids)}});res.json({message:'Menu rules deleted'});}));
router.post('/menu/tree',auth('manage',async(req,res,a)=>{
 const role=roleName(req.body.role),pages=req.body.pages;
 if(!Array.isArray(pages)||pages.length>3000||pages.some(p=>!text(p.group)||!text(p.title)||!/^\/(?!\/)[\w\-/]*$/.test(text(p.path))))throw Error('Select valid pages');
 const session=await mongoose.startSession();try{await session.withTransaction(async()=>{
  await Menu.updateMany({colid:a.colid,role,path:{$nin:pages.map(p=>p.path)}},{$set:{access:'Deny'}},{session});
  if(pages.length)await Menu.bulkWrite(pages.map(p=>({updateOne:{filter:{colid:a.colid,role,path:p.path},update:{$set:{menugroup:p.group,groupname:p.group,title:p.title,path:p.path,access:'Allow',user:a.email}},upsert:true}})),{session});
 });}finally{await session.endSession();}res.json({message:'Role access updated'});
}));
const institutionFilter=input=>{if(typeof input.institution!=='string')throw Error('Select an institution');const value=text(input.institution);const escaped=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return value?{institution:new RegExp('^\\s*'+escaped+'\\s*$','i')}:{$or:[{institution:null},{institution:/^\s*$/}]};};
router.get('/access-institutions',auth('access',async(req,res,a)=>{
 const values=await User.distinct('institution',{colid:a.colid});
 const unique=new Map([['','']]);for(const value of values){const name=text(value);if(!unique.has(name.toLowerCase()))unique.set(name.toLowerCase(),name);}res.json([...unique.values()].sort());
}));
router.get('/access-roles',auth('access',async(req,res,a)=>res.json((await User.distinct('role',{colid:a.colid,...institutionFilter(req.query)})).filter(role=>text(role)&&!/^Student$/i.test(role)).sort())));
router.get('/access-users',auth('access',async(req,res,a)=>res.json(await User.find({colid:a.colid,...institutionFilter(req.query),role:roleName(req.query.role)}).select('name email').sort({name:1}).lean())));
async function targetUser(a,input){const role=roleName(input.role);if(!mongoose.isValidObjectId(input.userid))throw Error('Select a user');const user=await User.findOne({_id:input.userid,colid:a.colid,role}).select('name email role').lean();if(!user)throw Error('User does not match the selected role');return user;}
async function roleAccess(colid,role){
 const rows=await Menu.find({colid,role:{$in:[exact(role),/^all$/i]}}).lean();
 const denied=new Set(rows.filter(row=>text(row.access).toLowerCase()==='deny').map(row=>text(row.path).toLowerCase()));
 const rules=new Map();for(const row of rows.filter(row=>text(row.role).toLowerCase()==='all').concat(rows.filter(row=>text(row.role).toLowerCase()===text(role).toLowerCase()))){const key=text(row.path).toLowerCase();if(text(row.access).toLowerCase()==='allow'&&!denied.has(key))rules.set(key,row);}
 return [...rules.values()];
}
router.get('/user-access',auth('access',async(req,res,a)=>{
 const user=await targetUser(a,req.query),role=user.role;
 if(/^sysadmin$/i.test(role))return res.json({rules:[],fullCatalog:true,denied:[],unrestricted:true});
 const [rules,override]=await Promise.all([roleAccess(a.colid,role),Exclusion.findOne({colid:a.colid,userid:user._id,role}).lean()]);res.json({rules,fullCatalog:/^(all|admin)$/i.test(role),denied:override?.denied||[]});
}));
router.post('/user-access',auth('access',async(req,res,a)=>{
 const user=await targetUser(a,req.body),denied=req.body.denied;
 if(/^sysadmin$/i.test(user.role))throw Error('Sysadmin has full menu access and cannot be restricted');
 if(!Array.isArray(denied)||denied.some(p=>typeof p!=='string'))throw Error('Select valid pages');
 const allowed=(await roleAccess(a.colid,user.role)).map(row=>row.path);
 if(denied.some(p=>!/^\/(?!\/)[\w\-/]*$/.test(p)||(!/^(all|admin)$/i.test(user.role)&&!allowed.includes(p))))throw Error('Only pages assigned to this role can be restricted');
 await Exclusion.findOneAndUpdate({colid:a.colid,userid:user._id,role:user.role},{$set:{denied:[...new Set(denied)],updatedby:a.email}},{upsert:true});res.json({message:'User access saved'});
}));

/* ---------- User management dashboard (/user-management-dashboard) ---------- */
const umdRole=value=>{const role=text(value);if(!role||role.length>100)throw Error('Select a valid role');return role;};
router.get('/umd/roles',auth('umd',async(req,res,a)=>{
 const colid=a.colid,[master,users,access]=await Promise.all([
  roles(colid),
  User.aggregate([{$match:{colid}},{$group:{_id:{role:'$role',department:'$department',program:'$program'},n:{$sum:1}}}]),
  Menu.aggregate([{$match:{colid,access:'Allow'}},{$group:{_id:{role:'$role',group:{$ifNull:['$groupname','$menugroup']}},pages:{$sum:1}}}])
 ]);
 const scopes=await StudentMenu.aggregate([{$match:{colid}},{$group:{_id:{academicyear:'$academicyear',programcode:'$programcode'},pages:{$sum:1}}}]);
 const arranged=new Set(await require('../Models/rolemenuorderds').distinct('rolekey',{colid}));
 res.json(umd.summarise(master,users,access,scopes).map(r=>({...r,menuorder:arranged.has(r.name.toLowerCase())})));
}));
router.get('/umd/users',auth('umd',async(req,res,a)=>{
 const role=umdRole(req.query.role),search=text(req.query.search),skip=Math.max(0,Math.min(100000,Number(req.query.skip)||0));
 if(search.length>100)throw Error('Search text is too long');
 const filter={colid:a.colid,role:exact(role),...(search?{$or:['name','email','phone','regno','department','program'].map(field=>({[field]:new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i')}))}:{})};
 const [rows,total]=await Promise.all([User.find(filter).select(umd.listFields).sort({name:1,_id:1}).skip(skip).limit(100).lean(),User.countDocuments(filter)]);
 res.json({rows,total});
}));
router.get('/umd/user-options',auth('umd',async(req,res,a)=>{
 const colid=a.colid,student={colid,role:/^Student$/i},staff={colid,role:{$not:/^Student$/i}};
 const [institutions,departments,designations,programs,academicyears,regulations,semesters,sections]=await Promise.all([
  Institution.distinct('institutionname',{colid}),
  User.distinct('department',staff),User.distinct('designation',staff),
  User.aggregate([{$match:student},{$group:{_id:{program:'$program',programcode:'$programcode'}}},{$limit:500}]),
  User.distinct('academicyear',student),User.distinct('regulation',student),User.distinct('semester',student),User.distinct('section',student)
 ]);
 const clean=list=>[...new Set(list.map(v=>text(String(v??''))).filter(v=>v&&v!=='NA'))].sort();
 const [quotas,masterlists]=await Promise.all([quotaNames(colid),masters.load(colid)]);
 res.json({masters:masterlists,quotas,institutions:clean(institutions),departments:clean(departments),designations:clean(designations),programs:programs.map(r=>r._id).filter(r=>text(r.programcode)&&r.programcode!=='NA').map(r=>({program:text(r.program)||r.programcode,programcode:r.programcode})).sort((x,y)=>x.program.localeCompare(y.program)),academicyears:clean(academicyears).reverse(),regulations:clean(regulations),semesters:clean(semesters),sections:clean(sections)});
}));
// Quotas come from the Fee configuration new master, so fee structures and students use the same names.
const quotaMaster=require('../services/quotaMaster'),quotaNames=quotaMaster.names;
router.get('/umd/quotas',auth('umd',async(req,res,a)=>res.json(await quotaNames(a.colid))));
router.post('/umd/quotas',auth('umd',async(req,res,a)=>{
 try{res.json(await quotaMaster.add(a.colid,req.body.name,a.email));}catch(e){if(e.status!==409)throw e;res.status(409).json({message:e.message});}
}));
async function checkedStudents(rows,a){
 const word=v=>['string','number'].includes(typeof v)?text(String(v)):'',list=Array.isArray(rows)?rows.slice(0,500):[],emails=list.map(r=>word(r?.email).toLowerCase()).filter(Boolean),regnos=list.map(r=>word(r?.regno)).filter(Boolean);
 const [m,quotas,byEmail,byRegno]=await Promise.all([masters.load(a.colid),quotaNames(a.colid),User.find({email:{$in:emails.map(exact)}}).select('email').lean(),User.find({colid:a.colid,regno:{$in:regnos.map(exact)}}).select('regno').lean()]);
 return umd.checkStudents(rows,quotas,{email:new Set(byEmail.map(r=>r.email.toLowerCase())),regno:new Set(byRegno.map(r=>String(r.regno).toLowerCase()))},a,m);
}
// Student template: dropdowns from the masters of today.
router.post('/umd/students/template',auth('umd',async(req,res,a)=>{
 const b=req.body||{},headers=(Array.isArray(b.headers)?b.headers:[]).map(h=>typeof h==='string'?h.slice(0,200):'').slice(0,40);
 if(!headers.includes('Quota')||!headers.includes('Section'))throw Error('The template columns are missing. Refresh the page.');
 const [quotas,m]=await Promise.all([quotaNames(a.colid),masters.load(a.colid)]);
 res.json({file:await require('../services/studentTemplate').build({headers,samples:(Array.isArray(b.samples)?b.samples:[]).slice(0,20),guide:(Array.isArray(b.guide)?b.guide:[]).slice(0,40),masters:m,quotas})});
}));
router.post('/umd/students/check',auth('umd',async(req,res,a)=>res.json({rows:(await checkedStudents(req.body.rows,a)).map(({data,...r})=>r),quotas:await quotaNames(a.colid)})));
router.post('/umd/students/upload',auth('umd',async(req,res,a)=>{
 const results=[];
 for(const {data,...r} of await checkedStudents(req.body.rows,a)){
  if(r.error){results.push({...r,status:'Not saved'});continue;}
  try{await User.create(data);results.push({...r,status:'Saved'});}catch(e){results.push({...r,status:'Not saved',error:e.code===11000?'A user with this email already exists':'This student could not be saved'});}
 }
 res.json({results});
}));
router.post('/umd/users',auth('umd',async(req,res,a)=>{
 const role=umdRole(req.body.role),known=(await roles(a.colid)).some(r=>r.name.toLowerCase()===role.toLowerCase())||/^Student$/i.test(role)||await User.exists({colid:a.colid,role:exact(role)});
 if(!known)throw Error('Select a role from the role list');
 const payload=umd.newUser(role,req.body.draft,a);
 if(payload.quota&&!(await quotaNames(a.colid)).includes(payload.quota))throw Error('Choose a quota from the list, or add it first');
 if(umd.isStudent(role)){const c=masters.check(payload,await masters.load(a.colid));if(Object.keys(c.errors).length)return res.status(400).json({message:Object.values(c.errors).join('. '),errors:c.errors});Object.assign(payload,c.value,{department:payload.department===payload.program?c.value.program:payload.department});}
 if(await User.exists({email:exact(payload.email)}))return res.status(409).json({message:'A user with this email already exists'});
 try{const row=await User.create(payload);res.json({message:'User added',user:await User.findById(row._id).select(umd.listFields).lean()});}
 catch(e){if(e.code===11000)return res.status(409).json({message:'A user with this email already exists'});throw e;}
}));
/* Search any user of the institution by name, email or phone; view and edit their full record. */
router.get('/umd/search',auth('umd',async(req,res,a)=>{
 const rows=await User.find(umd.searchFilter(a.colid,req.query.q)).select(umd.searchFields).sort({name:1,_id:1}).limit(25).lean();
 res.json({rows});
}));
const userTypes=()=>Object.fromEntries(Object.entries(User.schema.paths).filter(([k])=>!k.includes('.')).map(([k,p])=>[k,p.instance]));
router.get('/umd/user/:id',auth('umd',async(req,res,a)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Select a valid user');
 const doc=await User.collection.findOne({_id:new mongoose.Types.ObjectId(req.params.id),colid:a.colid});
 if(!doc)return res.status(404).json({message:'User not found in your institution'});
 const types=userTypes();
 res.json({user:umd.publicUser(doc),types:Object.fromEntries(Object.entries(types).filter(([k])=>!umd.HIDDEN.has(k))),readonly:[...umd.READONLY],canedit:!/^(All|Sysadmin)$/i.test(doc.role)||/^(All|Sysadmin)$/i.test(a.role),self:String(doc.email||'').toLowerCase()===String(a.email||'').toLowerCase()});
}));
router.post('/umd/user/:id',auth('umd',async(req,res,a)=>{
 if(!mongoose.isValidObjectId(req.params.id))throw Error('Select a valid user');
 const _id=new mongoose.Types.ObjectId(req.params.id),current=await User.collection.findOne({_id,colid:a.colid});
 if(!current)return res.status(404).json({message:'User not found in your institution'});
 const role=text(req.body?.changes?.role);
 const knownRole=!role||(await roles(a.colid)).some(r=>r.name.toLowerCase()===role.toLowerCase())||!!await User.exists({colid:a.colid,role:exact(role)});
 const {set,extra}=umd.userChanges(current,req.body.changes,userTypes(),a,knownRole);
 if(set.email&&set.email!==String(current.email||'').toLowerCase()&&await User.exists({email:exact(set.email),_id:{$ne:_id}}))return res.status(409).json({message:'Another user already has this email'});
 // A student's program, year, regulation, semester and section come from their masters. Only changed fields are checked.
 const touched=umd.isStudent(current.role)?masters.FIELDS.filter(f=>f in set):[];
 if(touched.length){const c=masters.check({...current,...set},await masters.load(a.colid),touched);if(Object.keys(c.errors).length)return res.status(400).json({message:Object.values(c.errors).join('. '),errors:c.errors});for(const f of new Set([...touched,...(touched.includes('program')||touched.includes('programcode')?['program','programcode']:[])]))set[f]=c.value[f];}
 if(Object.keys(set).length)await User.updateOne({_id,colid:a.colid},{$set:set},{runValidators:true});
 if(Object.keys(extra).length)await User.collection.updateOne({_id,colid:a.colid},{$set:extra});
 const doc=await User.collection.findOne({_id,colid:a.colid});
 res.json({message:`${doc.name} updated`,user:umd.publicUser(doc),changed:[...Object.keys(set),...Object.keys(extra)].filter(k=>k!=='password'),password:'password' in set});
}));
/* Student role access = Student menu management rules (studentcustommenuds), per academic year and program. */
const studentScope=(source,colid)=>{const academicyear=text(source.academicyear),programcode=text(source.programcode);if(!academicyear||academicyear.length>20||!programcode||programcode.length>100)throw Error('Select an academic year and a program');return {colid,academicyear,programcode};};
router.get('/umd/student-menu/options',auth('umd',async(req,res,a)=>{
 const colid=a.colid,[fromUsers,fromMaster]=await Promise.all([
  User.aggregate([{$match:{colid,role:/^Student$/i}},{$group:{_id:{academicyear:'$academicyear',program:'$program',programcode:'$programcode'}}},{$limit:2000}]),
  MProgram.find({colid}).select('program programcode year').lean()
 ]);
 res.json(umd.studentScopes([...fromUsers.map(r=>r._id),...fromMaster.map(r=>({academicyear:r.year,program:r.program,programcode:r.programcode}))]));
}));
router.get('/umd/student-menu',auth('umd',async(req,res,a)=>{
 res.json(await StudentMenu.find(studentScope(req.query,a.colid)).select('menugroup groupname title path order status1').sort({order:1,title:1}).lean());
}));
router.post('/umd/student-menu',auth('umd',async(req,res,a)=>{
 const scope=studentScope(req.body,a.colid),{add,remove}=umd.studentMenuChanges(req.body);
 if(remove.length)await StudentMenu.deleteMany({...scope,path:{$in:remove}});
 if(add.length)await StudentMenu.bulkWrite(add.map((item,index)=>({updateOne:{filter:{...scope,path:item.path},update:{$setOnInsert:{...scope,program:text(req.body.program).slice(0,300),menugroup:item.menugroup,groupname:item.menugroup,title:item.title,path:item.path,order:item.order??index,user:a.email,status1:'Active',comments:'NA'}},upsert:true}})),{ordered:false});
 res.json({message:`Student menu saved: ${add.length} added, ${remove.length} removed`});
}));
/* ---------- menu order of a role (services/roleMenuOrder.js) ---------- */
const menuOrder=require('../services/roleMenuOrder');
const orderRole=async(value,colid)=>{
 const role=umdRole(value);
 if(/^Sysadmin$/i.test(role))throw Error('Sysadmin always sees the standard menu order');
 const known=/^(Student|All)$/i.test(role)||(await roles(colid)).some(r=>r.name.toLowerCase()===role.toLowerCase())||await User.exists({colid,role:exact(role)})||await Menu.exists({colid,role:exact(role)});
 if(!known)throw Error('This role does not exist for your institution');
 return role;
};
router.get('/umd/menu-order',auth('umd',async(req,res,a)=>{
 const role=await orderRole(req.query.role,a.colid),saved=await menuOrder.get(a.colid,role);
 // Student menus are made for each program, so every heading and page in use there can be arranged.
 const extra=umd.isStudent(role)?(await StudentMenu.aggregate([{$match:{colid:a.colid,status1:{$ne:'Inactive'}}},{$sort:{order:1}},{$group:{_id:{group:{$ifNull:['$groupname','$menugroup']},path:'$path'},title:{$first:'$title'},order:{$min:'$order'}}},{$sort:{order:1}},{$limit:6000}])).map(r=>({group:text(r._id.group)||'Student',path:r._id.path,title:r.title})):[];
 res.json({...saved,extra});
}));
router.post('/umd/menu-order',auth('umd',async(req,res,a)=>{
 const role=await orderRole(req.body.role,a.colid);
 try{res.json({message:`Menu order of ${role} saved`,...await menuOrder.save(a.colid,role,req.body.groups,req.body.revision,a.email)});}
 catch(e){if(e.status===409)return res.status(409).json({message:e.message});throw e;}
}));
router.post('/umd/menu-order/reset',auth('umd',async(req,res,a)=>{
 const role=await orderRole(req.body.role,a.colid);await menuOrder.reset(a.colid,role);res.json({message:`${role} has the standard menu order again`,groups:[],revision:0});
}));
module.exports=router;
