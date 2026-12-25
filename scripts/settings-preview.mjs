import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';
import assert from 'node:assert/strict';

const dist=resolve('dist'), output=resolve('artifacts/settings');
const settings={profile_visibility:'members',message_policy:'connections',email_alerts:true,in_app_alerts:false,theme:'system'};
let blocked=[{id:'blocked-one',profile:{name:'Taylor Reed'}}], provider='email', lastSave;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.json':'application/json'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost'), path=url.pathname;
  const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
  if(path.startsWith('/api/')){
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};
    if(path==='/api/config')return json({ready:true,googleEnabled:true,githubEnabled:true});
    if(path==='/api/me')return json({user:{id:'demo-user',name:'Alex Morgan',email:'alex@university.edu.pk'},membership:{institutionName:'Sample University'},profile:{id:'demo-user',name:'Alex Morgan',role:'developer',skills:[],interests:[]},complete:true});
    if(path==='/api/settings'){
      if(req.method==='PUT'){lastSave=body;Object.assign(settings,{profile_visibility:body.profileVisibility,message_policy:body.messagePolicy,email_alerts:body.emailAlerts,in_app_alerts:body.inAppAlerts,theme:body.theme});}
      return json({settings});
    }
    if(path==='/api/account/connected-accounts')return json({accounts:[{provider}],currentProvider:provider});
    if(path==='/api/blocks')return json({blocked});
    if(path.startsWith('/api/blocks/')&&req.method==='DELETE'){blocked=[];return json({ok:true});}
    if(path.startsWith('/api/account/')||path==='/api/account')return json({ok:true});
    if(path==='/api/notifications')return json({notifications:[],unread:0});
    return json({people:[],members:[],results:[]});
  }
  const relative=path.endsWith('/')?path+'index.html':path;
  const file=resolve(dist,'.'+relative);
  if(!file.startsWith(dist)){res.writeHead(404);return res.end();}
  try{res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.end(await readFile(file));}
  catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port;
const profile=await mkdtemp(join(tmpdir(),'campus-settings-'));
const chrome=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'
],{windowsHide:true});
let ws;
try{
  let endpoint=0, diagnostic='';
  chrome.stderr.on('data',chunk=>{diagnostic+=String(chunk);});
  for(let i=0;i<200&&!endpoint;i++){
    try{endpoint=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);}catch{}
    if(chrome.exitCode!==null)throw Error('Chrome exited: '+chrome.exitCode+' '+diagnostic);
    if(!endpoint)await new Promise(r=>setTimeout(r,100));
  }
  if(!endpoint)throw Error('Chrome did not start. '+diagnostic);
  const tabs=await (await fetch('http://127.0.0.1:'+endpoint+'/json/list')).json();
  ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let id=0;const pending=new Map();
  ws.onmessage=event=>{const msg=JSON.parse(event.data);if(msg.id&&pending.has(msg.id)){const {resolve,reject}=pending.get(msg.id);pending.delete(msg.id);msg.error?reject(Error(msg.error.message)):resolve(msg.result);}};
  const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value;};
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timed out: '+expression);};
  const navigate=async hash=>{await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/community/#'+hash});await wait("!!document.querySelector('.cc-settings')");};
  const shot=async name=>{const image=await send('Page.captureScreenshot',{format:'png'});await mkdir(output,{recursive:true});await import('node:fs/promises').then(fs=>fs.writeFile(join(output,name+'.png'),Buffer.from(image.data,'base64')));};
  await send('Page.enable');await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await navigate('settings');await wait("document.querySelectorAll('.cc-settings-row').length===3");await shot('settings');
  await evaluate("document.querySelector('a[href=\"#settings/account\"]').click()");await wait("!!document.querySelector('#change-password')");await shot('account');
  await evaluate("document.querySelectorAll('.cc-settings-accordions summary')[0].click();document.querySelectorAll('.cc-settings-accordions summary')[1].click()");
  assert.equal(await evaluate("document.querySelectorAll('.cc-settings-accordions details[open]').length"),1);
  await evaluate("document.querySelector('#change-password').currentPassword.value='example password';document.querySelector('#change-password').newPassword.value='new example password';document.querySelector('#change-password').requestSubmit()");
  await wait("document.querySelector('#change-password .cc-message').textContent.includes('Password changed')");
  await evaluate("document.querySelector('#change-email').currentPassword.value='example password';document.querySelector('#change-email').newEmail.value='new@example.edu';document.querySelector('#change-email').requestSubmit()");
  await wait("document.querySelector('#change-email .cc-message').textContent.includes('confirm')");
  await evaluate("document.querySelector('#delete-account input').value='alex@university.edu.pk';document.querySelector('#delete-account').requestSubmit()");
  await wait("document.querySelector('#cc-confirm').open");await evaluate("document.querySelector('#cc-confirm').close('cancel')");
  await evaluate("location.hash='#settings/privacy'");await wait("!!document.querySelector('#blocked-list')");await shot('privacy');
  assert.equal(await evaluate("document.querySelector('#settings-form button').disabled"),true);
  await evaluate("document.querySelector('[name=profileVisibility]').value='connections';document.querySelector('[name=profileVisibility]').dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#settings-form').requestSubmit()");
  await wait("document.querySelector('#settings-form .cc-message').textContent.includes('saved')");assert.equal(lastSave.profileVisibility,'connections');assert.equal(lastSave.inAppAlerts,false);
  await evaluate("document.querySelector('[data-unblock]').click()");await wait("document.querySelector('#blocked-list').textContent.includes('No blocked')");
  await evaluate("location.hash='#settings/notifications'");await wait("!!document.querySelector('[name=emailAlerts]')");await shot('notifications');
  await evaluate("document.querySelector('[name=emailAlerts]').click();document.querySelector('#settings-form').requestSubmit()");
  await wait("document.querySelector('#settings-form .cc-message').textContent.includes('saved')");assert.equal(lastSave.emailAlerts,false);
  await evaluate("history.back()");await wait("!!document.querySelector('#blocked-list')");
  provider='google';await evaluate("location.hash='#settings/account'");await wait("document.querySelector('.cc-settings').textContent.includes('sign in with google')");
  assert.equal(await evaluate("!!document.querySelector('#change-password')"),false);
  console.log('Settings screenshots and mocked desktop actions passed.');
}finally{
  ws?.close();chrome.kill();server.close();await new Promise(r=>setTimeout(r,500));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
