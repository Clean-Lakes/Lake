import assert from 'node:assert/strict';
import test from 'node:test';
import {watchVisibleSeconds} from '../src/visibleSeconds';

test('elapsed labels share one visible timer, catch up on resume and release it on last unsubscribe', t => {
 const previous={document:globalThis.document,window:globalThis.window};
 const page=Object.assign(new EventTarget(),{hidden:false});
 const timers=new Map<number,()=>void>();
 let id=0,now=100;
 t.mock.method(Date,'now',()=>now);
 Object.assign(globalThis,{document:page,window:{
  setInterval(callback:()=>void,ms:number){assert.equal(ms,1000);timers.set(++id,callback);return id;},
  clearInterval(key:number){timers.delete(key);},
 }});
 const first:number[]=[],second:number[]=[];
 const toggle=(hidden:boolean)=>{page.hidden=hidden;page.dispatchEvent(new Event('visibilitychange'));};
 const stopFirst=watchVisibleSeconds(value=>first.push(value));
 const stopSecond=watchVisibleSeconds(value=>second.push(value));
 try{
  assert.equal(timers.size,1);
  now+=1000;
  for(const callback of timers.values())callback();
  toggle(true);
  assert.equal(timers.size,0);
  stopFirst();
  now+=45000;
  toggle(false);
  assert.equal(timers.size,1);
  assert.deepEqual(first,[100,1100]);
  assert.deepEqual(second,[100,1100,46100]);
  stopSecond();
  toggle(true);toggle(false);
  assert.equal(timers.size,0);
 }finally{stopFirst();stopSecond();Object.assign(globalThis,previous);}
});
