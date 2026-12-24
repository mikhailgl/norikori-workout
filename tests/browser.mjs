import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const port=Number(process.env.TEST_PORT||8772),base=`http://127.0.0.1:${port}`,uri='ui://norikori-workout-edition/workout-v1.html';
const processHandle=spawn(process.env.PYTHON||'python3',['-m','tests.browser_server',String(port)],{stdio:['ignore','pipe','inherit'],env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
let browser;
try{
 const tokens=await new Promise((resolve,reject)=>{
  const rl=createInterface({input:processHandle.stdout});
  rl.once('line',line=>resolve(JSON.parse(line)));
  processHandle.once('exit',()=>reject(new Error('Synthetic server failed.')));
 });
 let serial=0;
 async function rpc(method,params={},token=tokens.alice){
  const response=await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:++serial,method,params})});
  assert.equal(response.status,200);
  const body=await response.json();
  assert.ok(body.result,JSON.stringify(body.error));return body.result;
 }
 for(let i=0;i<60;i++){try{const r=await fetch(base+'/.well-known/oauth-protected-resource/mcp');if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const resource=await rpc('resources/read',{uri});
 assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
 browser=await chromium.launch({headless:true});
 for(const [who,viewport] of [['alice',{width:390,height:844}],['bob',{width:1280,height:900}]]){
  const token=tokens[who],other=tokens[who==='alice'?'bob':'alice'];
  const initial=await rpc('tools/call',{name:'list_workout_plans',arguments:{}},token);
  assert.deepEqual(initial.structuredContent.records,[]);
  const context=await browser.newContext({viewport});const errors=[],network=[];
  await context.route('**/*',route=>{network.push(route.request().url());return route.abort();});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  let toolCalls=[];
  await page.exposeFunction('bridgeTestCall',async args=>{
    toolCalls.push(args.name);
    // This is the synthetic host's MCP request, not direct iframe network access.
    return await rpc('tools/call',args,token);
  });
  await page.evaluate(({html,initial,viewport})=>{
   document.body.style.margin='0';const frame=document.createElement('iframe');
   frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('title','Workout Edition');
   frame.style.cssText='width:100%;height:95vh;border:0';
   window.addEventListener('message',async event=>{
    if(event.source!==frame.contentWindow)return;
    const msg=event.data;if(!msg||msg.jsonrpc!=='2.0')return;
    const reply=result=>frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,result},'*');
    if(msg.method==='ui/initialize')reply({protocolVersion:'2026-01-26',hostInfo:{name:'Synthetic MCP Apps host',version:'1'},hostCapabilities:{serverTools:{},updateModelContext:{}},hostContext:{displayMode:'inline',availableDisplayModes:['inline','fullscreen'],platform:viewport.width<500?'mobile':'web'}});
    else if(msg.method==='ui/notifications/initialized')frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:initial},'*');
    else if(msg.method==='tools/call'){
      try{reply(await window.bridgeTestCall(msg.params));}catch(err){frame.contentWindow.postMessage({jsonrpc:'2.0',id:msg.id,error:{code:-32603,message:String(err)}},'*');}
    }else if(msg.method==='ui/request-display-mode')reply({mode:msg.params.mode});
    else if(msg.id!==undefined)reply({});
   });
   frame.srcdoc=html;document.body.append(frame);
  },{html:resource.contents[0].text,initial,viewport});
  const card=page.frameLocator('iframe');
  await card.getByRole('button',{name:'Create a workout plan'}).click();
  await card.getByRole('textbox',{name:'Plan name'}).fill('Synthetic workout '+who);
  await card.getByRole('textbox',{name:'Exercise 1 name'}).fill('Squat');
  await card.getByRole('spinbutton',{name:'Exercise 1 sets'}).fill('2');
  await card.getByRole('spinbutton',{name:'Exercise 1 reps'}).fill('8');
  await card.getByRole('button',{name:'Save & Start'}).click();
  await card.getByRole('button',{name:'Mark set 1 complete'}).click();
  // Simulate an already-authorized chat tool call from the host, while the card stays mounted.
  await page.waitForTimeout(850);
  const live=(await rpc('tools/call',{name:'get_workout_draft',arguments:{}},token)).structuredContent;
  assert.equal(live.payload.exercises[0].sets[0].done,true);
  const toolResult=await rpc('tools/call',{name:'update_workout_draft_set',arguments:{
    draft_id:live.record_id,exercise_id:live.payload.exercises[0].id,set_index:1,
    changes:{done:true},expected_revision:live.revision,expected_generation:live.generation}},token);
  await page.evaluate(result=>document.querySelector('iframe').contentWindow.postMessage({
    jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*'),toolResult);
  await card.locator('[aria-label="Mark set 2 complete"][aria-pressed="true"]').waitFor();
  await card.getByRole('button',{name:/Finish workout/}).click();
  await card.getByRole('button',{name:/Edit/}).waitFor({timeout:6000});
  const history=(await rpc('tools/call',{name:'list_workouts',arguments:{}},token)).structuredContent.records;
  assert.equal(history.length,1);
  const saved=await rpc('tools/call',{name:'show_saved_workout',arguments:{workout_id:history[0].id}},token);
  assert.equal(saved.structuredContent.payload.exercises[0].sets.filter(s=>s.done).length,2);
  assert.equal((await rpc('tools/call',{name:'show_saved_workout',arguments:{workout_id:history[0].id}},other)).isError,true);
  assert.ok(toolCalls.includes('show_workout_template')&&toolCalls.includes('save_workout_plan')&&toolCalls.includes('start_workout_plan')&&toolCalls.includes('sync_workout_draft')&&toolCalls.includes('save_workout_session'),toolCalls);
  // Clear from a different host action while a stale saved card is still visible. Server rejects any previous generation retry.
  if(process.env.SCREENSHOT_PATH&&who==='alice')await page.screenshot({path:process.env.SCREENSHOT_PATH});
  const cleared=await rpc('tools/call',{name:'clear_workout_records',arguments:{confirmed:true,expected_generation:saved.structuredContent.generation}},token);
  assert.equal(cleared.structuredContent.generation,1);
  await page.evaluate(result=>document.querySelector('iframe').contentWindow.postMessage({
    jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*'),cleared);
  await card.getByText('Workout records were cleared. Open a new workout card.',{exact:true}).waitFor();
  assert.equal(await card.getByRole('button',{name:/Edit/}).count(),0);
  const staleResult=await rpc('tools/call',{name:'update_saved_workout',arguments:{workout_id:history[0].id,session:saved.structuredContent.payload,
    expected_revision:saved.structuredContent.revision,expected_generation:saved.structuredContent.generation}},token);
  assert.equal(staleResult.isError,true);
  const after=await rpc('tools/call',{name:'list_workouts',arguments:{}},token);
  assert.deepEqual(after.structuredContent.records,[]);
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
  assert.equal(await card.locator('html').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  console.log('PASS',viewport.width,'actual MCP resource → MCP Apps iframe bridge → save plan/start/touch + chat set edit/finish → SQLite readback; other account denied; stale card cleared and stale writes refused');
  await context.close();
 }
}finally{await browser?.close();processHandle.kill('SIGTERM');}
