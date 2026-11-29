import test from 'node:test';
import assert from 'node:assert/strict';
import {externalReplyTextUpdate,externalToolProgressUpdate} from './external-reply-events';
import type {ExternalEvent,ExternalRun} from './acp/types';
import type {AICard} from '../../web-agent/shared/contracts';

test('only public root ACP Worker text gets a prefix; child and tool records remain separate',()=>{
 const card:AICard={id:'run',type:'operation',status:'running',at:'2026-11-12T00:00:00Z',content:'当前公开回复',data:{source:'external_agent',external_run_id:'run'}};
 const before=JSON.stringify(card);
 const expected={target:'card',id:'run',content:'当前公开回复',cardType:'operation',at:card.at,rootTurnId:'root'};
 assert.deepEqual(externalReplyTextUpdate({purpose:'worker'},{kind:'text'},card,'root').textUpdate,expected);
 for(const run of [{purpose:'segment' as const},{purpose:'child' as const},{purpose:'worker' as const,childSessionId:'child'},{purpose:'worker' as const,agentRunId:'child-run'}])
  assert.deepEqual(externalReplyTextUpdate(run,{kind:'text'},card,'root'),{});
 assert.deepEqual(externalReplyTextUpdate({purpose:'worker'},{kind:'tool'},card,'root'),{});
 assert.deepEqual(externalReplyTextUpdate({purpose:'worker'},{kind:'text'},card),{});
 assert.equal(JSON.stringify(card),before,'the audit card does not become a stored chat message');
});

test('public ACP message prefixes accompany the unchanged cumulative audit prefix',()=>{
 const card:AICard={id:'run',type:'operation',status:'running',at:'2026-11-12T00:00:00Z',content:'过程句。最终结论。',data:{source:'external_agent',external_run_id:'run',external_reply:{id:'last-message',content:'最终结论。'}}};
 const before=JSON.stringify(card),update=externalReplyTextUpdate({purpose:'worker'},{kind:'text'},card,'root').textUpdate!;
 assert.equal(update.content,'过程句。最终结论。');
 assert.deepEqual(update.externalReply,{id:'last-message',content:'最终结论。'});
 assert.deepEqual(externalReplyTextUpdate({purpose:'worker'},{kind:'status'},card,'root'),{});
 assert.equal(JSON.stringify(card),before,'a late status never clears or rewrites the retained message projection');
 for(const invalid of [{content:'missing id'},{id:'message',content:3},{id:'',content:'empty id'}]){
  const update=externalReplyTextUpdate({purpose:'worker'},{kind:'text'},{...card,data:{external_reply:invalid}},'root').textUpdate!;
  assert.equal(update.externalReply,undefined);
 }
});

test('root tool lifecycles publish counts for unique calls, including concurrent and failed calls',()=>{
 const events:ExternalEvent[]=[];
 const run={purpose:'worker',id:'run',rootTurnId:'sdk-root',taskId:'goal',events} satisfies Partial<ExternalRun>;
 const add=(kind:ExternalEvent['kind'],callId:string,status:string)=>{
  const event={sequence:events.length+1,at:'now',kind,callId,status,title:'PRIVATE_TOOL_TITLE',text:'PRIVATE_TOOL_OUTPUT'};
  events.push(event);
  return event;
 };
 const first=add('tool','a','running');
 assert.deepEqual(externalToolProgressUpdate(run,first),{id:'run',rootTurnId:'sdk-root',taskId:'goal',progress:{total:1,running:1,failed:0}});
 const concurrent=add('tool','b','running');
 assert.deepEqual(externalToolProgressUpdate(run,concurrent)?.progress,{total:2,running:2,failed:0});
 const failed=add('tool_update','a','failed');
 assert.deepEqual(externalToolProgressUpdate(run,failed)?.progress,{total:2,running:1,failed:1});
 add('tool','a','running');
 const done=add('tool_update','b','completed');
 assert.deepEqual(externalToolProgressUpdate(run,done)?.progress,{total:2,running:0,failed:1});
 assert.equal(externalToolProgressUpdate(run,add('text','b','completed')),undefined);
 assert.equal(externalToolProgressUpdate({...run,childSessionId:'child'},done),undefined);
 assert.equal(externalToolProgressUpdate({...run,rootTurnId:undefined},done),undefined);
});
