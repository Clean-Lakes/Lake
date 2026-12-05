const test=require('node:test');
const assert=require('node:assert/strict');
const {createServer,request:httpRequest}=require('node:http');
const {mkdtemp,mkdir,writeFile,realpath,rm}=require('node:fs/promises');
const {networkInterfaces,tmpdir}=require('node:os');
const {join}=require('node:path');
process.env.LAKE_TS_IMPORT_ONLY='1';
const {startLakeServer}=require('../../bin/lake-runtime/server.cjs');
const {enableNativeSpecialistFixture} = require('./test-fixtures/native-specialists.cjs');

const content=message=>typeof message.content==='string'?message.content:(message.content??[]).map(part=>part.text??'').join('');
const toolCall=(name,args,id)=>({tool_calls:[{index:0,id,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
function pilotTurn(request){
 const index=request.messages.findLastIndex(message=>message.role==='user'&&content(message).startsWith('[LAKE ADMITTED HUMAN EVENTS'));
 const input=content(request.messages[index]);
 return {event:JSON.parse(input.split('\n')[1])[0],reply:request.messages.slice(index+1),
  context:JSON.parse(input.split('[CURRENT CONVERSATION WORKING SET]\n')[1])};
}
async function until(read,predicate){
 const deadline=Date.now()+15000;let value;
 while(Date.now()<deadline){value=await read();if(predicate(value))return value;await new Promise(resolve=>setTimeout(resolve,20));}
 assert.fail('Timed out: '+JSON.stringify(value));
}
async function fixture(t,{count=6,failRole,hold=false,acp=false,acpScenario='conversation',summarize=false,streamReplies=false,pilotReply}={}){
 const home=await mkdtemp(join(tmpdir(),'lake-dialogue-sdk-')),web=join(home,'web');
 await mkdir(web);await writeFile(join(web,'index.html'),'<html>dialogue fixture</html>');
 await writeFile(join(web,'group-chat.html'),'<html>guest group fixture</html>');
 const requests=[];let release;const gate=new Promise(resolve=>{release=resolve;});
 const provider=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const request=JSON.parse(Buffer.concat(chunks).toString());requests.push(request);
  const system=request.messages.filter(message=>message.role==='system').map(content).join('\n');
  const input=content([...request.messages].reverse().find(message=>message.role==='user'));
  const speaker=system.includes('personally responding in a shared conversation');
  let delta;
  if(speaker){
   const data=JSON.parse(input);
   if(hold)await gate;
   if(data.self.roleId===failRole){res.writeHead(401,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'synthetic dialogue failure',type:'authentication_error'}}));return;}
   delta={content:`${data.self.number}，${data.self.name}到！`};
  }else if(system.includes('summarizing a shared conversation')){
   const data=JSON.parse(input),missing=data.members.filter(member=>member.state!=='replied').map(member=>member.name);
   delta={content:`${data.replied} / ${data.total} 位干员已回应。${missing.length?'未回应：'+missing.join('、')+'。':'全部到齐。'}`};
  }else if(system.includes("Give the task's outcome")){
   delta={content:'已汇总本轮样例结果。'};
  }else if(pilotReply)delta=await pilotReply(pilotTurn(request),gate);
  else if(request.messages.some(message=>message.role==='tool'))delta={content:'已召集全部干员，请各自回应。'};
  else{
   const events=JSON.parse(input.match(/\[LAKE ADMITTED HUMAN EVENTS[^\n]*\n([^\n]+)/)[1]),event=events[0];
   delta=toolCall('convene_specialists',{event_id:event.id,part_key:'attendance',quote:event.text,instruction:'每位干员亲自回应',audience:'all',...(summarize===null?{}:{summarize})},'invite-'+event.id);
  }
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const send=part=>res.write('data: '+JSON.stringify({id:'dialogue-fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:part,finish_reason:null}]})+'\n\n');
  if(speaker&&streamReplies){
   send({role:'assistant'});
   for(const character of delta.content){send({content:character});await new Promise(resolve=>setTimeout(resolve,2));}
  }else send({role:'assistant',...delta});
  res.write('data: '+JSON.stringify({id:'dialogue-fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{},finish_reason:delta.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
 const codexHome=join(home,'local-codex');
 if(acp){await mkdir(codexHome);await writeFile(join(codexHome,'config.toml'),'model = "gpt-6.1-sol"\nmodel_reasoning_effort = "max"\n');await writeFile(join(codexHome,'auth.json'),JSON.stringify({tokens:{access_token:'synthetic-protocol-token'}}),{mode:0o600});}
 const app=await startLakeServer({home,codexHome,data:join(home,'data'),port:0,staticRoot:await realpath(web)});
 if(!acp)enableNativeSpecialistFixture(app.superagent);
 t.after(async()=>{release();await app.close();await new Promise(resolve=>provider.close(resolve));await rm(home,{recursive:true,force:true});});
 const api=async(path,method='GET',body,expected=200,token=app.token)=>{
  const response=await fetch(app.origin+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  const value=await response.json();assert.equal(response.status,expected,JSON.stringify(value));return value;
 };
 await api('/api/settings/model','PUT',{url:`http://127.0.0.1:${provider.address().port}/v1/chat/completions`,name:'fixture',apiKey:'synthetic-dialogue-key'});
 const project=await api('/api/projects','POST',{name:'isolated dialogue'}),pilot=await api(`/api/projects/${project.id}/superagent`,'POST',{});
 const launches=[];
 if(acp){
  const registry=app.agents.external.registry,root=registry.runtimeRoot();
  await mkdir(join(root,'node_modules/@openai/codex/bin'),{recursive:true});
  await writeFile(registry.engineEntry(),'// owned protocol fixture');
  await writeFile(join(root,'node_modules/@openai/codex/package.json'),JSON.stringify({version:'0.170.0'}));
  app.agents.external.launch=async(_profile,directory,_signal,mcp,model)=>{
   launches.push({mcp,model});
   return {executable:process.execPath,args:[join(__dirname,'test-fixtures/codex-app-server.cjs')],cwd:directory,env:{LAKE_TEST_ACP_SCENARIO:acpScenario,LAKE_TEST_ACP_SOCKET:mcp?.args.at(-1),
    ...(['group-partial-continuation','group-browser-progress'].includes(acpScenario)&&{LAKE_TEST_ACP_RELEASE_FILE:join(home,'release-first-report')})},observed:{model:model??'gpt-6.1-sol',modelProvider:'fixture',reasoningEffort:'max',authenticated:true,authMode:'chatgpt'}};
  };
  await registry.save(project.id,'codex',{enabled:true,expectedRevision:0,nodePath:process.execPath});
  await app.agents.external.probe(project.id,'codex',AbortSignal.timeout(5000));
 }
 const roles=Array.from({length:count},(_,i)=>({id:'role-'+i,projectId:project.id,roleKey:'fixture-'+i,name:'干员'+(i+1),duties:'亲自回应讨论',revision:1,execution:{kind:'native'}}));
 if(acp)for(const role of roles.slice(0,-1))role.execution={kind:'acp',agent:'codex',revision:1,model:{modelId:'gpt-6.1-sol'}};
 for(const role of roles)app.store.put('superRoles',role.id,role);
 const path=`/api/projects/${project.id}/superagent`;
 const start=()=>api(`/api/sessions/${pilot.routerSessionId}/messages`,'POST',{text:summarize?'全部干员亲自回应，最后请 Pilot 综合各位的意见。':summarize===false?'全部干员给我报数，各自回应即可。':'全部干员给我报数！'},202);
 return {app,api,project,pilot,roles,path,requests,launches,start,release,web};
}

test('LAN browser invitations bind to one group and isolate its dialogue',async t=>{
 const hasLan=Object.values(networkInterfaces()).flat().some(address=>address.family==='IPv4'&&!address.internal&&
  /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(address.address));
 if(!hasLan){t.skip('a private LAN address is required for the browser listener');return;}
 const f=await fixture(t,{count:3,pilotReply:({event,reply})=>{
  if(event.text==='全员报数'&&!reply.some(message=>message.role==='tool'))
   return toolCall('convene_specialists',{event_id:event.id,part_key:'guest-attendance',quote:event.text,instruction:'请各自报数',audience:'all'},'guest-'+event.id);
  return {content:event.text==='全员报数'?'已邀请群成员。':'收到访客问候。'};
 }});
 const roster=f.roles.slice(0,2).map((role,index)=>{
  const avatarId=['heron','beaver'][index];
  f.app.store.put('superRoles',role.id,{...role,avatarId});
  return {roleId:role.id,roleName:role.name,avatarId};
 });
 const [group,other]=await Promise.all([
  f.api(f.path+'/groups','POST',{title:'受邀群组',roleIds:f.roles.slice(0,2).map(role=>role.id),requestId:'guest-group'},201),
  f.api(f.path+'/groups','POST',{title:'另一群组',roleIds:f.roles.slice(1).map(role=>role.id),requestId:'other-guest-group'},201),
 ]);
 const path=f.path+'/groups/'+group.sessionId+'/browser-access';
 const otherPath=f.path+'/groups/'+other.sessionId+'/browser-access';
 f.app.store.addMessage(group.sessionId,'user','PRIVATE_GROUP_HISTORY_FIXTURE');
 const session=f.app.store.session(group.sessionId);
 f.app.store.put('sessions',session.id,{...session,options:{...session.options,userPrompt:'PRIVATE_GROUP_PROMPT_FIXTURE'}});
 assert.deepEqual(await f.api(path),{enabled:false,available:false});
 const workbench=await fetch(f.app.origin);
 assert.match(await workbench.text(),/dialogue fixture/);
 const link=new URL((await f.api(path,'POST',{})).inviteUrl);
 const token=link.hash.slice(1);
 assert.notEqual(link.origin,f.app.origin);
 assert.deepEqual(await f.api(path),{enabled:true,available:true});
 const guest=async({url=link,bearer=token,route='/api/chat',input,origin,status=200}={})=>{
  const response=await fetch(url.origin+route,{
   method:input===undefined?'GET':'POST',
   headers:{...(bearer&&{Authorization:'Bearer '+bearer}),...(origin&&{Origin:origin}),...(input!==undefined&&{'Content-Type':'application/json'})},
   body:input===undefined?undefined:JSON.stringify(input),
  });
  assert.equal(response.status,status);
  return response.json();
 };
 const page=await fetch(link.origin);
 assert.match(await page.text(),/guest group fixture/);
 assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 await mkdir(join(f.web,'providers'));
 const badge='<svg xmlns="http://www.w3.org/2000/svg"/>';
 await writeFile(join(f.web,'providers','claude.svg'),badge);
 await writeFile(join(f.web,'providers','other.svg'),badge);
 const icon=await fetch(link.origin+'/providers/claude.svg');
 assert.equal(icon.headers.get('content-type'),'image/svg+xml');
 assert.equal(await icon.text(),badge);
 assert.equal((await fetch(link.origin+'/providers/other.svg')).status,404);
 await guest({bearer:null,status:401});
 await guest({bearer:f.app.token,status:401});
 await guest({origin:'http://unrelated.invalid',status:403});
 await guest({route:'/api/bootstrap',status:404});
 await guest({route:'/api/sessions/'+other.sessionId+'/snapshot',status:404});
 await guest({route:'/api/gateway/connections',status:404});
 await f.api('/api/settings/gateway/connections','GET',undefined,401,token);
 const empty=await guest();
 assert.match(empty.threadId,/^[a-f0-9]{64}$/);
 assert.deepEqual(empty,{threadId:empty.threadId,title:group.title,members:roster.map(member=>member.roleName),roster,turns:[]});
 await guest({input:{text:'你好',requestId:'guest-invalid',sessionId:other.sessionId},status:400});
 const hello={text:'你好',requestId:'guest-message-01'};
 const [sent,retry]=await Promise.all([guest({input:hello,status:202}),guest({input:hello,status:202})]);
 assert.deepEqual(retry,sent);
 await guest({input:{...hello,text:'内容已改变'},status:409});
 const greeting=await until(guest,value=>value.turns[0]?.state==='answered');
 assert.equal(greeting.turns[0].id,sent.id);
 assert.deepEqual(greeting.turns[0].replies.map(({author,text})=>[author,text]),[['Pilot','收到访客问候。']]);
 await guest({input:{text:'全员报数',requestId:'guest-message-02'},status:202});
 const dialogue=await until(guest,value=>value.turns[0]?.state==='answered'&&value.turns.length===2);
 const specialistReplies=dialogue.turns[0].replies.filter(reply=>reply.specialist).sort((a,b)=>a.author.localeCompare(b.author));
 assert.deepEqual(specialistReplies.map(({author,specialist:{roleId,avatarId,agent}})=>({author,roleId,avatarId,agent})),
  roster.map(({roleId,roleName,avatarId})=>({author:roleName,roleId,avatarId,agent:'native'})));
 const [round]=dialogue.turns[0].rounds;
 assert.equal(round.state,'completed');
 assert.deepEqual(round.members.map(member=>member.roleId),roster.map(member=>member.roleId));
 assert.ok(round.members.every(member=>!('sessionId' in member)&&!('channelSessionId' in member)&&!('execution' in member)));
 for(const reply of specialistReplies){
  assert.equal(reply.conversation.id,round.id);
  assert.equal(reply.conversation.kind,'reply');
  assert.ok(round.members.some(member=>member.id===reply.specialist.memberId&&member.roleId===reply.specialist.roleId));
  assert.ok(reply.id&&reply.createdAt);
 }
 assert.ok(!JSON.stringify(dialogue).includes('PRIVATE_GROUP_'));
 assert.ok(f.requests.every(request=>!JSON.stringify(request).includes('PRIVATE_GROUP_')));
 const router=f.requests.find(request=>request.messages.some(message=>content(message).includes('browser guest conversation')));
 assert.match(router.messages.filter(message=>message.role==='system').map(content).join('\n'),/You are Lake, the user's assistant and coordinator/);
 assert.deepEqual(router.tools.map(tool=>tool.function.name).sort(),
  ['convene_specialists','inspect_specialist_conversation','list_resource_config','list_specialists','manage_resource','read_super_object','route_work','search_super_tasks']);
 const {capabilities}=pilotTurn(router).context;
 assert.ok(capabilities.workerTools.includes('Bash'));
 assert.ok(capabilities.workerTools.includes('call_mcp_tool'));
 assert.equal(f.app.store.list('superGoals').length,0);
 assert.equal(f.app.store.list('superOperations').length,0);
 const snapshot=await f.api('/api/sessions/'+group.sessionId+'/snapshot');
 assert.equal(snapshot.messages.filter(message=>message.id===sent.id&&message.external?.kind==='web').length,1);
 assert.ok(snapshot.messages.some(message=>message.replyToMessageId===sent.id&&message.text==='收到访客问候。'));
 assert.deepEqual((await f.api('/api/sessions/'+other.sessionId+'/snapshot')).messages,[]);

 const otherLink=new URL((await f.api(otherPath,'POST',{})).inviteUrl);
 assert.deepEqual((await guest({url:otherLink,bearer:otherLink.hash.slice(1)})).turns,[]);
 await guest({url:otherLink,bearer:otherLink.hash.slice(1),route:'/api/chat?cursor='+sent.id,status:400});
 const rotated=new URL((await f.api(path,'POST',{})).inviteUrl);
 await guest({status:401});
 assert.deepEqual((await guest({url:rotated,bearer:rotated.hash.slice(1)})).turns,[]);
 assert.equal((await f.api(path,'DELETE')).enabled,false);
 await guest({url:rotated,bearer:rotated.hash.slice(1),status:401});
 assert.equal((await guest({url:otherLink,bearer:otherLink.hash.slice(1)})).title,other.title);
});

test('HTTP and actual SDK deliver six independent replies without another Pilot summary call for roll call',async t=>{
 const f=await fixture(t);await f.start();
 const state=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.state==='completed'),round=state.conversations[0];
 assert.equal(round.members.length,6);assert.ok(round.members.every(member=>member.state==='replied'));
 assert.equal(new Set(round.members.map(member=>member.sessionId)).size,6);
 const snapshot=await f.api(`/api/sessions/${f.pilot.routerSessionId}/snapshot`),messages=snapshot.messages.filter(message=>message.conversation?.id===round.id);
 assert.equal(messages.length,6);assert.deepEqual(new Set(messages.filter(message=>message.author).map(message=>message.author.roleId)),new Set(f.roles.map(role=>role.id)));
 assert.ok(messages.every(message=>message.conversation.kind==='reply'));assert.equal(round.summaryRequested,false);
 assert.equal(f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&content(message).includes('summarizing a shared conversation'))).length,0);
 assert.equal(f.app.store.list('superGoals').length,0);assert.equal(f.app.store.list('superOperations').length,0);
 const speakers=f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&content(message).includes('personally responding in a shared conversation')));
 assert.equal(speakers.length,6);assert.ok(speakers.every(request=>!request.tools?.length));
 for(const member of round.members){const channel=await f.api(`/api/sessions/${member.channelSessionId}/channel`);assert.equal(channel.entries.filter(entry=>entry.message?.conversation?.id===round.id).length,1);}
 await f.api(`/api/sessions/${round.members[0].sessionId}/messages`,'POST',{text:'forged'},409);
});

test('the specialist form creates one project-local profile and channel without starting work',async t=>{
 const f=await fixture(t,{count:0});
 const input={name:'  发布核对专员  ',duties:'核对发布清单\n汇报证据',avatarId:'beaver',requestId:'create-beaver'};
 const route=f.path+'/specialists';
 await f.api(route,'POST',{...input,avatarId:'unknown-animal'},400);
 await f.api(route,'POST',{...input,duties:'  '},400);
 await f.api(route,'POST',{...input,execution:{kind:'native'}},400);
 assert.deepEqual((await f.api(f.path)).channels,[]);
 const [channel,retried]=await Promise.all([f.api(route,'POST',input,201),f.api(route,'POST',input,201)]);
 assert.deepEqual(retried,channel);
 assert.equal(channel.roleName,'发布核对专员');
 assert.equal(channel.duties,input.duties);
 assert.equal(channel.avatarId,'beaver');
 assert.equal(channel.projectId,f.project.id);
 assert.equal(channel.execution.agent,'codex');
 await f.api(route,'POST',{...input,name:'修改名称'},409);
 const workspace=await f.api(f.path);
 assert.deepEqual(workspace.channels,[channel]);
 assert.deepEqual(workspace.workers,[]);
 assert.deepEqual(f.app.store.list('superInputs'),[]);
 assert.deepEqual(f.requests,[]);
 const session=f.app.store.session(channel.sessionId);
 assert.equal(session.workspaceRole,'role');
 assert.equal(session.title,channel.roleName);

 const other=await f.api('/api/projects','POST',{name:'另一项目'});
 const otherPath=`/api/projects/${other.id}/superagent`;
 assert.deepEqual((await f.api(otherPath)).channels,[]);
 const otherChannel=await f.api(otherPath+'/specialists','POST',input,201);
 assert.notEqual(otherChannel.roleId,channel.roleId);
 assert.equal(otherChannel.projectId,other.id);
});

test('specialist profile edits update fixed group members and preserve original message authors',async t=>{
 const f=await fixture(t,{count:0});
 const original=await f.api(f.path+'/specialists','POST',{name:'检查专员',duties:'检查任务记录',avatarId:'beaver',requestId:'inspection'},201);
 const teammate=await f.api(f.path+'/specialists','POST',{name:'协作专员',duties:'汇报复核证据',avatarId:'rabbit',requestId:'collaboration'},201);
 const roleIds=[original.roleId,teammate.roleId];
 const group=await f.api(f.path+'/groups','POST',{title:'协作群',roleIds,requestId:'create-group'},201);
 const history={id:'original-reply',sessionId:group.sessionId,role:'assistant',text:'已完成检查。',createdAt:new Date().toISOString(),
  author:{kind:'specialist',name:original.roleName,roleId:original.roleId,workerId:'old-worker',sessionId:original.sessionId}};
 f.app.store.put('messages',history.id,history);
 const profile={name:'  巡检专员  ',duties:'复核当前项目的运行状态',expectedRevision:original.roleRevision};
 const rolePath=f.path+'/specialists/'+original.roleId;
 const other=await f.api('/api/projects','POST',{name:'另一项目'});
 await f.api(`/api/projects/${other.id}/superagent/specialists/${original.roleId}`,'PATCH',profile,404);
 await f.api(rolePath,'PATCH',{...profile,execution:{kind:'native'}},400);

 const saved=await f.api(rolePath,'PATCH',profile);
 assert.equal(saved.roleId,original.roleId);
 assert.equal(saved.sessionId,original.sessionId);
 assert.equal(saved.roleRevision,original.roleRevision+1);
 assert.equal(saved.roleName,'巡检专员');
 assert.equal(saved.duties,profile.duties);
 await f.api(rolePath,'PATCH',{...profile,name:'迟到的修改'},409);

 const session=await f.api(`/api/sessions/${original.sessionId}`);
 assert.equal(session.title,saved.roleName);
 const state=await f.api(f.path);
 assert.deepEqual(state.channels.find(channel=>channel.roleId===original.roleId),saved);
 assert.deepEqual(state.chatGroups[0].members.map(member=>member.roleId),roleIds);
 assert.deepEqual(state.chatGroups[0].members.map(member=>[member.roleName,member.duties]),
  [[saved.roleName,saved.duties],[teammate.roleName,teammate.duties]]);
 assert.deepEqual(f.app.store.messages(group.sessionId).find(message=>message.id===history.id),history);
 assert.equal(f.requests.length,0);
});

test('Lake main chat can create a specialist and a fixed group, and group chat cannot create either',async t=>{
 const create='创建证据核对专员，头像用河狸，负责核对发布清单。请把它和干员1加入新群「发布复核群」。';
 const denied='在本群创建临时专员，并新建一个群组';
 const f=await fixture(t,{count:2,acp:true,pilotReply:({event,reply})=>{
  const source={event_id:event.id,quote:event.text};
  if(event.text===denied){
   if(reply.some(message=>message.role==='tool'))return {content:'请在 Lake 主对话新建专员和群组。'};
   return toolCall('route_work',{...source,part_key:'new-role',action:'create',role_key:'unexpected-specialist',
    new_specialist:{name:'临时专员',duties:'核对发布清单'},title:'检查清单',reason:'测试群组不能隐式创建角色'},'group-attempt');
  }
  const result=id=>reply.find(message=>message.role==='tool'&&message.tool_call_id===id);
  const created=result('save-specialist');
  if(!created)return toolCall('manage_specialist',{...source,part_key:'specialist',action:'create',role_key:'evidence-review',
   name:'证据核对专员',duties:'核对发布清单',avatar_id:'beaver'},'save-specialist');
  const specialist=JSON.parse(content(created));
  const group={...source,part_key:'release-review',title:'发布复核群',role_ids:[specialist.id,'role-0']};
  if(!result('save-group'))return toolCall('create_chat_group',group,'save-group');
  if(!result('retry-group'))return toolCall('create_chat_group',group,'retry-group');
  const saved=JSON.parse(content(result('save-group')));
  assert.deepEqual(JSON.parse(content(result('retry-group'))),saved);
  return {content:`已创建${saved.title}。`};
 }});
 const watch=new AbortController();
 const changes=await fetch(f.app.origin+'/api/jumpserver/events',{headers:{Authorization:`Bearer ${f.app.token}`},signal:watch.signal});
 assert.equal(changes.status,200);
 const catalog=changes.body.getReader();
 await catalog.read();
 const pilotSession=`/api/sessions/${f.pilot.routerSessionId}`;
 try{
  await f.api(pilotSession+'/messages','POST',{text:create},202);
  let previousApprovalId;
  for(const groupCount of [0,1]){
   const {pending}=await until(()=>f.api(pilotSession+'/ai'),view=>view.pending?.call.name==='create_chat_group'&&view.pending.id!==previousApprovalId);
   assert.equal(f.app.store.list('superChatGroups').length,groupCount);
   previousApprovalId=pending.id;
   await f.api(pilotSession+'/ai/decision','POST',{id:pending.id,accept:true});
  }
  await until(()=>f.api(pilotSession+'/snapshot'),view=>view.messages.some(message=>message.text==='已创建发布复核群。'));
  const change=await Promise.race([catalog.read(),new Promise(resolve=>{
   const timer=setTimeout(()=>resolve({}),1600);timer.unref();
  })]);
  assert.match(Buffer.from(change.value??[]).toString(),/event: catalog/);
 }finally{watch.abort();}
 const workspace=await f.api(f.path),specialist=workspace.channels.find(row=>row.roleName==='证据核对专员');
 assert.equal(specialist.avatarId,'beaver');
 assert.equal(workspace.chatGroups.length,1);
 const [group]=workspace.chatGroups;
 assert.deepEqual(group.members.map(member=>member.roleId),[specialist.roleId,'role-0']);
 assert.ok((await f.api('/api/catalog')).sessions.some(session=>session.id===group.sessionId&&session.workspaceRole==='group'));
 assert.ok(f.requests.some(request=>request.tools?.some(tool=>tool.function.name==='create_chat_group')));
 assert.deepEqual(f.app.store.messages(group.sessionId),[]);

 const groupSession=`/api/sessions/${group.sessionId}`;
 await f.api(groupSession+'/messages','POST',{text:denied},202);
 await until(()=>f.api(groupSession+'/snapshot'),view=>view.messages.some(message=>message.text==='请在 Lake 主对话新建专员和群组。'));
 const groupRequests=f.requests.filter(request=>pilotTurn(request).event.text===denied);
 assert.ok(groupRequests.length);
 assert.match(groupRequests[0].messages.filter(message=>message.role==='system').map(content).join('\n'),/You are Lake, the user's assistant and coordinator/);
 assert.ok(groupRequests.every(request=>!request.tools?.some(tool=>['create_chat_group','manage_specialist'].includes(tool.function.name))));
 assert.match(JSON.stringify(groupRequests.map(pilotTurn).flatMap(turn=>turn.reply)),/群组只可派单给固定成员/);
 const after=await f.api(f.path);
 assert.equal(after.chatGroups.length,1);
 assert.equal(after.channels.length,workspace.channels.length);
 for(const table of ['superGoals','superWorkers','acpRuns'])assert.equal(f.app.store.list(table).length,0,table);
});

test('groups save a fixed roster and use separate continuous Pilot conversations',async t=>{
 const f=await fixture(t,{count:3,pilotReply:async({event},gate)=>{
  if(event.text==='各位好')await gate;
  return {content: `Pilot 收到「${event.text}」。`};
 }});
 const roleIds=f.roles.slice(0,2).map(role=>role.id);
 const input={title:'运维协作群',roleIds,requestId:'group-a'};
 const group=await f.api(f.path+'/groups','POST',input,201);
 assert.deepEqual(await f.api(f.path+'/groups','POST',input,201),group);
 await f.api(f.path+'/groups','POST',{...input,title:'不同的群名'},409);
 await f.api(f.path+'/groups','POST',{...input,requestId:'empty',roleIds:[]},400);
 const single=await f.api(f.path+'/groups','POST',{...input,title:'个人工作群',requestId:'single',roleIds:roleIds.slice(0,1)},201);
 assert.deepEqual(single.members.map(member=>member.roleId),roleIds.slice(0,1));
 const other=await f.api(f.path+'/groups','POST',{title:'发布协调群',roleIds:f.roles.slice(1).map(role=>role.id),requestId:'group-b'},201);
 const foreign=await f.api('/api/projects','POST',{name:'another project'});
 const foreignPath=`/api/projects/${foreign.id}/superagent/groups`;
 await f.api(foreignPath,'POST',input,404);
 assert.deepEqual(group.members.map(member=>member.roleId),roleIds);
 assert.ok((await f.api('/api/catalog')).sessions.some(session=>session.id===group.sessionId&&session.workspaceRole==='group'));

 const send=f.path+'/groups/'+group.sessionId+'/messages';
 const request={text:'各位好',requestId:'first'};
 const first=await f.api(send,'POST',request,202);
 assert.equal((await f.api(send,'POST',request,202)).id,first.id);
 await f.api(send,'POST',{...request,text:'不同的消息'},409);
 await f.api(foreignPath+'/'+group.sessionId+'/messages','POST',request,404);
 await until(()=>f.requests,requests=>requests.length===1);
 const groupPath=`/api/sessions/${group.sessionId}`;
 const second=await f.api(groupPath+'/messages','POST',{text:'结合前文继续'},202);
 assert.equal(second.pilotSessionId,group.sessionId);
 assert.deepEqual((await f.api(groupPath+'/snapshot')).messages.map(message=>message.id),[first.id,second.id]);
 f.release();
 const settled=await until(()=>f.api(groupPath+'/snapshot'),result=>result.messages.filter(message=>message.role==='assistant').length===2);
 assert.deepEqual(settled.messages.filter(message=>message.role==='assistant').map(message=>[message.text,message.replyToMessageId]),[
  ['Pilot 收到「各位好」。',first.id],['Pilot 收到「结合前文继续」。',second.id],
 ]);
 assert.equal(settled.chatGroupRounds?.length??0,0);
 assert.deepEqual((await f.api(f.path)).conversations,[]);
 assert.deepEqual(f.app.store.messages(f.pilot.routerSessionId),[]);
 assert.equal((await f.api(f.path)).chatGroups.find(row=>row.sessionId===group.sessionId).latest.text,settled.messages.at(-1).text);
 assert.deepEqual(f.app.store.messages(other.sessionId),[]);

 const otherPath=`/api/sessions/${other.sessionId}`;
 await f.api(otherPath+'/messages','POST',{text:'这是发布群的首条消息'},202);
 await until(()=>f.api(otherPath+'/snapshot'),result=>result.messages.some(message=>message.role==='assistant'));
 const turns=f.requests.map(pilotTurn);
 assert.ok(turns.find(turn=>turn.event.text==='结合前文继续').context.dialogue.some(message=>message.text===request.text));
 const otherContext=turns.find(turn=>turn.event.text==='这是发布群的首条消息').context;
 assert.ok(otherContext.dialogue.every(message=>message.sourceSessionId===other.sessionId));
 assert.deepEqual(new Set(otherContext.specialists.items.map(role=>role.id)),new Set(other.members.map(member=>member.roleId)));
 assert.ok(f.requests.every(request=>request.tools?.some(tool=>tool.function?.name==='route_work')&&
  !request.tools?.some(tool=>tool.function?.name==='manage_specialist')));
 for(const table of ['superGoals','superOperations','acpRuns'])assert.equal(f.app.store.list(table).length,0,table);
});

test('editing group members and basic information preserves committed replies and changes future invitations',async t=>{
 const f=await fixture(t,{count:3,hold:true,pilotReply:({event,reply})=>{
  if(reply.some(message=>message.role==='tool'))return {content:'已召集本群成员。'};
  return toolCall('convene_specialists',{event_id:event.id,quote:event.text,part_key:'group-edit-test',
   instruction:'每位群成员亲自回应',audience:'all',summarize:false},'invite-'+event.id);
 }});
 const group=await f.api(f.path+'/groups','POST',{title:'值班群',roleIds:['role-0','role-1'],requestId:'edit-group'},201);
 const path=f.path+'/groups/'+group.sessionId;
 const sessionPath='/api/sessions/'+group.sessionId;
 const initial=await f.api(sessionPath+'/messages','POST',{text:'请原名单的成员分别回应'},202);
 const readRound=async sourceMessageId=>(await f.api(f.path)).conversations.find(round=>round.sourceMessageId===sourceMessageId);
 await until(()=>readRound(initial.id),round=>round?.members.length===2&&round.members.every(member=>member.state==='running'));

 const foreign=await f.api('/api/projects','POST',{name:'另一个项目'});
 f.app.store.put('superRoles','foreign-role',{...f.roles[0],id:'foreign-role',projectId:foreign.id});
 const newMembers={expectedRevision:1,roleIds:['role-0','role-2']};
 await f.api(`/api/projects/${foreign.id}/superagent/groups/${group.sessionId}`,'PATCH',{expectedRevision:1,title:'其他项目覆盖'},404);
 await f.api(path,'PATCH',{expectedRevision:1,title:'整次保存应回滚',roleIds:['role-0','foreign-role']},404);
 await f.api(path,'PATCH',{expectedRevision:1,roleIds:[]},400);
 await f.api(path,'PATCH',{expectedRevision:1,roleIds:['role-0','role-0']},400);
 assert.equal((await f.api(sessionPath)).title,group.title);
 const edited=await f.api(path,'PATCH',newMembers);
 assert.equal(edited.revision,2);
 assert.deepEqual(edited.members.map(member=>member.roleId),['role-0','role-2']);
 assert.equal((await f.api(path,'PATCH',newMembers)).revision,edited.revision,'a repeated saved change is idempotent');
 await f.api(path,'PATCH',{expectedRevision:1,roleIds:['role-0','role-1']},409);
 const information=await f.api(path,'PATCH',{expectedRevision:2,title:'周末值班群',description:'例行工作交接'});
 assert.equal(information.revision,3);
 assert.equal(information.description,'例行工作交接');
 const narrowed=await f.api(path,'PATCH',{expectedRevision:3,roleIds:['role-0']},200);
 assert.equal(narrowed.revision,4);
 assert.deepEqual(narrowed.members.map(member=>member.roleId),['role-0']);
 const restoredGroup=await f.api(path,'PATCH',{expectedRevision:4,roleIds:['role-0','role-2']},200);
 assert.equal(restoredGroup.revision,5);
 assert.equal(restoredGroup.sessionId,group.sessionId);
 assert.equal((await f.api(sessionPath+'/snapshot')).session.title,'周末值班群');
 assert.equal((await f.api('/api/catalog')).sessions.find(row=>row.id===group.sessionId).title,'周末值班群');
 const saved=(await f.api(f.path)).chatGroups.find(row=>row.sessionId===group.sessionId);
 assert.deepEqual([saved.title,saved.description,saved.members,saved.revision],[restoredGroup.title,restoredGroup.description,restoredGroup.members,restoredGroup.revision]);

 f.release();
 const original=await until(()=>readRound(initial.id),round=>round?.state==='completed');
 assert.deepEqual(original.members.map(member=>[member.roleId,member.state]),[['role-0','replied'],['role-1','replied']]);
 const next=await f.api(sessionPath+'/messages','POST',{text:'请现在的群成员分别回应'},202);
 const following=await until(()=>readRound(next.id),round=>round?.state==='completed');
 assert.deepEqual(following.members.map(member=>[member.roleId,member.state]),[['role-0','replied'],['role-2','replied']]);
 const messages=(await f.api(sessionPath+'/snapshot')).messages;
 assert.ok(messages.some(message=>message.id===initial.id));
 assert.ok(messages.some(message=>message.conversation?.sourceMessageId===initial.id&&message.author?.roleId==='role-1'));
});

test('Lake and two groups bind their own Pilot models and can save while another group is replying', async t => {
 const f = await fixture(t, {count: 2, pilotReply: async ({event}, gate) => {
  if (event.text === 'group A') await gate;
  return {content: `收到 ${event.text}`};
 }});
 const roleIds = f.roles.map(role => role.id);
 const groupA = await f.api(f.path + '/groups', 'POST', {title: '甲群', roleIds, requestId: 'model-a'}, 201);
 const groupB = await f.api(f.path + '/groups', 'POST', {title: '乙群', roleIds, requestId: 'model-b'}, 201);
 const provider = (await f.api('/api/settings/providers')).providers[0];
 for (const name of ['model-a', 'model-b', 'model-lake']) {
  provider.models.push({id: name, name, enabled: true, reasoningCapability: {levels: ['low', 'high']}});
 }
 await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
 const paths = [groupA.sessionId, groupB.sessionId, f.pilot.routerSessionId].map(id => `/api/sessions/${id}`);
 const save = (index, modelId, status = 200) => f.api(paths[index] + '/ai/model', 'POST', {providerId: provider.id, modelId}, status);
 const send = (index, text) => f.api(paths[index] + '/messages', 'POST', {text, ignoreProjectMemory: true}, 202);
 const stateA = await save(0, 'model-a');
 await f.api(paths[0] + '/ai/reasoning', 'POST', {modelId: stateA.modelId, effort: 'low'});
 await send(0, 'group A');
 await until(() => f.requests, requests => requests.length === 1);
 await save(0, 'model-b', 409);
 const stateB = await save(1, 'model-b');
 const stateLake = await save(2, 'model-lake');
 await f.api(paths[1] + '/ai/reasoning', 'POST', {modelId: stateB.modelId, effort: 'high'});
 f.release();
 await send(1, 'group B');
 await send(2, 'Lake');
 for (const path of paths) await until(() => f.api(path + '/snapshot'), snap => snap.messages.some(message => message.role === 'assistant'));
 assert.deepEqual(f.requests.map(request => [pilotTurn(request).event.text, request.model, request.reasoning_effort]), [
  ['group A', 'model-a', 'low'], ['group B', 'model-b', 'high'], ['Lake', 'model-lake', undefined],
 ]);
 for (const [index, state] of [stateA, stateB, stateLake].entries()) {
  assert.deepEqual((await f.api(paths[index] + '/snapshot')).model, state);
 }
 assert.equal((await f.api('/api/bootstrap')).modelName, 'fixture');
});

test('an explicit group invitation uses text-only Codex for the selected roster',async t=>{
 const f=await fixture(t,{count:3,acp:true});
 const group=await f.api(f.path+'/groups','POST',{title:'协作讨论',roleIds:f.roles.slice(0,2).map(role=>role.id),requestId:'codex-group'},201);
 await f.api(`/api/sessions/${group.sessionId}/messages`,'POST',{text:'请本群成员分别回应'},202);
 const state=await until(()=>f.api(f.path),result=>result.conversations.some(round=>round.sessionId===group.sessionId&&round.state==='completed'));
 const round=state.conversations.find(round=>round.sessionId===group.sessionId);
 const view=await f.api(`/api/sessions/${group.sessionId}/snapshot`);
 const replies=view.messages.filter(message=>message.conversation?.kind==='reply');
 assert.equal(replies.length,2);
 assert.deepEqual(new Set(replies.map(reply=>reply.author.roleId)),new Set(group.members.map(member=>member.roleId)));
 assert.ok(replies.every(reply=>reply.author.execution.kind==='acp'));
 assert.ok(f.launches.every(launch=>launch.mcp===undefined));
 const runs=f.app.store.list('acpRuns');
 assert.equal(new Set(runs.map(run=>run.externalSessionId)).size,2);
 assert.ok(runs.every(run=>run.purpose==='conversation'&&run.conversationId===round.id));
 assert.deepEqual(f.app.store.messages(f.pilot.routerSessionId),[]);
});

test('a browser group isolates messages, execution steps and reports by source IP',async t=>{
 const lan=Object.values(networkInterfaces()).flat().some(address=>address.family==='IPv4'&&!address.internal&&
  /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(address.address));
 if(!lan){t.skip('a private LAN address is required for the browser listener');return;}
 const firstText='请核对项目目录。',secondText='访客 B 的独立请求。',reviewText='回顾刚才的记录。';
 const f=await fixture(t,{count:2,acp:true,acpScenario:'group-browser-progress',pilotReply:({event,reply})=>{
  if(event.text!==firstText)return {content:`已收到 ${event.text}`};
  if(reply.some(message=>message.role==='tool'))return {content:'已请核对专员处理。'};
  return toolCall('route_work',{event_id:event.id,part_key:'inspect',action:'create',role_id:'role-0',
   title:'核对项目目录',quote:event.text,reason:'查询项目目录'},'dispatch-'+event.id);
 }});
 const group=await f.api(f.path+'/groups','POST',{title:'共享执行验证群',roleIds:['role-0','role-1'],requestId:'browser-process-group'},201);
 const view=f.app.store.view(group.sessionId);
 view.cards.push({id:'private-route',type:'message',status:'completed',at:new Date().toISOString(),
  content:'PRIVATE_WORKBENCH_PROCESS',data:{root_turn_id:'private-root',source_message_id:'private-message'}});
 f.app.store.put('views',group.sessionId,view);
 const access=f.path+'/groups/'+group.sessionId+'/browser-access';
 const link=new URL((await f.api(access,'POST',{})).inviteUrl);
 const {id:shareId}=f.app.store.require('browserGroupShares',group.sessionId);
 const external={kind:'web',connectionId:shareId,connectionName:'浏览器访客',threadId:shareId,clientMessageId:'legacy-message'};
 const legacy=f.app.store.addMessage(group.sessionId,'user','LEGACY_SHARED_HISTORY',{external});
 f.app.store.put('superInputs','legacy-browser-event',{id:'legacy-browser-event',projectId:f.project.id,sessionId:group.sessionId,
  messageId:legacy.id,payload:legacy.text,external,disposition:'routed',receivedAt:legacy.createdAt,revision:1,ignoreMemory:true});
 function client(localAddress){
  return async ({input,headers,route='/api/chat',status=input?202:200}={})=>{
   const response=await new Promise((resolve,reject)=>{
    const req=httpRequest(new URL(route,link),{localAddress,agent:false,method:input?'POST':'GET',
     headers:{Authorization:'Bearer '+link.hash.slice(1),...(input&&{'Content-Type':'application/json'}),...headers}},resolve);
    req.on('error',reject).end(input&&JSON.stringify(input));
   });
   assert.equal(response.statusCode,status);
   const chunks=[];for await(const chunk of response)chunks.push(chunk);
   return JSON.parse(Buffer.concat(chunks).toString());
  };
 }
 const guest=client(link.hostname),otherGuest=client('127.0.0.1');
 const [first,second]=await Promise.all([guest(),otherGuest()]);
 assert.notEqual(first.threadId,second.threadId);
 assert.deepEqual(first.turns,[]);
 assert.deepEqual(second.turns,[]);
 const requestId='browser-process-fixture';
 const firstInput={text:firstText,requestId},secondInput={text:secondText,requestId};
 const [sent,otherSent]=await Promise.all([guest({input:firstInput}),otherGuest({input:secondInput})]);
 assert.notEqual(sent.id,otherSent.id);
 assert.deepEqual(await guest({input:firstInput}),sent);
 assert.deepEqual(await otherGuest({input:secondInput}),otherSent);
 const otherView=await until(otherGuest,page=>page.turns[0]?.state==='answered');
 assert.deepEqual(otherView.turns.map(turn=>turn.id),[otherSent.id]);
 assert.deepEqual(await otherGuest({headers:{'X-Forwarded-For':link.hostname,Forwarded:`for=${link.hostname}`}}),otherView);
 await otherGuest({route:'/api/chat?cursor='+sent.id,status:400});
 await otherGuest({input:{text:'来自旧会话的草稿',requestId:'stale-thread-draft'},headers:{'X-Lake-Chat-Thread':first.threadId},status:409});
 assert.deepEqual(await otherGuest(),otherView);

 const live=await until(guest,page=>page.turns[0]?.workers?.[0]?.process?.cards.some(card=>
  card.data?.codex_activity?.some(item=>item.kind==='integration'&&item.status==='completed')));
 const [turn]=live.turns,[worker]=turn.workers;
 assert.equal(live.turns.length,1);
 assert.equal(turn.id,sent.id);
 assert.equal(turn.state,'pending');
 assert.equal(turn.timing.status,'completed');
 assert.ok(turn.pilot.cards.some(card=>card.title==='route_work'));
 assert.equal(worker.roleId,'role-0');
 assert.equal(worker.execution.backend.agent,'codex');
 const operation=worker.process.cards.find(card=>card.data?.source==='external_agent');
 assert.ok(operation.data.codex_activity.some(item=>item.kind==='text'&&item.text==='正在核对项目目录。'));
 assert.doesNotMatch(JSON.stringify(live),/PRIVATE_WORKBENCH_PROCESS|external_session_id|"arguments"|"output"/);
 const savedWorker=(await f.api(f.path)).workers.find(row=>row.id===worker.id);
 assert.ok(!JSON.stringify(live).includes(savedWorker.sessionId));
 await writeFile(join(f.app.store.home,'release-first-report'),'release');
 const settled=await until(guest,page=>page.turns[0]?.replies.some(reply=>reply.specialist?.roleId==='role-0'));
 const report=settled.turns[0].replies.find(reply=>reply.specialist);
 assert.equal(report.text,'项目目录已核对。\n\n### 核对结果\n\n- 已读取项目文件清单。\n\n### 待确认\n\n- 文件内容待逐项核对。');
 assert.ok(report.codexActivity.some(item=>item.kind==='integration'&&item.status==='completed'));
 assert.equal(settled.turns[0].workers[0].pilotReport.messageId,report.id);
 assert.deepEqual(await otherGuest(),otherView);
 const review=await guest({input:{text:reviewText,requestId:'browser-process-review'},headers:{'X-Lake-Chat-Thread':first.threadId}});
 const reopened=await until(guest,page=>page.turns[0]?.id===review.id&&page.turns[0].state==='answered');
 assert.equal(reopened.threadId,first.threadId);
 assert.deepEqual(reopened.turns.map(turn=>turn.id),[review.id,sent.id]);
 for(const request of f.requests){
  const {event}=pilotTurn(request),serialized=JSON.stringify(request);
  assert.ok(!serialized.includes(legacy.text));
  assert.ok(!serialized.includes(event.text===secondText?firstText:secondText));
  if(event.text===secondText)assert.ok(!serialized.includes(report.text));
  if(event.text===reviewText)assert.ok(serialized.includes(firstText));
 }
 const snapshot=await f.api('/api/sessions/'+group.sessionId+'/snapshot');
 assert.ok([sent.id,otherSent.id,legacy.id,report.id].every(id=>snapshot.messages.some(message=>message.id===id)));
 await f.api(access,'DELETE');
 await Promise.all([guest({status:401}),otherGuest({status:401})]);
});

test('group Pilot runs Codex work for a member and keeps the task, events and report in that group',async t=>{
 const f=await fixture(t,{count:3,acp:true,acpScenario:'group-work',pilotReply:({event,reply})=>{
  if(reply.some(message=>message.role==='tool'))return {content:'已处理分派请求。'};
  return toolCall('route_work',{event_id:event.id,part_key:'inspect',action:'create',role_id:event.text.startsWith('群外')?'role-2':'role-0',
   title:'核对项目目录',quote:event.text,reason:'用户请求核对项目目录'},'dispatch-'+event.id);
 }});
 const group=await f.api(f.path+'/groups','POST',{title:'协作讨论',roleIds:['role-0','role-1'],requestId:'group-work'},201);
 const other=await f.api(f.path+'/groups','POST',{title:'其他讨论',roleIds:['role-0','role-2'],requestId:'other-work'},201);
 const path=`/api/sessions/${group.sessionId}`;
 const label='@干员3';
 await f.api(path+'/messages','POST',{text:label,mentions:[{kind:'role',id:'role-2',label,start:0,end:label.length}]},403);
 const refused=await f.api(path+'/messages','POST',{text:'群外专员核对项目目录'},202);
 await until(()=>f.api(path+'/snapshot'),view=>view.messages.some(message=>message.role==='assistant'));
 assert.equal(f.app.store.list('superWorkers').length,0);
 assert.match(JSON.stringify(f.requests.map(pilotTurn).find(turn=>turn.event.text===refused.text&&turn.reply.some(row=>row.role==='tool'))?.reply),/群组只可派单给固定成员/);

 const request=await f.api(path+'/messages','POST',{text:'请群内专员核对项目目录'},202);
 const view=await until(()=>f.api(path+'/snapshot'),result=>result.messages.some(message=>message.author?.kind==='specialist'&&message.replyToMessageId===request.id));
 const report=view.messages.find(message=>message.author?.kind==='specialist');
 const {workers}=await f.api(f.path);
 assert.equal(workers.length,1);
 const [worker]=workers;
 assert.equal(worker.roleId,'role-0');
 assert.equal(worker.pilotSessionId,group.sessionId);
 assert.equal(worker.sourceSessionId,group.sessionId);
 assert.equal(worker.pilotSourceMessageId,request.id);
 assert.equal(worker.pilotReport.messageId,report.id);
 assert.equal(report.author.execution.kind,'acp');
 assert.match(report.text,/读取实际项目文件/);
 assert.equal(f.launches.filter(launch=>launch.mcp).length,1);
 assert.equal((await f.api(`/api/sessions/${worker.sessionId}/snapshot`)).superagent.pilotSessionId,group.sessionId);
 assert.deepEqual(f.app.store.messages(f.pilot.routerSessionId),[]);
 assert.deepEqual(f.app.store.messages(other.sessionId),[]);

 for(const session of [f.pilot.routerSessionId,other.sessionId]){
  await f.api(`/api/sessions/${session}/messages`,'POST',{text:'继续已有任务',taskId:worker.task.taskId},404);
  await f.api(`/api/sessions/${session}/events?worker=${worker.sessionId}`,'GET',undefined,404);
 }
 const controller=new AbortController();
 try {
  const stream=await fetch(`${f.app.origin}${path}/events?worker=${worker.sessionId}`,{
   headers:{Authorization:`Bearer ${f.app.token}`},signal:controller.signal});
  assert.equal(stream.status,200);
  assert.match(stream.headers.get('Content-Type'),/text\/event-stream/);
 } finally {controller.abort();}
 const followup=await f.api(path+'/messages','POST',{text:'继续已有任务',taskId:worker.task.taskId},202);
 assert.equal(followup.taskReference.taskId,worker.task.taskId);
});

test('group retries wait for the partial report and continue the same external Worker with the newly configured model',async t=>{
 const f=await fixture(t,{count:2,acp:true,acpScenario:'group-partial-continuation',pilotReply:({event,reply,context})=>{
  if(reply.some(message=>message.role==='tool'))return {content:'已处理本轮请求。'};
  const current={event_id:event.id,part_key:'inspect',role_id:'role-0',quote:event.text,reason:'核对同一个项目目录'};
  if(event.text!=='再试试')return toolCall('route_work',{...current,action:'create',title:'核对项目文件'},'dispatch-'+event.id);
  const focus=context.focus.find(task=>task.canContinuePartial);
  if(focus)return toolCall('route_work',{...current,action:'followup',task_id:focus.task.id},'retry-'+event.id);
  return {content:'没有找到正在续办的任务。'};
 }});
 const group=await f.api(f.path+'/groups','POST',{title:'排查讨论',roleIds:['role-0','role-1'],requestId:'partial-retry'},201);
 const path=`/api/sessions/${group.sessionId}`;
 await f.api(`/api/sessions/${f.pilot.routerSessionId}/ai/configure`,'POST',{silentReadFiles:true});
 await writeFile(join(await f.app.store.workspace(f.project.id),'continue-evidence.txt'),'synthetic continuation evidence');
 const first=await f.api(path+'/messages','POST',{text:'核对项目文件清单和内容'},202);
 const goal=await until(()=>f.app.store.list('superGoals')[0],row=>row?.reportedOutcome==='partial');
 const oldWorker=f.app.store.require('superWorkers',goal.workerId);
 const oldReport=f.app.store.require('superDeliveries',goal.completionReportId);
 assert.equal(oldWorker.state,'active');
 const updated=await f.api(`/api/projects/${f.project.id}/external-agents/codex/prepare`,'POST',
  {enabled:true,expectedRevision:1,modelOverride:'gpt-6.2-sol'});
 assert.equal(updated.agents.find(agent=>agent.id==='codex').assignmentReady,true);
 const retry=await f.api(path+'/messages','POST',{text:'再试试'},202);
 const event=await until(()=>f.app.store.list('superInputs').find(row=>row.messageId===retry.id),row=>row?.disposition==='routed');
 const resolution=f.app.store.list('superDecisions').find(decision=>decision.eventId===event.id);
 assert.equal(resolution.action,'followup');
 assert.equal(resolution.workerId,oldWorker.id);
 assert.equal(f.app.store.require('superWorkers',oldWorker.id).generation,oldWorker.generation);
 assert.equal(f.app.store.require('superGoals',goal.id).completionReportId,goal.completionReportId);
 assert.equal(f.launches.filter(launch=>launch.mcp).length,1);
 assert.equal(f.app.store.messages(group.sessionId).filter(message=>message.author?.kind==='specialist').length,0);

 await writeFile(join(f.app.store.home,'release-first-report'),'settled');
 const view=await until(()=>f.api(path+'/snapshot'),result=>result.messages.some(message=>message.author?.kind==='specialist'&&message.replyToMessageId===retry.id));
 const reports=view.messages.filter(message=>message.author?.kind==='specialist');
 assert.deepEqual(reports.map(report=>report.replyToMessageId),[first.id,retry.id]);
 assert.ok(reports.every(report=>report.author.workerId===oldWorker.id&&report.author.taskId===goal.id&&report.author.sessionId===oldWorker.sessionId));
 assert.deepEqual(reports.map(report=>report.author.execution.model.modelId),['gpt-6.1-sol','gpt-6.2-sol']);
 assert.match(reports[1].text,/沿用上次清单并完成内容核对/);
 assert.equal(f.app.store.require('superGoals',goal.id).reportedOutcome,'completed');
 assert.equal(f.app.store.list('superWorkers').length,1);
 assert.deepEqual(f.app.store.require('superDeliveries',goal.completionReportId),oldReport);
 assert.deepEqual(f.launches.filter(launch=>launch.mcp).map(launch=>launch.model),['gpt-6.1-sol','gpt-6.2-sol']);
});

test('stopping a group leaves another group involving the same specialist active',async t=>{
 const f=await fixture(t,{count:3,hold:true});
 const group=await f.api(f.path+'/groups','POST',{title:'当前群',roleIds:['role-0','role-1'],requestId:'stop-a'},201);
 const other=await f.api(f.path+'/groups','POST',{title:'另一群',roleIds:['role-0','role-2'],requestId:'stop-b'},201);
 for(const sessionId of [group.sessionId,other.sessionId])
  await f.api(`/api/sessions/${sessionId}/messages`,'POST',{text:'请本群成员报到'},202);
 const scopes=()=>f.api(f.path).then(value=>new Map(value.conversations.map(round=>[round.sessionId,round])));
 await until(scopes,rounds=>[group,other].every(row=>rounds.get(row.sessionId)?.members.every(member=>member.state==='running')));
 await f.api(f.path+'/stop','POST',{routerSessionId:group.sessionId});
 const stopped=await scopes();
 assert.equal(stopped.get(group.sessionId).state,'cancelled');
 assert.equal(stopped.get(other.sessionId).state,'running');
 f.release();
 await until(scopes,rounds=>rounds.get(other.sessionId).state==='completed');
 assert.equal(f.app.store.messages(group.sessionId).filter(message=>message.conversation?.kind==='reply').length,0);
 assert.equal(f.app.store.messages(other.sessionId).filter(message=>message.conversation?.kind==='reply').length,2);
});

test('a failed specialist remains absent without triggering a redundant summary or a substitute reply',async t=>{
 const f=await fixture(t,{count:3,failRole:'role-1'});await f.start();
 const state=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.state==='completed'),round=state.conversations[0];
 assert.deepEqual(round.members.map(member=>member.state),['replied','failed','replied']);
 assert.equal(round.members[1].reason,'模型服务鉴权失败（HTTP 401）');
 const messages=f.app.store.messages(f.pilot.routerSessionId).filter(message=>message.conversation?.id===round.id);
 assert.equal(messages.length,2);assert.ok(messages.every(message=>message.conversation.kind==='reply'&&message.author.roleId!=='role-1'));
 assert.equal(f.app.store.list('superAcceptance').length,0);
 const saved=f.app.store.get('superConversations',round.id);
 saved.members[1].reason='回应失败，未收到完整回复';
 f.app.store.put('superConversations',round.id,saved);
 const history=await f.api(f.path);
 assert.equal(history.conversations[0].members[1].reason,'模型服务鉴权失败（HTTP 401）','older generic labels can use their exact stored diagnostic');
 assert.equal(f.app.store.get('superConversations',round.id).members[1].reason,saved.members[1].reason,'reading the reason does not rewrite historical results');
});

test('eight speakers start together and publish only lifecycle changes and real replies',async t=>{
 const f=await fixture(t,{count:8,failRole:'role-3',streamReplies:true,hold:true});await f.start();
 const speakers=()=>f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&content(message).includes('personally responding in a shared conversation')));
 await until(speakers,requests=>requests.length===8);
 const working=(await f.api(f.path)).conversations[0];
 assert.ok(working.members.every(member=>member.state==='running'),'all eight enter inference before any response is released');
 f.release();
 const state=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.state==='completed'),round=state.conversations[0];
 assert.equal(round.members.filter(member=>member.state==='replied').length,7);
 const routerEvents=f.app.store.events(f.pilot.routerSessionId,0);
 const channelEvents=round.members.map(member=>f.app.store.events(member.channelSessionId,0));
 const individual=round.members.flatMap(member=>f.app.store.events(member.sessionId,0));
 const channelNotifications=channelEvents.map(events=>events.filter(event=>['message','specialist'].includes(event.type)));
 t.diagnostic(JSON.stringify({router:routerEvents.length,channels:channelNotifications.flat().length,individual:individual.length}));
 assert.ok(individual.some(event=>event.textUpdate),'the individual session still delivers model text');
 assert.equal(routerEvents.filter(event=>event.conversationProgress).length,11);
 assert.ok(routerEvents.filter(event=>event.type==='specialist').length<=15,'model deltas do not invalidate the Pilot transcript');
 assert.ok(channelNotifications.every(events=>events.length===3),'each channel receives only its own queue, start and outcome');
 assert.equal(channelNotifications.flat().filter(event=>event.type==='message').length,7);
});

test('eight specialists, including a legacy native role, reply through separate Codex sessions',async t=>{
 const f=await fixture(t,{count:8,acp:true});await f.start();
 const state=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.state==='completed'),round=state.conversations[0];
 assert.equal(round.members.length,8);assert.ok(round.members.every(member=>member.state==='replied'),JSON.stringify(round.members));
 const runs=f.app.store.list('acpRuns');assert.equal(runs.length,8);
 assert.equal(new Set(runs.map(run=>run.externalSessionId)).size,8);
 for(const run of runs){
  assert.equal(run.purpose,'conversation');assert.equal(run.conversationId,round.id);assert.equal(run.taskId,undefined);
  const member=round.members.find(member=>member.sessionId===run.sessionId);assert.ok(member);
  assert.equal(run.workerId,member.id);assert.equal(run.requestedModel,'gpt-6.1-sol');assert.equal(run.state,'completed');
 }
 assert.ok(f.launches.every(launch=>launch.mcp===undefined));
 assert.equal(f.launches.filter(launch=>launch.model==='gpt-6.1-sol').length,8);
 const replies=f.app.store.messages(f.pilot.routerSessionId).filter(message=>message.conversation?.id===round.id);
 assert.equal(replies.length,8);assert.ok(replies.every(message=>message.conversation.kind==='reply'));
 assert.ok(replies.every(message=>message.author?.execution?.kind==='acp'));
 for(const table of ['superGoals','superWorkers','superOperations','superAcceptance'])assert.equal(f.app.store.list(table).length,0,table);
 const native=f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&content(message).includes('personally responding in a shared conversation')));
 assert.equal(native.length,0);
 assert.equal(f.app.store.get('superRoles',f.roles.at(-1).id).execution.kind,'native','the stored legacy binding is retained');
});

test('a multi-specialist Pilot round concludes automatically from the settled replies',async t=>{
 const f=await fixture(t,{count:2,summarize:null});await f.start();
 const state=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.state==='completed'),round=state.conversations[0];
 const messages=f.app.store.messages(f.pilot.routerSessionId).filter(message=>message.conversation?.id===round.id);
 assert.equal(round.summaryRequested,true);assert.equal(messages.length,3);
 assert.equal(messages.at(-1).conversation.kind,'summary');assert.equal(messages.at(-1).conversation.summaryRequested,true);
 assert.equal(messages.at(-1).text,'2 / 2 位干员已回应。全部到齐。');
 assert.equal(f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&content(message).includes('summarizing a shared conversation'))).length,1);
});

test('HTTP Pilot stop cancels active/queued dialogue and late SDK output cannot produce attendance or a summary',async t=>{
 const f=await fixture(t,{count:3,hold:true});await f.start();
 const running=await until(()=>f.api(f.path),state=>state.conversations?.[0]?.members.some(member=>member.state==='running'));
 await f.api(f.path+'/stop','POST',{routerSessionId:f.pilot.routerSessionId});f.release();
 const state=await f.api(f.path);assert.equal(state.conversations[0].state,'cancelled');
 assert.ok(state.conversations[0].members.every(member=>member.state==='cancelled'));
 assert.equal(f.app.store.messages(f.pilot.routerSessionId).filter(message=>message.conversation?.id===running.conversations[0].id).length,0);
});

test('shutdown waits for a cancelled conversation whose dispatch is still starting',async t=>{
 const f=await fixture(t,{count:2});
 const send=f.app.agents.send.bind(f.app.agents), release=Promise.withResolvers();
 let launches=0,closed=false;
 t.mock.method(f.app.agents,'send',async(sessionId,text,options)=>{
  if(text!=='[Lake shared conversation]')return send(sessionId,text,options);
  launches++;
  await release.promise;
  throw new Error('synthetic startup failure after cancellation');
 });
 let closing;
 try{
  await f.start();
  await until(()=>launches,count=>count===1);
  await f.api(f.path+'/stop','POST',{routerSessionId:f.pilot.routerSessionId});
  closing=f.app.superagent.close().then(()=>{closed=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,false,'the host must keep the store available until dispatch returns');
 }finally{
  release.resolve();
  await closing;
 }
 const state=await f.api(f.path);
 assert.equal(state.conversations[0].state,'cancelled');
 assert.equal(launches,1);
 assert.equal(f.app.store.messages(f.pilot.routerSessionId).filter(message=>message.conversation).length,0);
});
