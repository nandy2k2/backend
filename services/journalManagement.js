const month=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value||''));
const index=value=>Number(value.slice(0,4))*12+Number(value.slice(5))-1;
function expected(row,year,through){const result=[];for(let m=1;m<=12;m++){const value=year+'-'+String(m).padStart(2,'0');if(value>=row.start&&(!row.end||value<=row.end)&&value<=through&&(index(value)-index(row.start))%row.frequency===0)result.push(value);}return result;}
module.exports={month,expected};
