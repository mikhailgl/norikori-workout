import {verifyClient,validatedCallback} from './callback.js';
const el=id=>document.getElementById(id);
const id=new URLSearchParams(location.search).get('authorization_id');
let cfg,sessionToken,clientVerified=false;
async function auth(path,body){
 const response=await fetch(cfg.supabase_url+'/auth/v1'+path,{method:body?'POST':'GET',redirect:'error',credentials:'omit',cache:'no-store',
   headers:{'Content-Type':'application/json',apikey:cfg.publishable_key,...(sessionToken?{Authorization:'Bearer '+sessionToken}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
 if(!response.ok)throw new Error('Unable to finish connection. Check your account or ask the operator to review sign-in settings.');
 return response.json();
}
function redirect(raw){
 if(!clientVerified)throw new Error('OAuth client has not been verified.');
 const href=validatedCallback(raw,cfg.callback_url);
 sessionToken=undefined;clientVerified=false;el('password').value='';location.assign(href);
}
async function work(fn){
 for(const b of document.querySelectorAll('button'))b.disabled=true;
 el('status').textContent='Working…';
 try{await fn();}catch(err){el('status').textContent=err.message;sessionToken=undefined;clientVerified=false;el('login').hidden=false;el('consent').hidden=true;}
 finally{for(const b of document.querySelectorAll('button'))b.disabled=false;}
}
el('login').addEventListener('submit',event=>{
 event.preventDefault();
 void work(async()=>{
  const password=el('password').value;el('password').value='';
  const result=await auth('/token?grant_type=password',{email:el('email').value.trim(),password});
  if(typeof result.access_token!=='string')throw new Error('Sign-in did not complete.');
  sessionToken=result.access_token;
  const details=await auth('/oauth/authorizations/'+encodeURIComponent(id));
  verifyClient(details,cfg.client_id);clientVerified=true;
  if(details.redirect_url){redirect(details.redirect_url);return;}
  el('client').textContent='Application: '+(details.client?.name??'Configured client');
  el('account').textContent='Account: '+(details.user?.email??'Signed-in account');
  el('login').hidden=true;el('consent').hidden=false;el('status').textContent='Allow or deny this connection.';
 });
});
for(const action of ['approve','deny'])el(action).onclick=()=>void work(async()=>{
 if(!sessionToken||!clientVerified)throw new Error('Sign-in expired.');
 const result=await auth('/oauth/authorizations/'+encodeURIComponent(id)+'/consent',{action});redirect(result.redirect_url);
});
void work(async()=>{
 if(!id||!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw new Error('Start account connection in your chat host.');
 const response=await fetch('/mcp/consent-config',{cache:'no-store'});if(!response.ok)throw new Error('Connection configuration unavailable.');
 cfg=await response.json();el('login').hidden=false;el('status').textContent='Sign in to this self-hosted service.';
});
window.addEventListener('pagehide',()=>{sessionToken=undefined;clientVerified=false;el('password').value='';});
