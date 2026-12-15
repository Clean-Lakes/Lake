import test from 'node:test';
import assert from 'node:assert/strict';
import {formatMCPArgs,mcpJSON,mcpJSONPreview,mcpSecretMap,parseMCPArgs,parseMCPJSON,validateMCPInput} from '../src/mcpConfig';

test('MCP workspace conversion is an explicit draft change and preserves stdio arguments and nested fields',()=>{
 const local={type:'stdio',command:'/Applications/Motty.app/Contents/MacOS/motty',args:['mcp-serve'],env:{isolation:'keep'},enabled:false};
 const original={motty:{...local,isolation:'workspace'}};
 const text=JSON.stringify(original);
 assert.throws(()=>parseMCPJSON(text),/不支持 isolation/);
 const fix=mcpJSONPreview(text,[{name:' MOTTY '}]).suggestion!;
 assert.equal(fix.removeIsolation,true);
 assert.equal(fix.newName,'motty-stdio');
 assert.deepEqual(JSON.parse(fix.source),{'motty-stdio':local});
 assert.throws(()=>parseMCPJSON(text),/isolation/);
 parseMCPJSON(fix.source).forEach(validateMCPInput);
 const wrapped=mcpJSONPreview(JSON.stringify({mcpServers:original}),[]).suggestion!;
 assert.equal(wrapped.newName,'');
 assert.deepEqual(JSON.parse(wrapped.source),{mcpServers:{motty:local}});
 assert.equal(mcpJSONPreview(wrapped.source,[]).suggestion,undefined);
 const rename=mcpJSONPreview(wrapped.source,[{name:'motty'},{name:'Motty-stdio'}]).suggestion!;
 assert.equal(rename.removeIsolation,false);
 assert.equal(rename.newName,'motty-stdio-2');
});
test('Motty draft suggests the detected data directory only for the exact local command with default arguments',()=>{
 const row={type:'stdio',command:'/Applications/Motty.app/Contents/MacOS/motty',args:['mcp-serve']};
 const dir='/fixture/Library/Application Support/motty';
 const source=JSON.stringify({motty:{...row,isolation:'workspace'}});
 const proposed=mcpJSONPreview(source,[{name:'motty'}],dir).suggestion!;
 assert.equal(proposed.useMottyDir,true);
 const fixed={'motty-stdio':{...row,args:['mcp-serve','-data-dir',dir]}};
 assert.deepEqual(JSON.parse(proposed.source),fixed);
 assert.equal(mcpJSONPreview(proposed.source,[{name:'motty'}],dir).suggestion,undefined);
 assert.equal(mcpJSONPreview(JSON.stringify({motty:row}),[]).suggestion,undefined);
 for(const config of [{...row,env:{HOME:'/custom'}},{...row,args:['mcp-serve','-host','fixture']},{...row,command:'/other/motty'}]){
  assert.equal(mcpJSONPreview(JSON.stringify({motty:config}),[],dir).suggestion,undefined);
 }
});
test('workspace conversion never drops unsupported values, adjusts batches or changes remote services',()=>{
 const row={command:'tool',isolation:'workspace'};
 for(const raw of [{a:{...row,unknown:'synthetic-private'}},{a:{...row,args:null}},{a:{...row,isolation:'synthetic-private'}},
  {a:{...row,transport:'http',url:'https://example.test'}},{a:row,b:{command:'tool'}},{a:{...row,command:''}}]){
  const text=JSON.stringify(raw);
  assert.throws(()=>mcpJSONPreview(text,[]),err=>!String(err).includes('synthetic-private'));
  assert.throws(()=>parseMCPJSON(text));
 }
 assert.equal(mcpJSONPreview('{"a":{"url":"https://example.test"}}',[{name:'a'}]).suggestion,undefined);
 assert.equal(mcpJSONPreview('{"a":{"command":"x"},"b":{"command":"y"}}',[]).count,2);
});

test('MCP named maps and mcpServers wrappers support inferred stdio, HTTP, SSE and batch imports',()=>{
 const input={memory:{command:'npx',args:['-y','@example/memory']},remote:{type:'streamable-http',url:'https://example.test/mcp',headers:{Authorization:'Bearer synthetic-token'},enabled:false},events:{transport:'sse',url:'https://example.test/sse',timeoutMs:15000,protocolVersion:'2025-03-26'}};
 const rows=parseMCPJSON(JSON.stringify({mcpServers:input}));rows.forEach(validateMCPInput);
 assert.deepEqual(rows.map(row=>row.transport),['stdio','http','sse']);
 assert.equal(rows[0]!.timeoutMs,30000);assert.equal(rows[1]!.enabled,false);
 assert.deepEqual(parseMCPJSON(mcpJSON(rows)),rows);
 assert.deepEqual(parseMCPJSON('\uFEFF'+JSON.stringify(input)),rows);
});
test('argument editing preserves quotes, empty arguments, Windows paths, Unicode and JSON control characters',()=>{
 const args=['-y','C:\\Program Files\\工具\\server.js','',`a"b'c`,'space value','中文','[literal]'];
 assert.deepEqual(parseMCPArgs(formatMCPArgs(args)),args);
 const control=['one\ntwo','tab\tvalue','return\rvalue','back\bspace','form\ffeed','control\u0001value'];
 assert.deepEqual(parseMCPArgs(formatMCPArgs(control)),control);
 for(const arg of control)assert.deepEqual(parseMCPArgs(formatMCPArgs([arg])),[arg]);
 assert.deepEqual(parseMCPArgs(`--path 'C:\\Program Files\\x' "two words"`),['--path','C:\\Program Files\\x','two words']);
 assert.throws(()=>parseMCPArgs('"unfinished'),/引号未闭合/);
 assert.throws(()=>parseMCPArgs('[1]'),/字符串数组/);
});
test('invalid import structures are rejected without echoing credential-bearing JSON',()=>{
 for(const value of [[],{}, {mcpServers:{}},{mcpServers:{x:{command:'npx'}},inputs:[]},{x:{type:'stdio',command:'npx',unknown:'synthetic-private'}},{x:{type:'http',transport:'sse',url:'https://example.test'}},{x:{command:'npx',args:[1]}},{x:{command:'npx',env:{TOKEN:42}}},{x:{command:'npx',headers:null}},{x:{command:'npx',timeoutMs:'30000'}}])assert.throws(()=>parseMCPJSON(JSON.stringify(value)));
 try{parseMCPJSON('{"synthetic-private":');assert.fail('must reject invalid JSON');}catch(err){assert.ok(!String(err).includes('synthetic-private'));}
 assert.throws(()=>parseMCPJSON(JSON.stringify({x:{command:'npx'},X:{command:'npx'}})),/重复/);
});
test('saving checks required fields, timeout, protocol and credential-free URLs',()=>{
 const value=parseMCPJSON('{"memory":{"type":"stdio","command":""}}')[0]!;
 assert.throws(()=>validateMCPInput(value),/可执行命令/);
 assert.throws(()=>validateMCPInput({...value,command:'npx',timeoutMs:0}),/超时/);
 assert.throws(()=>validateMCPInput({...value,command:'npx',protocolVersion:'invalid'}),/协议/);
 assert.throws(()=>validateMCPInput({...value,transport:'http',url:'https://user:synthetic-private@example.test/mcp'}),/认证/);
 assert.equal(mcpSecretMap('','环境变量'),undefined);
 assert.deepEqual(mcpSecretMap('{}','环境变量'),{});
 assert.throws(()=>mcpSecretMap('{"TOKEN":"synthetic-private"','环境变量'),err=>!String(err).includes('synthetic-private'));
});
