import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(process.env.LOCAL_MODEL_MANIFEST || path.join(root, 'runtime/downloads/manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
const selected = process.argv[2];
const runtime = selected === 'runtime';
const files = runtime ? [{path:manifest.asset.name,size:manifest.asset.size,lfs:{oid:manifest.asset.digest.split(':')[1]},url:manifest.asset.browser_download_url}] : manifest.models.filter(f => !selected || f.path.includes(selected)).sort((a,b) => a.size-b.size);
const concurrency = Number(process.env.H3_DOWNLOAD_CONNECTIONS || 64);
const chunkSize = Number(process.env.H3_DOWNLOAD_CHUNK_MB || 4) * 1024 * 1024;
const statusPath = process.env.LOCAL_MODEL_DOWNLOAD_STATUS || path.join(root, runtime ? 'runtime/logs/runtime-download-status.json' : selected ? `runtime/logs/model-${selected}-download-status.json` : 'runtime/logs/model-download-status.json');
class LocalProxyAgent extends https.Agent {
  createConnection(options, callback) {
    const proxy = new URL(process.env.H3_DOWNLOAD_PROXY);
    const req = http.request({host:proxy.hostname,port:proxy.port,method:'CONNECT',path:options.host+':'+(options.port||443)});
    req.on('connect',(res,socket,head)=>{
      if(res.statusCode!==200) {socket.destroy(); callback(new Error('Local proxy CONNECT failed')); return;}
      if(head.length) socket.unshift(head);
      const secured=tls.connect({socket,servername:options.servername||options.host});
      secured.once('secureConnect',()=>callback(null,secured));
      secured.once('error',callback);
    });
    req.on('error',callback); req.setTimeout(30000,()=>req.destroy(new Error('Proxy timeout'))); req.end();
  }
}
const agent = process.env.H3_DOWNLOAD_PROXY ? new LocalProxyAgent({keepAlive:true,maxSockets:concurrency}) : new https.Agent({ keepAlive: true, maxSockets: concurrency });
let status = { phase: 'starting', file: '', completedBytes: 0, totalBytes: 0, verifiedFiles: [], errors: [] };
function saveStatus() { fs.writeFileSync(statusPath, JSON.stringify({...status, updatedAt: new Date().toISOString()}, null, 2)); }
process.on('uncaughtException',err=>{status.phase='failed';status.errors=[err.message];saveStatus();console.error(err.message);process.exit(1);});
async function hash(file) { const h = crypto.createHash('sha256'); for await (const data of fs.createReadStream(file)) h.update(data); return h.digest('hex'); }
function response(url, start, end, depth=0) {
  return new Promise((resolve,reject) => {
    const req=https.get(url,{agent,headers:{Range:`bytes=${start}-${end}`,'User-Agent':'MinMaxH3-local-deployment/1.0'}},res => {
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location && depth<8) {
        res.resume(); resolve(response(new URL(res.headers.location,url).href,start,end,depth+1)); return;
      }
      const expected=`bytes ${start}-${end}/`;
      if(res.statusCode!==206 || !String(res.headers['content-range']).startsWith(expected)) {
        res.resume(); reject(new Error(`Unexpected range response: HTTP ${res.statusCode}, ${res.headers['content-range'] || ''}`)); return;
      }
      resolve(res);
    });
    req.setTimeout(180000,()=>req.destroy(new Error('Request timeout')));
    req.on('error',reject);
  });
}
for (const file of files) {
  const destination=path.resolve(root,file.path);
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  if(fs.existsSync(destination) && !fs.existsSync(destination+'.aria2') && fs.statSync(destination).size===file.size && await hash(destination)===file.lfs.oid) {
    status.verifiedFiles.push(file.path); saveStatus(); continue;
  }
  const partDir=path.join(root,'runtime/downloads','parts',path.basename(file.path)+'-'+chunkSize);
  fs.mkdirSync(partDir,{recursive:true});
  const jobs=[];
  status.phase='downloading'; status.file=file.path; status.completedBytes=0; status.totalBytes=file.size; status.errors=[];
  for(let start=0,i=0;start<file.size;start+=chunkSize,i++) {
    const end=Math.min(file.size-1,start+chunkSize-1);
    const part=path.join(partDir,String(i).padStart(5,'0')+'.part');
    if(fs.existsSync(part) && fs.statSync(part).size===end-start+1) status.completedBytes+=end-start+1;
    else jobs.push({start,end,part});
  }
  saveStatus(); const timer=setInterval(saveStatus,3000);
  let index=0;
  async function worker() {
    while(index<jobs.length) {
      const job=jobs[index++]; let success=false;
      for(let attempt=0;attempt<12;attempt++) {
        try {
          const res=await response(file.url || 'https://hf-mirror.com/Comfy-Org/MiniMax-H3/resolve/main/'+file.path+'?download=true',job.start,job.end);
          await pipeline(res,fs.createWriteStream(job.part));
          if(fs.statSync(job.part).size!==job.end-job.start+1) throw new Error('Partial range length mismatch');
          status.completedBytes+=job.end-job.start+1; success=true; break;
        } catch(err) {
          status.errors=[`${path.basename(job.part)}: ${err.message}`];
          await new Promise(r=>setTimeout(r,Math.min(15000,1000*(attempt+1))));
        }
      }
      if(!success) throw new Error('Range failed after 12 attempts: '+job.part);
    }
  }
  try { await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},worker)); }
  finally { clearInterval(timer); saveStatus(); }
  status.phase='assembling'; saveStatus();
  const partial=destination+'.assembling'; const fd=fs.openSync(partial,'w'); const digest=crypto.createHash('sha256');
  try {
    for(let i=0;i<Math.ceil(file.size/chunkSize);i++) {
      const part=path.join(partDir,String(i).padStart(5,'0')+'.part');
      for await(const buffer of fs.createReadStream(part)) { fs.writeSync(fd,buffer); digest.update(buffer); }
    }
  } finally { fs.closeSync(fd); }
  if(digest.digest('hex')!==file.lfs.oid) { status.phase='checksum_failed'; saveStatus(); throw new Error('Official SHA-256 mismatch: '+file.path); }
  fs.renameSync(partial,destination);
  if(fs.existsSync(destination+'.aria2')) fs.unlinkSync(destination+'.aria2');
  for(const entry of fs.readdirSync(partDir)) if(/^\d{5}\.part$/.test(entry)) fs.unlinkSync(path.join(partDir,entry));
  status.verifiedFiles.push(file.path); status.phase='verified'; saveStatus();
  console.log('SHA256 verified: '+file.path);
}
status.phase='complete'; saveStatus(); agent.destroy();


