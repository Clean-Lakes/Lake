import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AICard,AIView,ReplyTiming} from '../../shared/contracts';
import {SessionInspectorProvider} from '../src/SessionInspectorContext';
import {ReplyProcessHeader} from '../src/ReplyFooter';
import {ReplyIdentity} from '../src/ReplyIdentity';
import {TurnExecutionDetails} from '../src/TurnExecutionDetails';

const start='2026-11-16T03:00:00Z';
const timing:ReplyTiming={messageId:'request',startedAt:start,finishedAt:'',status:'running'};
const progress:AICard={id:'progress',type:'message',status:'completed',content:'已安排专员核对。',at:start};
function renderStatus(cards:AICard[],view:Partial<AIView>={},clock=timing){
 return renderToStaticMarkup(createElement(TurnExecutionDetails,{
  timing:clock,cards,view:{session:'pilot',status:'running',turnStartedAt:start,cards,...view} as AIView,
  assistantIdentity:{name:'Pilot',pilot:true},presentingReply:true,
  details:[createElement('p',{key:'record'},'已保留的执行过程')],
  children:createElement('p',{},progress.content),
 }));
}

test('public progress does not hide later thinking or the retained execution records',t=>{
 t.mock.method(Date,'now',()=>Date.parse(start)+19000);
 const cards:AICard[]=[{id:'dispatch',type:'operation',title:'route_work',status:'completed',at:start},progress,{id:'reasoning',type:'thinking',status:'running',content:'继续核对结果',at:start}];
 const html=renderStatus(cards);
 assert.ok(html.includes('已安排专员核对。')&&html.includes('正在思考…'));
 assert.ok(html.includes('turn-thinking-avatar')&&html.includes('status-text--active'));
 assert.ok(html.includes('已保留的执行过程')&&html.includes('aria-expanded="false"'));
 assert.ok(!html.includes('is-preview'));
 assert.ok(html.indexOf('已安排专员核对。')<html.indexOf('class="reply-duration '));
});

test('a displayed reply does not conceal live tools, waits or context compaction',t=>{
 t.mock.method(Date,'now',()=>Date.parse(start)+19000);
 const streaming:AICard={...progress,id:'reply',status:'running'};
 const cases:{cards:AICard[];view?:Partial<AIView>;state:string}[]=[
  {cards:[{id:'tool',type:'operation',title:'inspect_host',status:'running',at:start},streaming],state:'正在执行工具…'},
  {cards:[streaming],view:{status:'waiting_approval'},state:'等待确认'},
  {cards:[streaming],view:{status:'waiting_input'},state:'等待你补充信息'},
  {cards:[streaming],view:{status:'waiting_external'},state:'等待外部结果'},
  {cards:[streaming],view:{status:'queued'},state:'排队等待'},
  {cards:[{id:'compact',type:'compaction',status:'running',at:start},streaming],state:'正在压缩上下文…'},
  {cards:[streaming],view:{status:'failed'},state:'未完成'},
 ];
 for(const {cards,view,state} of cases){
  const html=renderStatus(cards,view);
  assert.ok(html.includes(state),state);
  assert.ok(!html.includes('is-preview'),state+' must not use the conclusion preview clock');
  assert.ok(html.includes('已保留的执行过程')&&html.includes('aria-expanded="false"'),state);
 }
});

test('a conclusion uses one compact footer while streaming and through settlement',t=>{
 t.mock.method(Date,'now',()=>Date.parse(start)+19000);
 const streaming:AICard={...progress,status:'running'};
 const preview=renderStatus([streaming]);
 const settling=renderStatus([streaming],{status:'completed'});
 const finished=renderStatus([progress],{status:'completed'},{...timing,status:'completed',finishedAt:'2026-11-16T03:00:24Z'});
 assert.equal(settling,preview,'a completed view must wait for final timing in the same footer');
 assert.ok(preview.includes('is-preview reply-footer')&&preview.includes('>用时 19 秒</span>'));
 assert.ok(finished.includes('is-finished reply-footer')&&finished.includes('>用时 24 秒</span>'));
 for(const html of [preview,finished]){
  assert.doesNotMatch(html,/正在思考|status-text--active|is-revealed/);
  assert.match(html,/<button[^>]+aria-label="查看执行过程"[^>]*><span class="turn-status-elapsed"/);
  assert.ok(html.includes('aria-expanded="false"')&&html.includes('已保留的执行过程'));
 }
 const afterStream=renderStatus([progress]);
 assert.ok(afterStream.includes('正在思考…')&&!afterStream.includes('is-preview'),'completed public text alone is not a final answer while the turn is running');
});

test('finished records open under the Lake author even inside the inspector provider',()=>{
 const body=createElement('article',{},createElement(ReplyProcessHeader,{
  id:'reply',inline:true,renderIdentity:metadata=>createElement(ReplyIdentity,{metadata}),
 }),createElement('p',{},'回复正文'));
 const html=renderToStaticMarkup(createElement(SessionInspectorProvider,{children:createElement(TurnExecutionDetails,{
  timing:{...timing,status:'completed',finishedAt:'2026-11-16T03:00:24Z'},
  replyHeaderId:'reply',details:[createElement('p',{key:'record'},'本轮执行记录')],children:body,
 })}));
 const controls=html.match(/aria-controls="([^"]+)"/)?.[1];
 assert.ok(controls);
 assert.match(html,/<strong>Lake<\/strong><div class="reply-duration [^"]+" data-inline="true"/);
 assert.match(html,/aria-expanded="false"/);
 const details=html.indexOf(`id="${controls}" class="turn-execution-details"`);
 assert.ok(details>html.indexOf('用时 24 秒'));
 assert.ok(details<html.indexOf('本轮执行记录')&&html.indexOf('本轮执行记录')<html.indexOf('回复正文'));
 assert.doesNotMatch(html,/session-task-inspector/);
});
