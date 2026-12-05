import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {SessionEvent,SessionSnapshot} from '../../shared/contracts';
import {applyLiveText} from '../src/liveTextUpdates';
import {CodexActivity} from '../src/CodexActivity';
import {updateCodexActivity,type CodexActivityItem} from '../../shared/codex-activity';
const at='2026-11-25T01:00:00Z';
test('SSE updates the matching root call in place for all executors and rejects a different task',()=>{
 for(const agent of ['codex','claude-code','antigravity']){
  const data={source:'external_agent',external_run_id:'run',external_agent:agent,taskId:'task',root_turn_id:'root'};
  const snapshot={cursor:1,session:{id:'worker'},ai:{rootTurnId:'root',status:'running',cards:[{id:'run',type:'operation',status:'running',at,data}]}} as unknown as SessionSnapshot;
  const item:CodexActivityItem={kind:'command',id:'call',text:'example',status:'running',at};
  const update={target:'card',id:'run',rootTurnId:'root',cardType:'operation',content:'',codexTaskId:'task',codexItem:item} as const;
  const event={sessionId:'worker',type:'session',seq:2,textUpdate:update} as SessionEvent;
  const first=applyLiveText(snapshot,event)!;
  assert.equal((first.ai!.cards[0]!.data as any).codex_activity[0].text,'example');
  const second=applyLiveText(first,{...event,seq:3,textUpdate:{...update,codexItem:{...item,output:'hello'}}})!;
  assert.equal((second.ai!.cards[0]!.data as any).codex_activity.length,1);
  assert.equal((second.ai!.cards[0]!.data as any).codex_activity[0].output,'hello');
  assert.equal(applyLiveText(snapshot,{...event,textUpdate:{...update,codexTaskId:'other'}}),null);
 }
});
test('live and saved transcripts start with collapsed call groups in message order',()=>{
 const items:CodexActivityItem[]=[{id:'1',kind:'text',text:'检查服务'},{id:'2',kind:'read',text:'inspector.yaml',status:'completed',at},
   {id:'3',kind:'text',text:'核对日志'},{id:'4',kind:'task',text:'核对巡检日志',status:'completed',at},
   {id:'5',kind:'command',text:'journalctl -u inspector -n 20',status:'running',at,output:'scan started'}];
 const html=renderToStaticMarkup(createElement(CodexActivity,{items,live:true}));
 assert.match(html,/检查服务.*已读取 inspector\.yaml.*核对日志.*核对巡检日志.*正在查看系统日志/s);
 assert.doesNotMatch(html,/journalctl|scan started|<li/);
 assert.equal(html.match(/aria-expanded="false"/g)?.length,2);
 assert.match(html,/<div class="codex-task-event">.*?<span class="codex-task-chip">核对巡检日志<\/span>/);
 assert.equal(html.match(/class="codex-tool-group"/g)?.length,2);
 const finished=updateCodexActivity(items,{...items[4]!,kind:'command',at,status:'completed',output:'done'});
 assert.equal(finished.length,5);
 const saved=renderToStaticMarkup(createElement(CodexActivity,{items:finished,reportText:'核对日志'}));
 assert.equal(saved.match(/aria-expanded="false"/g)?.length,2);
 assert.match(saved,/data-glyph="lakeDocumentRead".*data-glyph="lakeCommandRun"/s);
 assert.doesNotMatch(saved,/data-active="true"/);
 assert.match(saved,/已运行 1 条命令/);
 assert.doesNotMatch(saved,/>核对日志<|journalctl|>done</);
});
test('the live caption reflects the active call and the saved summary retains all call states',()=>{
 const command={id:'one',kind:'command',at,status:'completed',text:'pwd'} as const;
 const labels={running:'正在运行',failed:'失败 · 运行',unknown:'待确认 · 运行',stopped:'已停止 · 运行',completed:'已运行'};
 for(const status of ['running','failed','unknown','stopped','completed'] as const){
  const items=[command,{...command,id:'two',status}];
  const html=renderToStaticMarkup(createElement(CodexActivity,{items,live:true}));
  assert.equal(html.match(/class="codex-tool-group"/g)?.length,1);
  assert.ok(html.includes(`class="codex-group-label">${labels[status]}命令<`));
  assert.doesNotMatch(html,/data-kind="command"/);
  const saved=renderToStaticMarkup(createElement(CodexActivity,{items}));
  const summary=status==='completed'?'已运行 2 条命令':`已运行 1 条命令，${status==='running'?'待确认 · 运行':labels[status]} 1 条命令`;
  assert.ok(saved.includes(`class="codex-group-label">${summary}<`));
 }
 const steps:CodexActivityItem[]=[
  {id:'inspect',kind:'integration',text:'inspect_host',status:'running',at},
  {id:'command',kind:'command',text:'systemctl status example',status:'completed',at},
 ];
 assert.match(renderToStaticMarkup(createElement(CodexActivity,{items:steps,live:true})),/正在检查主机状态/);
 steps[0]={...steps[0]!,kind:'integration',status:'completed',at};
 steps[1]={...steps[1]!,kind:'command',status:'running',at};
 const next=renderToStaticMarkup(createElement(CodexActivity,{items:steps,live:true}));
 assert.match(next,/正在检查服务状态/);
 assert.doesNotMatch(next,/systemctl status example|正在检查主机状态/);
});
test('conversation summaries use past tense when settled and show live running commands with fade',()=>{
 const discovery={id:'discovery',kind:'integration',text:'list_mcp_tools',status:'completed',at} as const;
 const receipt={id:'receipt',kind:'integration',text:'mcp__lake__read_tool_output',status:'running',at,output:'recorded output'} as const;
 const render=(calls:CodexActivityItem[],live=true)=>renderToStaticMarkup(createElement(CodexActivity,{items:calls,stageSummary:true,live}));
 const running=render([discovery,receipt]);
 assert.match(running,/data-summary="stage" data-running="true" data-stage-transition="true".*class="status-text status-text--active[^"]*">正在查询信息</s);
 assert.match(running,/data-glyph="lakeServiceCall" data-active="true"/);
 const failure={...receipt,status:'failed'} as const;
 for(const live of [true,false]){
  const failed=render([discovery,failure],live);
  assert.match(failed,/codex-group-label">已查看 MCP 工具，已查询信息</);
  assert.doesNotMatch(failed,/成功|失败|list_mcp_tools|read_tool_output|recorded output|data-active="true"|data-running/);
 }
 const finderCmd:CodexActivityItem[]=[
  {id:'finder',kind:'integration',text:'mcp__Finder__select',status:'completed',at},
  {id:'cmd',kind:'command',text:'ls -la',status:'completed',at},
 ];
 assert.match(render(finderCmd,false),/codex-group-label">已使用 Finder 集成运行了命令</);
 const searchAfterCmd:CodexActivityItem[]=[
  {id:'cmd',kind:'command',text:'ls',status:'completed',at},
  {id:'search',kind:'integration',text:'WebSearch',status:'completed',at},
 ];
 assert.match(render(searchAfterCmd,false),/codex-group-label">运行了命令已搜索网页</);
 const assetsAndHost:CodexActivityItem[]=[
  {id:'assets',kind:'integration',text:'list_assets',status:'completed',at},
  {id:'host',kind:'integration',text:'inspect_host',status:'completed',at},
 ];
 assert.match(render(assetsAndHost,false),/codex-group-label">查找了资源，检查了主机状态</);
 const longRunning:CodexActivityItem={id:'py',kind:'command',text:'python3 -u /private/tmp/check.py',status:'running',at};
 const runningCmd=render([longRunning]);
 assert.match(runningCmd,/data-running="true" data-fade="true".*>正在运行 python3 -u \/private\/tmp\/check\.py</);
 const shortHost:CodexActivityItem={id:'ih',kind:'integration',text:'inspect_host',status:'running',at};
 const runningHost=render([shortHost]);
 assert.match(runningHost,/data-running="true" data-stage-transition="true".*>正在检查主机状态</);
 assert.doesNotMatch(runningHost,/data-fade="true"/);
 const edit={id:'edit',kind:'edit',text:'/tmp/private-note.txt',status:'running',at} as const;
 const next=render([discovery,failure,{...receipt,id:'unknown',status:'unknown'},{...receipt,id:'stopped',status:'stopped'},edit]);
 assert.match(next,/class="status-text status-text--active[^"]*">正在编辑 private-note\.txt</);
 assert.match(next,/data-glyph="lakeDocumentEdit" data-active="true"/);
 assert.doesNotMatch(next,/成功|失败|待核实|已停止|\/tmp\/|read_tool_output/);
});
test('stage categories classify lake/unrecognized tools safely and show external MCP integrations',()=>{
 for(const [tool,stage] of [
  ['list_release_orders','正在查询信息'],
  ['mcp__any-provider__list_invoices','正在使用 any-provider 集成'],
  ['storage / verify_backup','正在使用 storage 集成'],
  ['unrecognized_service_tool','正在处理服务请求'],
  ['read result with arguments','正在处理服务请求'],
 ]){
  const running:CodexActivityItem={id:'release',kind:'integration',text:tool!,status:'running',at};
  const markup=renderToStaticMarkup(createElement(CodexActivity,{items:[running],live:true,stageSummary:true}));
  assert.ok(markup.includes(`>${stage}</span>`));
  if(!tool!.startsWith('mcp__any-provider__')&&!tool!.startsWith('storage '))assert.ok(!markup.includes(tool!));
 }
});
test('late public stage text appears before its tool block in the conversation',()=>{
 const items:CodexActivityItem[]=[
  {id:'first-call',kind:'integration',text:'inspect_host',status:'completed',at},
  {id:'first-stage',kind:'text',text:'先核对样例记录。'},
  {id:'second-call',kind:'read',text:'fixture.yml',status:'completed',at},
  {id:'second-stage',kind:'text',text:'再确认配置内容。'},
 ];
 const render=(showStages:boolean,live:boolean)=>renderToStaticMarkup(createElement(CodexActivity,{items,stageTextFirst:showStages,live}));
 assert.match(render(true,true),/先核对样例记录。.*已检查主机状态.*再确认配置内容。.*已读取 fixture\.yml/s);
 assert.match(render(true,false),/先核对样例记录。.*已调用 1 个工具.*再确认配置内容。.*已读取 1 个文件/s);
 assert.match(render(false,false),/已调用 1 个工具.*先核对样例记录。.*已读取 1 个文件.*再确认配置内容。/s);
});
test('the latest tool selects the active glyph without animating earlier groups or history',()=>{
 const items:CodexActivityItem[]=[
   {id:'shell',kind:'command',text:'pwd',status:'running',at},
   {id:'prose',kind:'text',text:'正在检查桌面。'},
   {id:'window',kind:'integration',displayTarget:'desktop',text:'桌面操作',status:'running',at},
 ];
 const live=renderToStaticMarkup(createElement(CodexActivity,{items,live:true}));
 assert.equal(live.match(/class="codex-operation-icon"[^>]*data-active="true"/g)?.length,1);
 assert.match(live,/class="codex-operation-icon" data-glyph="lakeDesktopScan" data-active="true"/);
 assert.match(live,/data-icon-part="scan-line".*正在执行桌面操作/s);
 assert.doesNotMatch(renderToStaticMarkup(createElement(CodexActivity,{items})),/data-active="true"/);
});
test('only the latest successful specialist summary keeps moving as work continues between calls',()=>{
 const earlier={id:'earlier',kind:'read',status:'completed',at,text:'notes.txt'} as const;
 const latest={id:'latest',kind:'integration',status:'completed',at,text:'get_release_status'} as const;
 const items:CodexActivityItem[]=[earlier,{id:'public',kind:'text',text:'接下来核对发布状态。'},latest];
 const render=(props:Partial<Parameters<typeof CodexActivity>[0]>={})=>renderToStaticMarkup(createElement(CodexActivity,{items,live:true,stageSummary:true,...props}));
 assert.match(render(),/data-glyph="lakeServiceCall" data-active="true"/);
 assert.doesNotMatch(render(),/data-glyph="lakeDocumentRead" data-active="true"/);
 assert.equal((render().match(/data-stage-transition="true"/g)??[]).length,1);
 for(const status of ['failed','stopped','unknown'] as const){
  assert.doesNotMatch(render({items:[earlier,{...latest,status}]}),/data-active="true"/);
 }
 const conclusion={id:'conclusion',kind:'text',text:'样例已经核对完成。'} as const;
 const reporting=[{...latest,status:'running' as const},conclusion];
 const streamed=render({items:reporting,stageTextFirst:true,animateInitial:true});
 assert.match(streamed,/<p>样<\/p>.*data-stage-transition="true".*codex-group-label">已查询信息</s);
 assert.doesNotMatch(streamed,/正在查询信息|data-active="true"/);
 assert.doesNotMatch(render({items:[latest,conclusion]}),/data-active="true"/);
 const resumed=render({items:[...reporting,{...earlier,id:'next-call',status:'running'}]});
 assert.match(resumed,/codex-group-label">已查询信息<.*data-glyph="lakeDocumentRead" data-active="true".*>正在读取 notes\.txt</s);
 assert.doesNotMatch(resumed,/正在查询信息/);
 for(const props of [{live:false},{animateOperations:false},{stageSummary:false}]){
  assert.doesNotMatch(render(props),/data-active="true"|data-stage-transition="true"/);
 }
});
test('the active cursor stays on the latest paragraph when tool motion is paused',()=>{
 const items:CodexActivityItem[]=[{id:'opening',kind:'text',text:'先整理材料'},{id:'current',kind:'text',text:'继续核对'},
   {id:'tool',kind:'integration',text:'查阅记录',status:'running',at}];
 const html=renderToStaticMarkup(createElement(CodexActivity,{items,cursorAvatar:'kingfisher'}));
 assert.equal(html.match(/class="specialist-reply-cursor"/g)?.length,1);
 assert.match(html,/继续核<span class="specialist-reply-cursor-tail">对<span class="specialist-reply-cursor" data-cursor-avatar="kingfisher"/);
 assert.doesNotMatch(renderToStaticMarkup(createElement(CodexActivity,{items})),/class="specialist-reply-cursor"/);
});
test('a newly streamed Codex paragraph starts immediately while existing prose reads in full',()=>{
 const items:CodexActivityItem[]=[{id:'earlier',kind:'text',text:'这一段已完整呈现。'},
   {id:'current',kind:'text',text:'新段继续核对。'}];
 const live=renderToStaticMarkup(createElement(CodexActivity,{items,live:true,animateInitial:true}));
 assert.match(live,/<p>这一段已完整呈现。<\/p>/);
 assert.match(live,/<p>新<\/p>/);
 assert.match(renderToStaticMarkup(createElement(CodexActivity,{items,live:true})),/<p>新段继续核对。<\/p>/);
});
test('a checklist completion is a separate checked row and a legacy tool success remains neutral',()=>{
 const items:CodexActivityItem[]=[
  {kind:'task',id:'start',text:'核对巡检记录',status:'completed',at,createdTask:true,taskState:'in_progress'},
  {kind:'task',id:'done',text:'核对巡检记录',status:'completed',at,taskState:'completed'},
  {kind:'task',id:'old',text:'旧任务记录',status:'completed',at},
 ];
 const html=renderToStaticMarkup(createElement(CodexActivity,{items}));
 assert.match(html,/添加了.*?data-state="in_progress".*?核对巡检记录.*?data-state="completed".*?核对巡检记录.*?标记为已完成/s);
 assert.equal(html.match(/标记为已完成/g)?.length,1);
  assert.match(html,/更新了任务.*?旧任务记录/s);
});
test('a tool-only live timeline keeps one active cursor on its trailing tool row',()=>{
 const items:CodexActivityItem[]=[
  {id:'op-1',kind:'command',text:'uptime',status:'running',at},
 ];
 const html=renderToStaticMarkup(createElement(CodexActivity,{items,live:true,stageSummary:true,cursorAvatar:'kingfisher'}));
 assert.equal(html.match(/class="specialist-reply-cursor"/g)?.length,1);
 assert.match(html,/正在运行 uptime[\s\S]*class="specialist-reply-cursor" data-cursor-avatar="kingfisher"/);
 assert.doesNotMatch(renderToStaticMarkup(createElement(CodexActivity,{items,live:false,stageSummary:true,cursorAvatar:'kingfisher'})),/class="specialist-reply-cursor"/);
});
