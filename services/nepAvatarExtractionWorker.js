const {parentPort,workerData}=require('node:worker_threads');
require('./nepAvatarText').extract(Buffer.from(workerData.buffer),workerData.extension)
 .then(sections=>parentPort.postMessage({sections}))
 .catch(error=>parentPort.postMessage({error:error.message}));
