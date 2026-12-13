import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PilotTaskReferenceChip} from '../src/PilotTaskDirectory';

const task=Object.freeze({taskId:'duty-task',title:'SSH 值守 · 内存使用率超过 20%'});
const specialistTitle='服务器运维排查专员';
const title=`${specialistTitle} · ${task.title}`;
const onClear=()=>{};

test('duty draft and posted references show the official specialist title before the task',()=>{
 for(const props of [{onClear},{}]){
  const chip=renderToStaticMarkup(createElement(PilotTaskReferenceChip,{task,specialistTitle,...props}));
  assert.ok(chip.includes(`class="pilot-task-reference-title">${title}</span>`));
  assert.ok(chip.includes(`title="${title}"`));
 }
});

test('compact duty references preserve the specialist in the tooltip and accessible label',()=>{
 const chip=renderToStaticMarkup(createElement(PilotTaskReferenceChip,{task,specialistTitle,compact:true,onClear}));
 assert.ok(chip.includes(`title="续接中 · ${title}"`));
 assert.ok(chip.includes(`aria-label="续接中 · ${title}"`));
 assert.doesNotMatch(chip,/pilot-task-reference-title/);
});

test('unaddressed task references retain the original task title',()=>{
 const render=(specialistTitle?:string)=>renderToStaticMarkup(createElement(PilotTaskReferenceChip,{task,specialistTitle}));
 assert.equal(render('  '),render());
 assert.ok(render().includes(`class="pilot-task-reference-title">${task.title}</span>`));
});
