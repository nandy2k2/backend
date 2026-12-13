const slides=require('./userManagementDemoSlides.json');
function topic(query,current){
 const q=query.toLowerCase();
 const key=/custom|additional field|add.*field|field.*add/.test(q)?'fields':/role|permission|menu|access/.test(q)?'roles':/student|bulk|excel|semester|program/.test(q)?'students':/employee|faculty|non.student|account|user/.test(q)?'users':current;
 return slides.find(s=>s.id===key)||slides[0];
}
module.exports={topic};
