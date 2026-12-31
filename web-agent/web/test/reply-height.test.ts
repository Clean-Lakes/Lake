import assert from 'node:assert/strict';
import test from 'node:test';
import {observeReplyHeight} from '../src/replyHeight';

test('reply height coalesces resize notifications outside delivery and yields to nested or suspended motion', () => {
  const {document,window,ResizeObserver,requestAnimationFrame,cancelAnimationFrame}=globalThis;
  const page=Object.assign(new EventTarget(),{hidden:false});
  const media=Object.assign(new EventTarget(),{matches:false});
  const frames=new Map<number,()=>void>();
  const box={style:{height:''}} as HTMLElement;
  let observed=false, nested=false, id=0;
  let resize:(height:number)=>void;
  class Observer {
    constructor(callback:ResizeObserverCallback) {
      resize=height=>callback([{borderBoxSize:[{blockSize:height}]} as ResizeObserverEntry],this as unknown as ResizeObserver);
    }
    observe(){observed=true;}
    disconnect(){observed=false;}
  }
  Object.assign(globalThis,{document:page,window:{matchMedia:()=>media},ResizeObserver:Observer,
    requestAnimationFrame(fn:()=>void){frames.set(++id,fn);return id;},
    cancelAnimationFrame(key:number){frames.delete(key);}});
  const paint=()=>{for(const fn of frames.values())fn();frames.clear();};
  const stop=observeReplyHeight(box,{} as HTMLElement,()=>nested);
  try {
    assert.ok(observed);
    resize!(24);resize!(48.5);
    assert.equal(box.style.height,'');
    assert.equal(frames.size,1);
    paint();
    assert.equal(box.style.height,'48.5px');
    nested=true;resize!(69);paint();
    assert.equal(box.style.height,'');
    nested=false;resize!(96);
    page.hidden=true;page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(frames.size,0);
    assert.equal(observed,false);
    page.hidden=false;page.dispatchEvent(new Event('visibilitychange'));
    assert.ok(observed);
    resize!(110);paint();
    assert.equal(box.style.height,'110px');
    media.matches=true;media.dispatchEvent(new Event('change'));
    assert.equal(box.style.height,'');
    assert.equal(observed,false);
  } finally {
    stop();
    Object.assign(globalThis,{document,window,ResizeObserver,requestAnimationFrame,cancelAnimationFrame});
  }
});
