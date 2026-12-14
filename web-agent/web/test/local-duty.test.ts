import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {LocalDuty, LocalDutyCase, SshDutyScope} from '../../shared/local-duty';
import type {ChatGroup, LakeEventSource, SpecialistChannelInfo, SuperWorker, SuperWorkspace} from '../../shared/contracts';
import type {DutyWorkspace} from '../src/useLocalDuties';
import {boundDutyGroup,canNotifyDutyGroup,defaultSshScope,dutyMatches,dutyMinutes,dutyPending,dutyResourceOptions,dutyScopeName,dutyStatus,dutySuggestion,receiverAction,receiverWarning,sshThresholdError,supportsDuty} from '../src/localDutyModel';
import {parseSshDuty} from '../src/sshDutyLanguage';
import {SshDutyFields, sshDutyExample} from '../src/SshDutyFields';
import {DutyGroupSelect} from '../src/DutyEditor';
import {SpecialistDuty,DutyDraftAction,ResourceDuties} from '../src/LocalDuty';
import {specialistTaskSource} from '../src/specialistTaskListModel';
import {superPilotActivity} from '../src/superPilotActivity';

const at='2026-12-12T13:45:00.000Z';
const channel: SpecialistChannelInfo={id:'c',projectId:'p',roleId:'ops',roleName:'主机专员',roleRevision:2,sessionId:'s',revision:4,createdAt:at};
const item: LocalDutyCase={id:'incident',title:'内存超限',instance:'db-02',startsAt:at,receivedAt:at,lastSeenAt:at,
  deliveries:10,critical:true,notifiedAt:at,deliveryId:'d1',taskId:'task1'};
const duty: LocalDuty={id:'duty',resourceId:'gra1',roleId:'ops',scope:{kind:'group',group:'数据库'},
  minutes:15,revision:3,instruction:'找出原因',enabled:true,enabledAt:at,receiverReady:true,cases:[item]};
const workspace: DutyWorkspace={projectId:'p',connected:true,error:'',loading:false,channels:[channel],groups:[],openGroup(){},
  resources:[{id:'gra1',name:'南京 Grafana',projectId:'p',kind:'grafana',description:'',status:'available'}],
  duties:[duty,{...duty,id:'other',roleId:'other',instruction:'别人的值守',cases:[]}],openResource(){},refresh(){}};

test('manual delegation suggestions are opt-in and parse only unambiguous reminder minutes',()=>{
  assert.equal(dutySuggestion('查一下南京 Grafana 的日志'),false);
  assert.equal(dutySuggestion('以后帮我盯住服务器告警'),true);
  assert.equal(dutyMinutes('回看过去 10 分钟，持续 30 分钟再提醒我'),30);
  assert.equal(dutyMinutes('持续 0 分钟提醒'),15);
  assert.equal(dutyMinutes('持续 1441 分钟提醒'),15);
  const render=(message:string)=>renderToStaticMarkup(createElement(DutyDraftAction,{workspace,draft:{message,images:[],files:[],references:[],ignoreProjectMemory:false},onSaved(){}}));
  assert.equal(render('查询一次告警记录'),'');
  const html=render('以后帮我盯着这台服务器');
  assert.match(html,/把这段话交给专员值守/);
  assert.doesNotMatch(html,/确认并开始|type="submit"/);
});

test('scope preview respects rule identity, group and concrete labels',()=>{
  const rule={uid:'A',group:'server',title:'CPU',labels:{team:'SRE'}};
  assert.equal(dutyMatches(rule,{kind:'group',group:'server'}),true);
  assert.equal(dutyMatches(rule,{kind:'rules',uids:['B']}),false);
  assert.equal(dutyMatches(rule,{kind:'label',key:'team',value:'sre'}),false);
  assert.equal(dutyMatches(rule,{kind:'label',key:'team',value:'SRE'}),true);
  assert.equal(dutyMatches(rule,{kind:'all'}),true);
});

test('receiver actions separate failed status reads, explicit enablement and Webhook updates',()=>{
  const manual:LakeEventSource={id:'r',kind:'grafana',projectId:'p',name:'南京',enabled:true,webhookUrl:'',revision:3};
  assert.equal(receiverAction(undefined),undefined);
  assert.equal(receiverAction(null)?.label,'接入 Webhook');
  assert.equal(receiverAction(manual),undefined);
  const pending={...manual,injectionPending:true};
  assert.match(receiverWarning(pending),/尚未确认/);
  assert.equal(receiverAction(pending)?.label,'重新接入');
  assert.equal(receiverAction({...manual,localReceiverReady:true}),undefined);
  assert.equal(receiverAction({...manual,localReceiverReady:false})?.label,'重新接入');
  assert.equal(receiverAction({...manual,localReceiverReady:false,enabled:false})?.kind,'enable');
  assert.equal(receiverAction({...manual,enabled:false})?.kind,'enable');
});

test('receiver availability, disabled duties and review blockers take precedence over configured status',()=>{
  const source:LakeEventSource={id:'gra1',kind:'grafana',projectId:'p',name:'南京',enabled:true,webhookUrl:'',revision:1};
  assert.match(receiverWarning({...source,localReceiverReady:false}),/未就绪/);
  assert.match(receiverWarning({...source,enabled:false}),/停用/);
  assert.match(receiverWarning(null),/尚未配置/);
  assert.equal(receiverWarning(source),'');
  assert.equal(dutyStatus({...duty,receiverReady:false}),'推送受限');
  assert.equal(dutyStatus({...duty,receiverReady:false,checkError:'超时'}),'监听中断');
  assert.equal(dutyStatus({...duty,enabled:false,blocker:'暂停'}),'已暂停');
  assert.equal(dutyStatus({...duty,blocker:'配置变更'}),'待核对');
  assert.equal(dutyStatus(duty),'等待首次投递');
  const manual={...duty,receiverReady:undefined,lastReceivedAt:at};
  assert.equal(dutyStatus(manual),'值守中');
  assert.equal(dutyStatus({...manual,cases:[{...item,deliveries:0}]}),'回调待验证');
  assert.equal(dutyStatus({...manual,cases:[{...item,inactive:true}]}),'回调待验证');
  assert.equal(dutyStatus({...manual,enabledAt:'2026-12-13T12:00:00Z'}),'回调待验证');
});

test('investigations stay with their owner, expired actions disappear and missing resources do not revive stale claims',()=>{
  const render=(change:Partial<LocalDutyCase>)=>renderToStaticMarkup(createElement(SpecialistDuty,{
    workspace:{...workspace,duties:[{...duty,cases:[{...item,...change}]},workspace.duties[1]]},channel,workers:[],onTask(){}}));
  const initial=render({});
  assert.match(initial,/收件 10 次/);assert.match(initial,/我来接手/);assert.match(initial,/继续观察/);
  assert.match(initial,/命中范围.*数据库/);
  assert.doesNotMatch(initial,/别人的值守/);
  assert.doesNotMatch(render({inactive:true}),/命中范围/);
  assert.equal(dutyPending({...item,acknowledgedAt:at}),false);
  for(const change of [{resolvedAt:at},{takenAt:at},{inactive:true}]){
    assert.equal(dutyPending({...item,...change}),false);
    assert.doesNotMatch(render(change),/我来接手|继续观察/);
  }
  const resource=renderToStaticMarkup(createElement(ResourceDuties,{workspace,resourceId:'other',onChannel(){}}));
  assert.doesNotMatch(resource,/主机专员/);
});

const opsGroup:ChatGroup={projectId:'p',sessionId:'group-ops',title:'运维群',updatedAt:at,revision:4,
  members:[{roleId:'ops',roleName:'主机专员'}]};
const otherGroup:ChatGroup={...opsGroup,title:'数据库群',sessionId:'group-db',members:[{roleId:'db',roleName:'主机专员'}]};

test('duty group picker keeps the default, disables non-members and asks to review changed rosters',()=>{
  const missing={...opsGroup,members:opsGroup.members.map(member=>({...member,unavailable:true}))};
  assert.ok(canNotifyDutyGroup(opsGroup,'ops'));
  assert.equal(canNotifyDutyGroup(otherGroup,'ops'),false);
  assert.equal(canNotifyDutyGroup(missing,'ops'),false);
  const render=(value:string,previousRevision?:number)=>renderToStaticMarkup(createElement(DutyGroupSelect,{
    value,roleId:'ops',groups:[opsGroup,otherGroup],disabled:false,previousRevision,onChange(){assert.fail('render must not select a group');},
  }));
  const html=render('');
  assert.match(html,/aria-label="通知与后续沟通"/);
  assert.match(html,/<option [^>]*selected=""[^>]*>主对话与专员频道/);
  assert.match(html,/<option value="group-ops">运维群/);
  assert.match(html,/<option [^>]*disabled=""[^>]*>数据库群（专员不在群内）/);
  assert.match(render('missing'),/原群聊不可用/);
  assert.match(render('group-ops',3),/群聊已更新/);
  assert.match(render('group-ops',4),/在群里继续讨论原任务/);
});

test('a duty opens the selected group but each follow-up stays tied to its own original group and revision',()=>{
  const newer={...opsGroup,sessionId:'new',title:'新运维群'};
  const original={...item,inactive:true,groupSessionId:opsGroup.sessionId,groupRevision:4};
  const rebound={...duty,groupSessionId:newer.sessionId,groupRevision:4};
  const render=(incident:LocalDutyCase,groups:ChatGroup[])=>renderToStaticMarkup(createElement(SpecialistDuty,{
    workspace:{...workspace,groups,duties:[{...rebound,cases:[incident]}]},channel,workers:[],onTask(){},
  }));
  const groups=[opsGroup,newer];
  assert.equal(boundDutyGroup(groups,'ops',original),opsGroup);
  assert.equal(boundDutyGroup(groups,'ops',rebound),newer);
  assert.equal(boundDutyGroup(groups,'db',original),undefined);
  assert.equal(boundDutyGroup(groups,'ops',item),undefined);
  const html=render(original,groups);
  assert.match(html,/打开群聊 · 新运维群/);
  assert.match(html,/title="运维群"[^>]*>.*去群聊跟进/);
  assert.doesNotMatch(render(item,groups),/去群聊跟进/);
  assert.doesNotMatch(render({...original,taskId:undefined},groups),/去群聊跟进/);
  assert.doesNotMatch(render(original,[newer]),/去群聊跟进/);
  assert.doesNotMatch(render(original,[newer,{...opsGroup,revision:5}]),/去群聊跟进/);
  assert.match(render(original,[opsGroup]),/通知群聊已变更/);
});

test('a background worker appears under local duty without making Pilot look busy',()=>{
  const worker={localDuty:true,id:'w',sessionId:'s1',pilotSessionId:'pilot',assignmentState:'active',roleId:'ops',roleName:'主机专员',
    task:{state:'running',sessionId:'s1',projectId:'p'},activity:{phase:'thinking',label:'读取',updatedAt:at}} as SuperWorker;
  assert.equal(specialistTaskSource(worker,'p').kind,'duty');
  assert.equal(specialistTaskSource(worker,'elsewhere').kind,'unknown');
  const data:SuperWorkspace={active:true,project:{projectId:'p',routerSessionId:'pilot',version:1},workers:[worker]};
  assert.equal(superPilotActivity(data,{id:'pilot',projectId:'p'}),null);
});

test('the recap groups unique investigations, keeps older cases accessible and never offers mock actions',()=>{
  const closed = Array.from({length:5},(_,index)=>{
    const time = new Date(Date.parse(at)+60000*(index+1)).toISOString();
    return {...item,id:'case-'+index,title:'历史告警 '+index,taskId:undefined,resolvedAt:time,lastSeenAt:time};
  });
  const observing = {...item,id:'observing',taskId:undefined,acknowledgedAt:at};
  const current = {...duty,cases:[...closed,observing,item]};
  const html = renderToStaticMarkup(createElement(SpecialistDuty,{
    workspace:{...workspace,duties:[current]},channel,workers:[],onTask(){assert.fail('rendering opened a task');},
  }));
  assert.match(html,/class="ui-rcp"/);
  assert.match(html,/class="ui-atrc"/);
  assert.match(html,/class="ui-aalc"/);
  assert.match(html,/全部调查 · 7/);
  assert.deepEqual(Array.from(html.matchAll(/data-card-id="([^"]+)"/g),m=>m[1]),
    ['incident','observing','case-4','case-3','case-2']);
  assert.match(html,/继续观察/);
  assert.doesNotMatch(html,/>\s*(Undo|Redo|Approve|Retry|Review)\s*</);
});

test('a duty recap only links tasks from its own assigned specialist',()=>{
  const worker = {task:{taskId:item.taskId,state:'completed'},roleId:duty.roleId,localDuty:true,roleName:channel.roleName} as SuperWorker;
  const render=(target:SuperWorker)=>renderToStaticMarkup(createElement(SpecialistDuty,{workspace,channel,workers:[target],onTask(){}}));
  assert.match(render(worker),/查看任务与证据/);
  assert.doesNotMatch(render({...worker,roleId:'other'}),/查看任务与证据/);
  assert.doesNotMatch(render({...worker,localDuty:undefined}),/查看任务与证据/);
});

const host={...workspace.resources[0],id:'ssh1',name:'业务主机',kind:'ssh' as const};
const sshScope:SshDutyScope={kind:'ssh',thresholds:{memory:85,disk:95}};
const sample={cpu:12.5,memory:89,disk:67,observedAt:at};

test('the duty picker filters by name, host and type without changing availability or exposing settings',()=>{
  const direct={...host,ssh:{host:'10.44.5.6',port:22,username:'private-login'}};
  const grafana={...workspace.resources[0],settings:{endpoint:'https://metrics.example:8443/private-path?hidden=true'}};
  const list=[direct,grafana,{...host,id:'local',kind:'local' as const}];
  const visible=(query:string)=>dutyResourceOptions(list,query).map(o=>o.value);
  assert.deepEqual(visible('   '),['ssh1','gra1','local']);
  assert.deepEqual(visible('  业务  ＳｓＨ '),['ssh1']);
  assert.deepEqual(visible('10.44.5'),['ssh1']);
  assert.deepEqual(visible('南京 gra'),['gra1']);
  assert.deepEqual(visible('METRICS.example:8443'),['gra1']);
  assert.deepEqual(visible('private'),[]);
  assert.deepEqual(visible('hidden'),[]);
  assert.deepEqual(visible('无匹配'),[]);
  assert.equal(dutyResourceOptions(list,'local')[0].disabled,true);
  assert.equal(dutyResourceOptions(list,'ssh')[0].label,'业务主机 · 10.44.5.6 · SSH');
  assert.equal(dutyResourceOptions(list,'gra')[0].label,'南京 Grafana · metrics.example:8443');
  assert.deepEqual(visible(''),['ssh1','gra1','local']);
});

test('SSH opt-in only allows direct hosts and thresholds are independent of Grafana',()=>{
  assert.ok(supportsDuty(host));
  assert.ok(supportsDuty(workspace.resources[0]));
  assert.equal(supportsDuty({...host,kind:'local'}),false);
  assert.equal(supportsDuty({...host,jumpServer:{assetId:'gateway'} as NonNullable<typeof host.jumpServer>}),false);
  assert.ok(dutySuggestion('请定时巡检这台服务器'));
  assert.equal(dutyMinutes('检查内存',5),5);
  assert.equal(dutyMinutes('持续 8 分钟提醒我',5),8);
  assert.equal(dutyMatches({uid:'a',group:'ops',title:'disk',labels:{}},sshScope),false);
  assert.equal(dutyScopeName(sshScope),'内存 ≥ 85% 或 根分区 ≥ 95%');
  assert.equal(sshThresholdError(sshScope),'');
  for (const thresholds of [{},{memory:0},{disk:101},{cpu:89.9}])
    assert.ok(sshThresholdError({kind:'ssh',thresholds}));
});

test('only explicit SSH probe results reveal current readings and manual controls are opt-in',()=>{
  const render=(success=false,error='',manual=false)=>renderToStaticMarkup(createElement(SshDutyFields,{
    scope:defaultSshScope,testing:false,disabled:false,sample:success?sample:undefined,error,
    minutes:'5',manual,onToggle(){},onMinutes(){},
    onTest(){assert.fail('rendering must not initiate a probe');},onChange(){assert.fail('rendering must not select thresholds');},
  }));
  assert.match(render(),/测试巡检/);
  assert.doesNotMatch(render(),/type="number"|Webhook|Grafana/);
  assert.match(render(false,'连接中断'),/状态未知.*连接中断/);
  const html=render(true);
  assert.match(html,/巡检测试通过/);
  assert.match(html,/12.5%/);
  assert.doesNotMatch(html,/type="number"|type="checkbox"/);
  assert.match(html,/手动设置/);
  const manual=render(true,'',true);
  assert.match(manual,/按描述识别/);
  assert.equal(manual.match(/value="90"/g)?.length,3);
  assert.equal(manual.match(/type="checkbox"/g)?.length,3);
  assert.match(manual,/min="0" max="1440"/);
});

test('SSH previews show strict conditions, missing detail and immediate triggers',()=>{
  const render=(scope?:SshDutyScope,minutes='0')=>renderToStaticMarkup(createElement(SshDutyFields,{
    scope,minutes,manual:false,testing:false,disabled:false,hint:'请补充指标',onTest(){},onToggle(){},onMinutes(){},onChange(){},
    onExample:scope?undefined:()=>assert.fail('a preview must not replace the instruction'),
  }));
  assert.match(render(),/请补充指标.*填入示例/);
  assert.match(sshDutyExample,/内存超过 85% 持续 5 分钟/);
  const strict:SshDutyScope={kind:'ssh',thresholds:{memory:85},strict:['memory']};
  const parsed=parseSshDuty(sshDutyExample);
  assert.deepEqual(parsed.scope,strict);
  assert.equal(parsed.minutes,5);
  assert.match(render(parsed.scope,String(parsed.minutes)),/内存 &gt; 85% · 持续 5 分钟/);
  assert.doesNotMatch(render(strict),/填入示例|分钟|type="number"/);
  assert.match(render(sshScope),/内存 ≥ 85%.*首次满足即触发/);
  assert.ok(sshThresholdError({...strict,thresholds:{memory:100}}));
});

test('SSH duties show the latest sample and distinguish failures from confirmed recovery',()=>{
  const ssh:LocalDuty={...duty,resourceId:host.id,scope:sshScope,minutes:5,receiverReady:undefined,
    cases:[{...item,critical:false,sshMetric:'memory',sshSample:sample}]};
  const render=(changes:Partial<LocalDuty>)=>renderToStaticMarkup(createElement(SpecialistDuty,{
    workspace:{...workspace,resources:[host],duties:[{...ssh,sshSample:sample,...changes}]},channel,workers:[],onTask(){}}));
  assert.equal(dutyStatus(ssh),'等待首次巡检');
  assert.equal(dutyStatus({...ssh,sshSample:sample}),'巡检中');
  assert.match(render({}),/内存 ≥ 85%/);
  assert.match(render({}),/持续超限，触发排查/);
  assert.match(render({}),/CPU 12.5% · 内存 89% · 根分区 67%/);
  const failed=render({checkError:'SSH 连接超时'});
  assert.match(failed,/巡检中断 · 状态未知/);
  assert.doesNotMatch(failed,/Grafana|收件|告警投递|投递编号|告警补查|Webhook|已恢复/);
  assert.match(render({cases:[{...ssh.cases[0],resolvedAt:at}]}),/巡检确认已低于阈值/);
});
