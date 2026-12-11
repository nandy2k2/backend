const template=require('./undertaking1Template.json');
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function generate(person,institution,date){
 if(!person.name?.trim()||!person.designation?.trim())throw Object.assign(Error('Add the selected user name and designation in User management before generating.'),{status:400});
 const values={name:person.name,designation:person.designation,institutionname:institution.name,institutionaddress:institution.address||'',date};
 if(!values.institutionname)throw Object.assign(Error('Configure the user institution or Institution details before generating.'),{status:400});
 return template.html.replace(/\{\{(\w+)\}\}/g,(_,key)=>escape(values[key]).replace(/\r?\n/g,'<br/>'));
}
// The supplied Word document uses Legal portrait paper and half-inch margins.
const styles=`@page{size:legal portrait;margin:12.7mm}*{box-sizing:border-box}html,body{margin:0;color:#111;background:#fff}body{font-family:'Times New Roman',serif;font-size:12pt;line-height:1.15}p{margin:0 0 10pt;text-align:justify}ol,ul{padding-left:23pt;margin:0 0 10pt}li{margin:0 0 10pt;text-align:justify;break-inside:avoid}strong{font-weight:700}p:last-child{line-height:2;break-inside:avoid}body{overflow-wrap:anywhere}`;
module.exports={generate,styles};
