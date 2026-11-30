import assert from "node:assert/strict";
import test from "node:test";
import type {MCPServerConfig,Resource,ResourceTreeNode,SkillConfig} from "../../shared/contracts";
import {rebaseMentions,referencedExtensions,referencedResources,rebaseExtensionReferences} from "../../shared/references";
import {composerMentionQuery,composerMentionRows,composerClipboardFragment,composerToken,replaceComposerRange,composerMessage,composerResourceIds,selectComposerMention,appendComposerMention,appendResourceMention,filterMentions,mentionInsertion,mentionOptions,nextMentionCategory,mentionTypeLabel,type MentionOption} from "../src/composerMentionState";
import {projectResourceTree} from "../src/resource-tree-model";

test("left and right cycle visible categories including empty categories",()=>{
 assert.equal(nextMentionCategory("all",[],{key:"ArrowRight"}),"resource");
 assert.equal(nextMentionCategory("resource",[],{key:"ArrowRight"}),"jumpserver");
 assert.equal(nextMentionCategory("jumpserver",[],{key:"ArrowRight"}),"skill");
 assert.equal(nextMentionCategory("jumpserver",[],{key:"ArrowLeft"}),"resource");
 assert.equal(nextMentionCategory("skill",[],{key:"ArrowRight"}),"mcp");
 assert.equal(nextMentionCategory("mcp",[],{key:"ArrowRight"}),"all");
 assert.equal(nextMentionCategory("all",[],{key:"ArrowLeft"}),"mcp");
 const options=mentionOptions([],[],[],true);
 assert.equal(nextMentionCategory("mcp",options,{key:"ArrowRight"}),"all");
 assert.equal(nextMentionCategory("role",options,{key:"ArrowRight"}),"resource");
 assert.equal(nextMentionCategory("all",options,{key:"ArrowLeft"}),"mcp");
});
test("category navigation preserves modified arrows and other keys",()=>{
 for(const key of ["ArrowLeft","ArrowRight"]){
  for(const modifier of ["shiftKey","metaKey","ctrlKey","altKey"]){
   assert.equal(nextMentionCategory("all",[],{key,[modifier]:true}),null);
  }
 }
 for(const key of ["ArrowUp","ArrowDown","Enter","Tab","Escape"]){
  assert.equal(nextMentionCategory("all",[],{key}),null);
 }
});

test("a mention query follows a collapsed caret and leaves email addresses as prose",()=>{
 const text="请联系 ops+lake@example.test，检查@db.replica";
 assert.equal(composerMentionQuery(text,text.indexOf("example")+2),null);
 assert.equal(composerMentionQuery(text,text.indexOf("，")),null);
 assert.deepEqual(composerMentionQuery(text,text.length),{start:text.lastIndexOf("@"),query:"db.replica"});
 assert.deepEqual(composerMentionQuery("check@host",10),{start:5,query:"host"});
 assert.equal(composerMentionQuery(text,text.length-1,text.length),null);
 assert.equal(composerMentionQuery("检查@库 后续",7),null);
});

test("choosing a stale candidate cannot insert at a new caret or another identical query",()=>{
 const draft="@库 和 @库",option:MentionOption={id:"db",kind:"resource",name:"归档库",detail:""};
 const expected=composerMentionQuery(draft,draft.length)!;
 for(const caret of [0,2,4]){
  const result=selectComposerMention(draft,caret,[],option,expected);
  assert.equal(result.next,draft);assert.deepEqual(result.references,[]);
 }
 assert.equal(selectComposerMention(draft,draft.length,[],option,expected).next,"@库 和 "+composerToken);
});

test("resource search includes descriptions and preserves status and distinct same-name IDs",()=>{
 const common={name:"归档",kind:"local",status:"available"} as const;
 const resources=[{...common,id:"hot",description:"本周日报"},{...common,id:"cold",description:"月末结算"},{...common,id:"old",description:"",status:"unavailable"}] as Resource[];
 const options=mentionOptions(resources,[],[]);
 assert.deepEqual(filterMentions(options,"结算","resource").map(o=>o.id),["cold"]);
 assert.equal(options[0]?.detail,"本周日报 · 可用资源");
 assert.equal(options[2]?.detail,"不可用资源");
});

const skill:SkillConfig={name:"service-check",description:"检查服务健康",path:"/fixture/SKILL.md",source:"Lake",enabled:true,managed:true};
const mcp:MCPServerConfig={id:"tools",name:"Team tools",transport:"http",enabled:true,url:"http://localhost:1",command:"",args:[],headersConfigured:false,envConfigured:false};
test('same-name resource candidates retain their real types and distinct selection IDs',()=>{
 const kinds:Resource['kind'][]=['ssh','database','redis','docker','local'];
 const options=mentionOptions(kinds.map(kind=>({id:kind,name:'192.0.2.141',kind,status:'available'} as Resource)),[],[]);
 assert.deepEqual(options.map(o=>o.resourceKind),kinds);
 assert.deepEqual(options.map(mentionTypeLabel),['SSH 主机','数据库','Redis','容器','本机']);
 assert.deepEqual(filterMentions(options,'数据库','resource').map(o=>o.id),['database']);
 const picked=selectComposerMention('@141',4,[],options[1]!);
 assert.deepEqual(composerMessage(picked.next,picked.references,kinds).resourceIds,['database']);
});
test("JumpServer separates managed assets in the menu and inserts an ordinary resource reference",()=>{
 const host: Resource = {id:"direct",projectId:"project",name:"同名主机",kind:"ssh",description:"",status:"available"};
 const jumpServer = {bindingId:"mount",assetId:"asset",endpointHash:"endpoint"};
 const options=mentionOptions([
  host,
  {...host,id:"managed",jumpServer},
  {...host,id:"browse",name:"控制台",kind:"jumpserver",status:"unavailable",jumpServer:{...jumpServer,assetId:"console"}},
 ],[],[]);
 assert.deepEqual(filterMentions(options,"","resource").map(option=>option.id),["direct"]);
 assert.deepEqual(filterMentions(options,"","jumpserver").map(option=>option.id),["managed","browse"]);
 assert.deepEqual(filterMentions(options,"SSH","all").map(option=>option.id),["direct","managed"]);
 assert.deepEqual(filterMentions(options,"堡垒机","all").map(option=>option.id),["managed","browse"]);
 assert.equal(filterMentions(options,"","all").length,3);
 const managed=filterMentions(options,"同名","jumpserver")[0]!;
 assert.equal(mentionTypeLabel(managed),"JumpServer");
 const picked=selectComposerMention("@同名",3,[],managed);
 assert.deepEqual(composerMessage(picked.next,picked.references,["direct","managed","browse"]).resourceIds,["managed"]);
});
test("resource mentions follow the current directory tree and stay searchable inside collapsed folders",()=>{
 const database: Resource = {id:"db",projectId:"project",name:"共享实例",kind:"database",description:"db.example.test:5432",status:"available"};
 const host: Resource = {...database,id:"host",name:"旧主机",kind:"ssh"};
 const foreign: Resource = {...database,id:"foreign",projectId:"another"};
 const resources = [database, host, foreign];
 const nodes: ResourceTreeNode[] = [
  {id:"branch",projectId:"project",kind:"folder",name:"韦二",parentId:null,position:0},
  {id:"databases",projectId:"project",kind:"folder",name:"数据库",parentId:"branch",position:0},
  {id:"primary",projectId:"project",kind:"resource",name:"",parentId:"databases",position:0,resourceId:"db"},
  {id:"foreign-folder",projectId:"another",kind:"folder",name:"其他项目",parentId:null,position:0},
 ];
 const options = mentionOptions(resources.filter(resource=>resource.projectId==="project"),[],[]);
 const tree = projectResourceTree("project",nodes,resources);
 assert.deepEqual(composerMentionRows(options,tree,[],"","all").map(row=>row.key),["folder:branch","node:host"]);
 const opened = composerMentionRows(options,tree,["branch","databases"],"","resource");
 assert.deepEqual(opened.map(row=>[row.key,row.depth]),[
  ["folder:branch",0],["folder:databases",1],["node:primary",2],["node:host",0],
 ]);
 const query = "韦二/数据库/共享";
 const results = composerMentionRows(options,tree,[],query,"resource");
 assert.equal(results.length,1);
 const row = results[0]!;
 assert.equal(row.kind,"option");
 assert.equal(row.path,"韦二 / 数据库");
 const picked = selectComposerMention(`@${query}`,query.length+1,[],row.option);
 assert.deepEqual(composerMessage(picked.next,picked.references,["db","host"]).resourceIds,["db"]);
 assert.equal(composerMentionRows(options,tree,[],"5432","resource")[0]?.key,"node:primary");
});

test("live tree changes add and move candidates, and aliases keep their own row identity",()=>{
 const host: Resource = {id:"host",projectId:"project",name:"共享主机",kind:"ssh",description:"",status:"available"};
 const managed: Resource = {...host,id:"managed",jumpServer:{bindingId:"binding",assetId:"asset",endpointHash:"hash"}};
 const nodes: ResourceTreeNode[] = [
  {id:"project-folder",projectId:"project",kind:"folder",name:"项目主机",parentId:null,position:0},
  {id:"jump-folder",projectId:"project",kind:"folder",name:"JumpServer",parentId:null,position:1},
  {id:"direct",projectId:"project",kind:"resource",name:"",parentId:"project-folder",position:0,resourceId:"host"},
  {id:"managed-primary",projectId:"project",kind:"resource",name:"",parentId:"jump-folder",position:0,resourceId:"managed"},
  {id:"managed-alias",projectId:"project",kind:"resource",name:"",parentId:"project-folder",position:1,resourceId:"managed"},
 ];
 const open = ["project-folder","jump-folder"];
 assert.deepEqual(composerMentionRows(mentionOptions([host],[],[]),nodes,open,"","all").map(row=>row.key),["folder:project-folder","node:direct"]);
 const updated = mentionOptions([host,managed],[],[]);
 const jumpRows = composerMentionRows(updated,nodes,open,"","jumpserver");
 assert.deepEqual(jumpRows.map(row=>row.key),["folder:project-folder","node:managed-alias","folder:jump-folder","node:managed-primary"]);
 assert.deepEqual(jumpRows.flatMap(row=>row.kind==="option"?[row.option.id]:[]),["managed","managed"]);
 const moved = nodes.map(node=>node.id==="direct"?{...node,parentId:"jump-folder"}:node);
 assert.deepEqual(composerMentionRows(updated,moved,open,"","resource").map(row=>[row.key,row.path]),[
  ["folder:jump-folder","JumpServer"],["node:direct","JumpServer"],
 ]);
});
test("mentions expose enabled Skills and MCP services without mixing same-name identities",()=>{
 const resources=[{id:"tools",name:"Team tools",status:"available"}] as Resource[];
 const options=mentionOptions(resources,[skill,{...skill,name:"disabled",enabled:false}],[mcp,{...mcp,id:"off",enabled:false}]);
 assert.deepEqual(options.map(o=>[o.kind,o.id]),[["resource","tools"],["skill","service-check"],["mcp","tools"]]);
 assert.equal(filterMentions(options,"健康","skill")[0]?.id,"service-check");
 assert.equal(filterMentions(options,"TEAM","mcp")[0]?.id,"tools");
});
test("a long resource list does not truncate extension choices",()=>{
 const options=mentionOptions(Array.from({length:150},(_,i)=>({id:String(i),name:`Host ${i}`,status:"available"} as Resource)),[skill],[mcp]);
 assert.equal(filterMentions(options,"","all").length,152);
 assert.equal(filterMentions(options,"","mcp").length,1);
});
test("insertion at a newline preserves whitespace, following text and exact mention offsets",()=>{
 const option:MentionOption={id:skill.name,name:skill.name,kind:"skill",detail:""};
 const original="检查\n@ser 后续文字",caret=original.indexOf(" 后续");
 const result=mentionInsertion(original,caret,option);
 assert.equal(result.next,"检查\n@service-check  后续文字");
 assert.equal(result.next.slice(result.reference.start,result.reference.end),"@service-check");
 assert.equal(result.next[result.position]," ");
});
test("selected extension references survive UTF-16 edits, and disappear when their mention is edited",()=>{
 const insert=mentionInsertion("  🔎 @",6,{id:skill.name,name:skill.name,kind:"skill",detail:""});
 const refs=[insert.reference];
 const wire=referencedExtensions(insert.next,refs);
 assert.equal(wire[0]?.start,3);
 assert.equal(insert.next.trim().slice(wire[0]!.start as number,wire[0]!.end as number),"@service-check");
 assert.deepEqual(referencedResources(insert.next,refs,[skill.name]),[]);
 const changed=insert.next.replace("service-check","service-chec");
 assert.deepEqual(referencedExtensions(changed,rebaseMentions(insert.next,changed,refs)),[]);
 assert.deepEqual(referencedExtensions("@service-check",[]),[]);
});
test("same-name resource and MCP selections stay separate and extension sends deduplicate",()=>{
 const first=mentionInsertion("@",1,{id:"tools",name:mcp.name,kind:"resource",detail:""});
 const next=first.next+"@";
 const second=mentionInsertion(next,next.length,{id:"tools",name:mcp.name,kind:"mcp",detail:""});
 const refs=[first.reference,second.reference,second.reference];
 assert.deepEqual(referencedResources(second.next,refs,["tools"]),["tools"]);
 assert.equal(referencedExtensions(second.next,refs).length,1);
});
test("queue editing rebases chosen extensions and removes only deleted mentions",()=>{
 const text="@service-check @Team tools 检查";
 const refs=[{kind:"skill",skill_name:skill.name,label:"@service-check",start:0,end:14},{kind:"mcp",server_id:mcp.id,label:"@Team tools",start:15,end:26}];
 const next="@service-check 检查";
 assert.deepEqual(rebaseExtensionReferences(text,next,refs),[refs[0]]);
 assert.equal(rebaseExtensionReferences(text,"先 "+text,refs)[1]?.start,17);
});

test("resource tokens insert at the caret, preserving prose on both sides and selected identity",()=>{
 const first=appendResourceMention("比较和的负载",[],{id:"a",name:"主机 A"},2);
 assert.equal(first.next,`比较${composerToken}和的负载`);
 const second=appendResourceMention(first.next,first.references,{id:"b",name:"主机 B"},4);
 assert.equal(second.next,`比较${composerToken}和${composerToken}的负载`);
 assert.deepEqual(second.references.map(ref=>ref.position),[2,4]);
 assert.equal(composerMessage(second.next,second.references,["a","b"]).text,"比较@主机 A和@主机 B的负载");
 assert.deepEqual(composerResourceIds(second.references,["a","b"]),["a","b"]);
 const repeated=appendResourceMention(second.next,second.references,{id:"a",name:"主机 A"},0);
 assert.equal(repeated.next,second.next);assert.equal(repeated.references.length,2);assert.equal(repeated.position,3);
});
test("@ selection at any sentence position replaces the query and keeps following text",()=>{
 const first=selectComposerMention("检查@ser 后续",6,[],{id:"host",name:"同名",kind:"skill",detail:""});
 assert.equal(first.next,`检查${composerToken} 后续`);
 assert.equal(first.references[0]?.position,2);
 const resource=appendResourceMention(first.next,first.references,{id:"host",name:"同名"},0);
 assert.equal(resource.references.length,2);
 const payload=composerMessage(resource.next,resource.references,["host"]);
 assert.equal(payload.text,"@同名检查@同名 后续");
 assert.deepEqual(payload.resourceIds,["host"]);
 assert.equal(payload.references[0]?.kind,"skill");assert.equal(payload.references[0]?.start,5);assert.equal(payload.references[0]?.end,8);
});
test("a group welcome mention keeps the draft and uses the specialist identity",()=>{
 const resource=appendResourceMention("检查",[],{id:"same",name:"同名"});
 const specialist={id:"same",name:"同名",kind:"role" as const};
 const added=appendComposerMention(resource.next,resource.references,specialist);
 assert.equal(added.next,`检查${composerToken}${composerToken}`);
 const repeated=appendComposerMention(added.next,added.references,specialist,0);
 assert.deepEqual(repeated,added);
 assert.deepEqual(composerMessage(added.next,added.references,["same"]).mentions,[
  {kind:"resource",id:"same",label:"@同名",start:2,end:5},
  {kind:"role",id:"same",label:"@同名",start:5,end:8},
 ]);
});
test("editing before, between and across tokens shifts or removes exactly the selected references",()=>{
 let doc=appendResourceMention("和",[],{id:"a",name:"A"},0);
 doc=appendResourceMention(doc.next,doc.references,{id:"b",name:"B"},2);
 const prefix=replaceComposerRange(doc.next,doc.references,0,0,"🔎比较");
 assert.deepEqual(prefix.references.map(ref=>ref.position),[4,6]);
 const middle=replaceComposerRange(prefix.next,prefix.references,5,6,"与");
 assert.equal(composerMessage(middle.next,middle.references,["a","b"]).text,"🔎比较@A与@B");
 const removed=replaceComposerRange(middle.next,middle.references,4,6,"");
 assert.equal(composerMessage(removed.next,removed.references,["a","b"]).text,"🔎比较@B");
 assert.deepEqual(removed.references.map(ref=>[ref.resourceId,ref.position]),[["b",4]]);
 const all=replaceComposerRange(removed.next,removed.references,0,removed.next.length,"");
 assert.equal(all.next,"");assert.equal(all.references.length,0);
});
test("mixed extension tokens serialize in sentence order with verified UTF-16 spans",()=>{
 let doc=selectComposerMention("🔎先@skill 再检查",9,[],{id:"service-check",name:"service-check",kind:"skill",detail:""});
 // Locate the second query in the document rather than assuming display-label lengths.
 const value=doc.next+"@工具";
 doc=selectComposerMention(value,value.length,doc.references,{id:"tools",name:"工具 🔎",kind:"mcp",detail:""});
 const payload=composerMessage(doc.next,doc.references,[]);
 assert.equal(payload.references.length,2);
 for(const ref of payload.references)assert.equal(payload.text.slice(ref.start as number,ref.end as number),ref.label);
 const edited=payload.text+"。";
 assert.deepEqual(rebaseExtensionReferences(payload.text,edited,payload.references),payload.references);
 assert.equal(composerMessage("",[],[]).text,"");
});

test("internal clipboard tokens retain known IDs while foreign or forged references become plain text",()=>{
 const doc=appendResourceMention("前后",[],{id:"host",name:"主机"},1);
 const raw=JSON.stringify({version:1,value:doc.next,references:[{kind:"resource",resourceId:"host",position:1,label:"forged"}]});
 assert.deepEqual(composerClipboardFragment(raw,doc.references),{value:doc.next,references:doc.references});
 assert.equal(composerClipboardFragment(raw,[]),null);
 assert.equal(composerClipboardFragment(raw.replace('"position":1','"position":0'),doc.references),null);
 assert.equal(composerClipboardFragment('{',doc.references),null);
});


test('created specialists appear before resources and retain exact RoleID across filtering and submission',()=>{
 const options=mentionOptions([{id:'db',name:'数据库',status:'available'}] as Resource[],[],[],false,[{roleId:'role-a',roleName:'数据库专员',duties:'核对数据一致性'},{roleId:'role-b',roleName:'数据库专员',duties:'维护索引'}]);
 assert.deepEqual(options.map(option=>[option.kind,option.id]),[['role','role-a'],['role','role-b'],['resource','db']]);
 assert.equal(nextMentionCategory('all',options,{key:'ArrowRight'}),'role');
 assert.equal(nextMentionCategory('role',options,{key:'ArrowRight'}),'resource');
 const filtered=filterMentions(options,'维护索引','role');
 assert.equal(filtered.length,1);assert.equal(filtered[0]!.id,'role-b');
 const picked=selectComposerMention('@',1,[],filtered[0]!);
 const payload=composerMessage(picked.next+' 查询',picked.references,['db']);
 assert.equal(payload.text,'@数据库专员 查询');assert.deepEqual(payload.resourceIds,[]);
 assert.equal(payload.references[0]!.role_id,'role-b');assert.equal(payload.mentions[0]!.id,'role-b');
 const removed=replaceComposerRange(picked.next,picked.references,0,1,'');
 assert.deepEqual(composerMessage(removed.next,removed.references,[]).references,[]);
});


test('specialists display only in their category while default tool references retain matching counts',()=>{
 const options:MentionOption[]=[{id:'r',kind:'resource',name:'资源',detail:''},{id:'role-a',kind:'role',name:'资源专员',detail:'维护资源'},{id:'s',kind:'skill',name:'流程',detail:''},{id:'m',kind:'mcp',name:'工具',detail:''}];
 assert.deepEqual(filterMentions(options,'','all').map(o=>o.id),['r','s','m']);
 assert.equal(filterMentions(options,'','all').length,3);
 assert.deepEqual(filterMentions(options,'','role').map(o=>o.id),['role-a']);
 assert.deepEqual(filterMentions(options,'专员','all'),[]);
 assert.equal(filterMentions(options,'维护','role')[0]!.id,'role-a');
 assert.deepEqual(filterMentions(options,'','resource').map(o=>o.id),['r']);
});
