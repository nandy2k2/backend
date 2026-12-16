const {Worker}=require('node:worker_threads');
let active=0;
async function extractIsolated(buffer,extension) {
 if(active>=2)throw Error('Document extraction is busy. Please retry shortly.');
 active++;
 try{return await new Promise((resolve,reject)=>{
  const worker=new Worker(require.resolve('./nepAvatarExtractionWorker'),{workerData:{buffer,extension},resourceLimits:{maxOldGenerationSizeMb:256,stackSizeMb:4}});
  let finished=false;
  const end=(error,value)=>{if(finished)return;finished=true;clearTimeout(timer);worker.terminate();error?reject(error):resolve(value);};
  const timer=setTimeout(()=>end(Error('Text extraction timed out. Split or repair the document and retry.')),45000);
  worker.once('message',data=>end(data.error?Error(data.error):null,data.sections));
  worker.once('error',()=>end(Error('Unable to extract this document within the processing limit. Split or repair it and retry.')));
  worker.once('exit',()=>{if(!finished)end(Error('Document extraction stopped. Please upload a smaller or repaired file.'));});
 });}finally{active--;}
}
module.exports={extractIsolated};
