import assert from 'node:assert/strict';
import test from 'node:test';
import type {ChatGroup} from '../../shared/contracts';
import type {LocalDuty,LocalDutyCase} from '../../shared/local-duty';
import {dutyGroupPreviews} from '../src/dutyGroupPreview';
import type {DutyWorkspace} from '../src/useLocalDuties';

function fixture(){
  const now=new Date().toISOString();
  const target={groupSessionId:'group',groupRevision:2};
  const member={roleId:'ops',roleName:'服务器运维排查专员'};
  const item:LocalDutyCase={...target,id:'case',taskId:'task',title:'内存使用率超过 20%',instance:'',
    startsAt:now,receivedAt:now,lastSeenAt:now,notifiedAt:now,deliveries:3,critical:false,deliveryId:'receipt',
    sshMetric:'memory',sshSample:{observedAt:now,cpu:1,memory:72.8,disk:20}};
  const duty:LocalDuty={...target,id:'duty',resourceId:'server',roleId:'ops',instruction:'留意内存',
    revision:1,enabled:true,enabledAt:now,minutes:0,lastCheckedAt:now,sshSample:item.sshSample,
    scope:{kind:'ssh',thresholds:{memory:20}},cases:[item]};
  const group:ChatGroup={sessionId:'group',projectId:'p',title:'运维群',revision:2,updatedAt:now,members:[member],
    latest:{text:'值守提醒',duty:{kind:'triggered',dutyId:'duty',caseId:'case',roleId:'ops',taskId:'task'}}};
  const workspace:DutyWorkspace={projectId:'p',connected:true,loading:false,duties:[duty],groups:[group],channels:[],
    resources:[{projectId:'p',id:'server',kind:'ssh',name:'京东云服务器',description:'',status:'available'}],
    refresh(){},openGroup(){},openResource(){}};
  const preview=()=>dutyGroupPreviews([group],workspace)[0]!;
  return {group,duty,item,workspace,preview};
}

test('the last group notice or its exact report follows the sample without changing activity or duplicating the specialist title',()=>{
  const {group,item,preview}=fixture();
  const row=preview();
  assert.match(row.latest!.text,/^京东云服务器 · 内存 72\.8% · .+ · 服务器运维排查专员$/);
  assert.equal(row.updatedAt,group.updatedAt);
  assert.equal(group.latest!.text,'值守提醒');
  group.latest!.author='服务器运维排查专员';
  group.latest!.duty!.kind='report';
  item.sshSample!.memory=74;
  assert.match(preview().latest!.text,/内存 74%/);
  assert.equal(preview().latest!.author,undefined);
  group.latest!.duty={kind:'triggered',taskId:'task'};
  assert.match(preview().latest!.text,/内存 74%/);
  group.latest={text:'值守提醒 · 这是我引用的告警',author:'你'};
  assert.equal(preview(),group);
  group.latest={text:'普通回复',author:'服务器运维排查专员'};
  assert.equal(preview(),group);
});

test('group changes, archived cases, wrong identity and unannounced alerts never project a reading',()=>{
  for(const patch of [{caseId:'wrong'},{taskId:'wrong'},{dutyId:'wrong'},{roleId:'wrong'}]){
    const {group,preview}=fixture();
    Object.assign(group.latest!.duty!,patch);
    assert.equal(preview(),group);
  }
  for(const patch of [{inactive:true},{notifiedAt:undefined},{groupSessionId:'other'},{groupRevision:1}]){
    const {group,item,preview}=fixture();
    Object.assign(item,patch);
    assert.equal(preview(),group);
  }
  const {group,duty,workspace,preview}=fixture();
  duty.groupSessionId='other';
  assert.equal(preview(),group);
  duty.groupSessionId=group.sessionId;
  workspace.projectId='other';
  assert.equal(preview(),group);
  workspace.projectId=group.projectId;
  group.members[0]!.unavailable=true;
  assert.equal(preview(),group);
});

test('an interrupted sample hides the stale percentage and recovery waits for the matching case',()=>{
  const {group,duty,item,preview}=fixture();
  duty.checkError='巡检中断';
  assert.match(preview().latest!.text,/内存 · 状态未知/);
  assert.doesNotMatch(preview().latest!.text,/%/);
  delete duty.checkError;
  group.latest!.duty!.kind='recovered';
  assert.equal(preview(),group);
  item.resolvedAt=item.lastSeenAt;
  item.sshSample!.memory=16;
  assert.match(preview().latest!.text,/内存 16% · 已恢复/);
});

test('Grafana notices use the alert title without inventing measurements or requiring an assigned task',()=>{
  const {group,duty,item,workspace,preview}=fixture();
  duty.scope={kind:'all'};
  duty.receiverReady=true;
  workspace.resources[0]!.kind='grafana';
  workspace.resources[0]!.name='南京 Grafana';
  delete item.taskId;
  delete item.sshMetric;
  delete item.sshSample;
  item.title='HTTP 端点不可达';
  delete group.latest!.duty!.taskId;
  assert.match(preview().latest!.text,/^南京 Grafana · HTTP 端点不可达 · .+ · 服务器运维排查专员$/);
});
