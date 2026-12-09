const crypto=require('crypto');
const Config=require('../Models/googletranslationconfigds');
function encryptionKey(){if(!process.env.JWT_SECRET)throw Error('Server authentication secret is unavailable');return crypto.createHash('sha256').update('google-ui-translation:'+process.env.JWT_SECRET).digest();}
function seal(value,colid){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from(String(colid)));const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),encrypted].map(part=>part.toString('base64')).join('.');}
function open(value,colid){const [iv,tag,encrypted]=value.split('.').map(part=>Buffer.from(part,'base64'));const cipher=crypto.createDecipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from(String(colid)));cipher.setAuthTag(tag);return Buffer.concat([cipher.update(encrypted),cipher.final()]).toString('utf8');}
async function getKey(colid){const config=await Config.findOne({colid,active:'Yes'}).select('+keycipher').lean();if(!config?.keycipher)return '';try{return open(config.keycipher,colid);}catch{throw Error('The saved Google Translation key could not be read. Please save it again in Settings.');}}
module.exports={seal,open,getKey};
