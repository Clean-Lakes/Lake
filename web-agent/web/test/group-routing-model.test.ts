import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AgentRun, Message, SessionSnapshot, SpecialistConversation, SuperWorker, SuperWorkspace, WorkSession} from '../../shared/contracts';
import {browserGroupSnapshot, browserGroupWorkspace} from '../src/browserGroupSnapshot';
import {GroupRoutingReply} from '../src/GroupRoutingReply';
import {groupChildRuns, groupRoutingBinding, groupRoutingFacts, groupRoutingForTurn, groupRoutingHistory, recordedGroupBranch} from '../src/groupRoutingModel';

const group: WorkSession = {id:'group',projectId:'project',title:'值班',workspaceRole:'group',status:'investigating',resourceIds:[],createdAt:'',updatedAt:''};
const user = (id: string): Message => ({id,sessionId:'group',role:'user',text:'核查',createdAt:''});
const worker = (id: string, source: string|undefined, parentWorkerId?: string): SuperWorker => ({
  id,roleId:id,roleName:id,sessionId:'session-'+id,assignmentState:'active',pilotSessionId:'group',sourceSessionId:'group',
  pilotSourceMessageId:source,parentWorkerId,
  task:{taskId:'task-'+id,projectId:'project',sessionId:'session-'+id,title:'不可投影的操作内容',revision:1,
    originRootTurnId:'root',acceptanceState:'not_evaluated',state:'running',deadlineAt:''},
});
const workspace = (workers: SuperWorker[]): SuperWorkspace => ({active:true,project:{projectId:'project',routerSessionId:'group',version:1},workers});
const receipt = (recipient: SuperWorker, source: string): Message => ({
  id:'dispatch-'+source,sessionId:'group',role:'system',text:'',createdAt:'',
  dispatch:{id:'receipt',action:'create',workerId:recipient.id,sessionId:recipient.sessionId,taskId:recipient.task.taskId,
    roleId:recipient.roleId,roleName:recipient.roleName,sourceMessageId:source,channelSessionId:'private-channel',instruction:'不可投影的操作内容'},
});
const active = (facts: ReturnType<typeof groupRoutingFacts>, id='turn') => groupRoutingForTurn(id,facts.get(id),true,false)!;

test('a live group reply presents its dispatch and delegation in one tree', () => {
  const html = renderToStaticMarkup(createElement(GroupRoutingReply, {
    model: {turnId:'turn', phase:'working', nodes:[
      {id:'ops',name:'服务器运维排查专员',roleId:'ops',avatarId:'kingfisher',taskTitle:'核对项目指标',state:'running',label:'执行中'},
      {id:'observer',name:'可观测性专员',state:'done',label:'已回复'},
      {id:'child',parentId:'ops',name:'求和复核',state:'done',label:'已完成',started:1000,ended:15000},
    ]},
    live:true,
    animateIntake:true,
  }));
  assert.equal((html.match(/role="tree"/g) ?? []).length, 1);
  assert.equal((html.match(/>Lake<\/span>/g) ?? []).length, 1);
  assert.match(html,/data-role="kingfisher"[^>]*data-motion="working"/);
  assert.match(html,/<p class="ui-agtc__task"[^>]*>核对项目指标<\/p>/);
  assert.match(html,/aria-label="求和复核: 已完成"/);
  assert.match(html,/aria-label="收起 Lake 的下级分支"/);
  assert.match(html,/>14秒<\/span>/);
  assert.match(html,/aria-label="可观测性专员: 已回复"/);
  assert.doesNotMatch(html,/class="ui-agtc__bar"|class="ui-artrc__map"|Task queue|Waiting for the next request/);
});

test('a shared task title stays on Lake as peers arrive, while independent tasks stay with their owners',()=>{
  const first={id:'one',name:'第一位专员',taskId:'same-task',taskTitle:'复核记录',jointTask:true,state:'running' as const,label:'执行中'};
  const second={...first,id:'two',name:'第二位专员'};
  const render=(nodes:typeof first[])=>renderToStaticMarkup(createElement(GroupRoutingReply,{
    model:{turnId:'turn',phase:'working',nodes},live:true,animateIntake:true,
  }));
  for(const stage of [[first],[first,second]]){
    const html=render(stage);
    assert.match(html,/class="ui-agtc__root"[\s\S]*<p class="ui-agtc__task"[^>]*>复核记录<\/p>[\s\S]*第一位专员/);
    assert.equal((html.match(/>复核记录<\/p>/g)??[]).length,1);
  }
  const independent=render([{...first,jointTask:false},{...second,taskId:'different-task',jointTask:false}]);
  assert.equal((independent.match(/>复核记录<\/p>/g)??[]).length,2);
  assert.match(independent,/第一位专员[\s\S]*>复核记录<\/p>[\s\S]*第二位专员[\s\S]*>复核记录<\/p>/);
});

test('uses committed branch edges, even when children arrive first; filters other groups, turns, orphan and cyclic parents',()=>{
  const parent=worker('运维','turn'), child=worker('数据库',undefined,parent.id);
  const orphan=worker('无父','turn','missing'), loop1=worker('loop1','turn','loop2'), loop2=worker('loop2','turn','loop1');
  const alien={...worker('越界','turn'),pilotSessionId:'other'}, otherTurn=worker('无关','next');
  const members=[child,orphan,loop1,loop2,alien,otherTurn,parent];
  const data=groupRoutingFacts(group,[user('turn'),user('next'),receipt(parent,'turn')],workspace(members));
  const model=active(data);
  assert.deepEqual(model.nodes.map(n=>n.name),['运维','数据库']);
  assert.equal(model.nodes[1]?.parentId,model.nodes[0]?.id);
  assert.doesNotMatch(JSON.stringify(model),/不可投影|private-channel|越界|无关/);
  assert.deepEqual(active(data,'next').nodes.map(n=>n.name),['无关']);
  const privateTurn={...parent,activity:{phase:'waiting_approval' as const,label:'private',updatedAt:'',sourceSessionId:'private-channel',sourceMessageId:'other'}};
  const prior=active(groupRoutingFacts(group,[user('turn'),receipt(parent,'turn')],workspace([privateTurn])));
  assert.deepEqual(prior.nodes.map(n=>n.label),['已派发']);
  assert.equal(groupRoutingFacts({...group,workspaceRole:'router'},[user('turn')],workspace(members)).size,0);
});

test('a late report and a follow-up keep separate state; retry receipts do not duplicate a worker node',()=>{
  const specialist=worker('运维','new');
  const sent=receipt(specialist,'old');
  const report:Message={...user('report'),role:'assistant',replyToMessageId:'old',
    author:{kind:'specialist',name:'运维',workerId:specialist.id,roleId:specialist.roleId,sessionId:specialist.sessionId,taskId:specialist.task.taskId}};
  const facts=groupRoutingFacts(group,[user('old'),sent,{...sent,id:'retry'},report,user('new'),receipt(specialist,'new')],workspace([specialist]));
  assert.deepEqual(active(facts,'old').nodes.map(n=>n.label),['已回复']);
  assert.equal(active(facts,'new').nodes[0]?.state,'running');
  assert.equal(groupRoutingForTurn('old',facts.get('old'),false,false)?.phase,'settled');
  assert.equal(groupRoutingForTurn('empty',undefined,false,false),undefined);
});

test('group round projections show confirmed participants and distinguish waiting for input from waiting externally',()=>{
  const member={id:'member',roleId:'db',roleName:'数据库',sessionId:'member',channelSessionId:'channel',state:'replied' as const};
  const round:SpecialistConversation={id:'round',projectId:'project',sessionId:'group',kind:'group',sourceMessageId:'turn',title:'',createdAt:'',deadlineAt:'',members:[member],state:'summarizing'};
  const db=worker('专员','turn'); db.task.state='waiting_external';
  const rows=[round,{...round,id:'other-group',sessionId:'other'},{...round,id:'summary',kind:'task-summary' as const}];
  const model=active(groupRoutingFacts(group,[user('turn')],workspace([db]),rows));
  assert.deepEqual(model.nodes.map(n=>n.label),['已回复','等待外部结果']);
  assert.equal(model.phase,'summarizing');
  db.task.state='waiting_user';
  assert.equal(active(groupRoutingFacts(group,[user('turn')],workspace([db]),rows)).phase,'waiting');
});

test('browser guests use only their existing turn projection; no private child topology, metrics, tools or titles enter the model',()=>{
  const turns=[{id:'public-turn',createdAt:'',text:'排查',state:'pending' as const,replies:[],workers:[{
    id:'public-worker',roleId:'role',roleName:'可见专员',assignmentState:'active',task:{title:'不公开任务标题',state:'running' as const,revision:1,deadlineAt:''}
  }]}];
  const snapshot=browserGroupSnapshot('guest','值班',turns,'investigating');
  const {workspace:visible}=browserGroupWorkspace(snapshot,turns);
  const result=active(groupRoutingFacts(snapshot.session,snapshot.messages,visible),'public-turn');
  assert.deepEqual(result.nodes.map(n=>n.name),['可见专员']);
  assert.equal(result.nodes[0]?.parentId,undefined);
  assert.doesNotMatch(JSON.stringify(result),/不公开|confidence|args|duration/);
});

test('native and ACP runs from the current worker snapshot join below their owner with only proven descendant edges',()=>{
  const owner=worker('db','turn');
  owner.task.executionGoalId='execution';
  const native:AgentRun={id:'inspect',sessionId:owner.sessionId,source:'native_subagent',workerId:owner.id,
    childSessionId:'private-child-session',taskId:'execution',rootTurnId:'invocation',name:'检查指标',role:'investigator',
    task:'私有指令',resourceIds:['私有资源'],status:'running',createdAt:'',toolCount:3,evidenceIds:['私有证据']};
  const acp:AgentRun={...native,id:'acp',source:'acp_subagent',parentRunId:native.id,name:'提取指标',status:'waiting_input'};
  const nodes=groupChildRuns(owner,'invocation',[acp,native,{...native,id:'alien',workerId:'alien'},
    {...native,id:'stale',rootTurnId:'previous'},{...native,id:'foreign-task',taskId:'other-task'},
    {...native,id:'unbound',parentRunId:'unknown'},{...native,id:'cycle',parentRunId:'cycle'}]);
  assert.deepEqual(nodes.map(n=>n.name),['检查指标','提取指标']);
  assert.equal(nodes[1]!.parentId,nodes[0]!.id);
  const binding=groupRoutingBinding(group.projectId,group.id,'turn',owner);
  const data=groupRoutingFacts(group,[user('turn')],workspace([owner]),[],new Map([[binding,{binding,root:'invocation',nodes}]]));
  const graph=active(data);
  assert.equal(graph.nodes[1]?.parentId,graph.nodes[0]?.id);
  assert.equal(graph.nodes[2]?.state,'waiting');
  assert.doesNotMatch(JSON.stringify(graph),/私有|private-child-session|unbound|foreign-task|alien|stale/);
});

test('reopening a delivered dispatch binds persisted children to the reported invocation, even after a worker follow-up',()=>{
  const specialist=worker('运维','new');
  specialist.task.executionGoalId='execution';
  const report:Message={...user('report'),role:'assistant',replyToMessageId:'old',
    author:{kind:'specialist',name:'运维',workerId:specialist.id,roleId:specialist.roleId,
      sessionId:specialist.sessionId,taskId:specialist.task.taskId,rootTurnId:'reported'}};
  const unrelated={...report,id:'wrong-owner',author:{...report.author!,sessionId:'other-worker',rootTurnId:'unrelated'}};
  const records=groupRoutingHistory(group,[user('old'),receipt(specialist,'old'),report,unrelated,
    {...report,id:'duplicate'},user('new'),receipt(specialist,'new')]);
  const historical=records.get('old')!;
  assert.equal(historical.length,1);
  assert.equal(records.has('new'),false);
  const child:AgentRun={id:'proof',sessionId:specialist.sessionId,workerId:specialist.id,taskId:'execution',
    rootTurnId:'reported',source:'acp_subagent',childSessionId:'child-session',role:'investigator',
    name:'求和复核',task:'',resourceIds:[],status:'completed',createdAt:''};
  const snapshot={
    session:{...group,id:specialist.sessionId,workspaceRole:'worker'},
    superagent:{roleId:specialist.roleId,task:specialist.task},
    ai:{rootTurnId:'next-invocation',agentRuns:[child,{...child,id:'new-child',rootTurnId:'next-invocation'}]},
  } as SessionSnapshot;
  const restored=recordedGroupBranch(historical[0]!,snapshot)!;
  assert.equal(restored.taskTitle,specialist.task.title);
  assert.deepEqual(restored.children.map(node=>node.name),['求和复核']);
  assert.equal(restored.children[0]?.parentId,JSON.stringify(['worker',specialist.id]));
  assert.equal(recordedGroupBranch(historical[0]!,{...snapshot,session:{...snapshot.session,projectId:'other-project'}}),undefined);
});
