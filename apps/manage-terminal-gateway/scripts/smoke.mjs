import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, chownSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const require = createRequire('/opt/rod-terminal-node/package.json');
const WebSocket = require('ws');
const secret = readFileSync('/etc/rod-terminal-node/gateway.env', 'utf8').match(/^MANAGE_TERMINAL_GATEWAY_SECRET=([a-f0-9]{64})$/m)?.[1];
assert.ok(secret, 'Expected locally generated hex secret');
const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--remote'), 'Invalid smoke mode');
const remote = args[0] === '--remote';
const base = remote ? 'https://terminal.migos.club' : 'http://127.0.0.1:8791';
let access = {};
if (remote) {
  // Dedicated credentials arrive through a private pipe from the operator CLI.
  // Never print, pass in argv, write to disk, or follow redirects with them.
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    assert.ok(bytes <= 8192, 'Invalid credential input');
    chunks.push(chunk);
  }
  let pair;
  try { pair = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Invalid credential input'); }
  if (typeof pair?.clientId !== 'string' || typeof pair?.clientSecret !== 'string' ||
      ![pair.clientId, pair.clientSecret].every(value => /^[\x21-\x7e]+$/.test(value)))
    throw new Error('Invalid credential input');
  access = { 'CF-Access-Client-Id': pair.clientId, 'CF-Access-Client-Secret': pair.clientSecret };
}

const targetId = 'kvm4';
const subject = 'smoke@example.invalid';
function denied(headers) {
  return new Promise((resolve,reject)=>{
    const ws = new WebSocket(base.replace('http','ws')+'/ws',{headers,handshakeTimeout:5000,followRedirects:false});
    ws.on('error',()=>reject(new Error('Gateway handshake failed')));
    ws.on('unexpected-response',(_req,res)=>{res.resume();try{assert.equal(res.statusCode,403);resolve();}catch(e){reject(e);}finally{ws.terminate();}});
    ws.on('open',()=>{ws.close();reject(new Error('Unauthorized upgrade accepted'));});
  });
}
async function file(operation,path,extra={},expected=200) {
  const res=await fetch(base+'/files',{method:'POST',headers:{...access,'content-type':'application/json','x-terminal-gateway-secret':secret},redirect:'error',body:JSON.stringify({operation,path,targetId,subject,...extra}),signal:AbortSignal.timeout(16000)});
  assert.equal(res.status,expected,operation+' HTTP status');
  return res.json();
}
assert.equal((await (await fetch(base+'/health',{headers:access,redirect:'error',signal:AbortSignal.timeout(10000)})).json()).gateway,'node-ssh2');
console.log('PASS health');
await denied(access);
console.log('PASS unauthenticated WebSocket rejected');
const ticketBody = Buffer.from(JSON.stringify({v:1,aud:'rod-manage-terminal',targetId,sub:subject,jti:randomUUID(),exp:Math.floor(Date.now()/1000)+25})).toString('base64url');
const ticket = ticketBody+'.'+createHmac('sha256',secret).update(ticketBody).digest('base64url');
const headers = {...access,'x-terminal-gateway-secret':secret,'x-terminal-ticket':ticket};
await new Promise((resolve,reject)=>{
  const ws=new WebSocket(base.replace('http','ws')+'/ws',{headers,handshakeTimeout:5000});
  const marker='ROD_'+randomUUID().replaceAll('-','');
  let output='',passed=false;
  const timer=setTimeout(()=>{ws.terminate();reject(new Error('PTY timeout'));},20000);
  ws.on('error',reject);
  ws.on('message',raw=>{
    const frame=JSON.parse(raw.toString());
    if(frame.type==='ready'){
      ws.send(JSON.stringify({type:'resize',cols:101,rows:37}));
      ws.send(JSON.stringify({type:'stdin',data:"printf '%s%s\\n' '"+marker.slice(0,12)+"' '"+marker.slice(12)+"'; stty size; exit\n"}));
    }
    if(frame.type==='stdout'){output+=frame.data;if(output.length>65536)output=output.slice(-65536);}
    if(frame.type==='exit')passed=output.includes(marker)&&/37 101/.test(output);
    if(frame.type==='error'){ws.close();reject(new Error('PTY gateway error: '+frame.code));}
  });
  ws.on('close',()=>{clearTimeout(timer);if(passed)resolve();else reject(new Error('PTY marker or resize missing'));});
});
console.log('PASS PTY and resize');
await denied(headers);
console.log('PASS ticket replay rejected');
// Use an isolated fixture owned by the SSH user; never modify project files.
const dir=mkdtempSync('/home/rod/.terminal-smoke-');
const path=join(dir,'fixture.txt');
try{
  const {uid,gid}=await import('node:fs').then(fs=>fs.statSync('/home/rod'));
  writeFileSync(path,'initial\n',{mode:0o600});
  chownSync(path,uid,gid);chownSync(dir,uid,gid);
  const listing=await file('list',dir);
  assert.ok(listing.entries.some(x=>x.name==='fixture.txt'));
  const original=await file('read',path);
  assert.equal(original.content,'initial\n');
  await file('write',path,{content:'updated\n',version:original.version});
  assert.equal((await file('read',path)).content,'updated\n');
  await file('write',path,{content:'stale\n',version:original.version},409);
  console.log('PASS SFTP list/read/write/version conflict');
}finally{rmSync(dir,{recursive:true,force:true});}

if (remote) console.log('PASS remote edge smoke');
