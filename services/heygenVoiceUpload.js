const crypto=require('crypto'),path=require('path');
function validateVoiceUpload(body,file){
 if(body.consent!=='true')throw Error('Confirm that this is your voice or you have explicit permission to clone it and send it to HeyGen.');
 const name=typeof body.name==='string'?body.name.trim():'';
 if(!name||name.length>64)throw Error('Enter a voice name of 1 to 64 characters.');
 const language=String(body.language||'').trim();if(language&&!/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language))throw Error('Enter a valid language code or leave it blank for automatic detection.');
 if(!['medium','high','extra_high','max'].includes(body.similarity))throw Error('Select a supported similarity level.');
 if(!['true','false'].includes(body.removeNoise))throw Error('Select whether to remove background noise.');
 if(!file?.buffer||!file.size||file.size>25*1024*1024)throw Error('Select one MP3 or WAV recording up to 25 MB.');
 const buffer=file.buffer,extension=path.extname(file.originalname).toLowerCase();let mime;
 if(extension==='.wav'&&buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WAVE')mime='audio/wav';
 if(extension==='.mp3'&&(buffer.subarray(0,3).toString()==='ID3'||(buffer.length>2&&buffer[0]===255&&(buffer[1]&224)===224)))mime='audio/mpeg';
 if(!mime)throw Error('The recording is not a supported MP3 or WAV file. Convert it to MP3 or WAV and retry.');
 const removeNoise=body.removeNoise==='true',filename=path.basename(file.originalname).replace(/[^\w. -]/g,'_');
 const fingerprint=crypto.createHash('sha256').update(buffer).update(JSON.stringify({name,language,similarity:body.similarity,removeNoise})).digest('hex');
 return {name,language,similarity:body.similarity,removeNoise,filename,fingerprint,mime,size:file.size};
}
module.exports={validateVoiceUpload};
