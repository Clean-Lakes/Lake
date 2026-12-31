import test from "node:test";
import assert from "node:assert/strict";
import { atConversationTail, bindConversationFollow, conversationCanScroll, pausesConversationFollow, followsConversationScroll, FollowScroll, observeConversationGrowth } from "../src/followScroll";
import { sameCard } from "../src/cardEquality";

function fixture(reduced = false) {
  let following = true; let next = 0; let now = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  const box = {scrollTop: 0, scrollHeight: 1000, clientHeight: 500};
  const follower = new FollowScroll(box, () => following, {
    request(callback) { callbacks.set(++next, callback); return next; },
    cancel(id) { callbacks.delete(id); },
    now() { return now; },
  }, reduced);
  return {box, follower, callbacks, pause() {following = false;}, frame(time: number) {
    now = time;
    const entries = [...callbacks]; callbacks.clear(); entries.forEach(([, callback]) => callback(time));
  }};
}

test('gestures without room to scroll never strand following; upward reading still pauses',()=>{
 const box={scrollTop:0,scrollHeight:400,clientHeight:500};
 assert.equal(conversationCanScroll(box),false);
 assert.equal(pausesConversationFollow(box,-1),false);
 assert.equal(pausesConversationFollow(box,1),false);
 box.scrollHeight=1000;box.scrollTop=500;
 assert.equal(pausesConversationFollow(box,1),false,'down at tail has no scroll event to resume following');
 assert.equal(pausesConversationFollow(box,-1),true);
 box.scrollTop=200;
 assert.equal(pausesConversationFollow(box,1),true,'manual reading remains in control until reaching tail');
});

test("following advances the same distance in the same time at 60 and 120 Hz", () => {
  function positionAt100ms(hertz: number) {
    const f = fixture();
    f.follower.request();
    for (let index = 1; index <= hertz / 10; index++) f.frame(index * 1000 / hertz);
    return f.box.scrollTop;
  }
  assert.ok(Math.abs(positionAt100ms(60) - positionAt100ms(120)) < 0.01);
});

test('content crossing from empty space into overflow follows and stops at the new tail',()=>{
 const f=fixture();f.box.scrollHeight=300;
 f.follower.request();assert.equal(f.callbacks.size,0);
 f.box.scrollHeight=900;f.follower.request();
 for(let time=0;time<1500;time+=16.67)f.frame(time);
 assert.equal(f.box.scrollTop,400);assert.equal(f.callbacks.size,0);
});

test("stream and resize requests coalesce, and scroll moves between snapshot arrivals", () => {
  const f = fixture();
  f.follower.request(); f.follower.request(); f.follower.request();
  assert.equal(f.callbacks.size, 1);
  f.frame(0); const first = f.box.scrollTop;
  assert.ok(first > 0 && first < 500);
  f.frame(16.67); assert.ok(f.box.scrollTop > first && f.box.scrollTop < 500);
  f.box.scrollHeight = 1200; f.follower.request();
  for (let time = 33.34; time < 1300; time += 16.67) f.frame(time);
  assert.equal(f.box.scrollTop, 700);
  assert.equal(f.follower.animating, false);
});

test("manual reading cancels follow and session cleanup leaves no animation behind", () => {
  const f = fixture(); f.follower.request(); f.frame(0);
  f.pause(); const position = f.box.scrollTop; f.frame(16.67);
  assert.equal(f.box.scrollTop, position); assert.equal(f.callbacks.size, 0);
  f.follower.request(); assert.equal(f.callbacks.size, 0);
  const other = fixture(); other.follower.request(); other.follower.stop();
  assert.equal(other.callbacks.size, 0);
});

test("reduced motion and initial session placement reach the bottom without animation", () => {
  const f = fixture(true); f.follower.request(); f.frame(0);
  assert.equal(f.box.scrollTop, 500); assert.equal(f.callbacks.size, 0);
  const initial = fixture(); initial.follower.jump();
  assert.equal(initial.box.scrollTop, 500); assert.equal(initial.callbacks.size, 0);
});

test("changing motion preference stops live easing and preserves paused reading", () => {
  const f = fixture();
  f.follower.request(); f.frame(0);
  assert.equal(f.follower.animating, true);
  f.follower.setReducedMotion(true);
  assert.equal(f.box.scrollTop, 500);
  assert.equal(f.callbacks.size, 0);
  f.follower.setReducedMotion(false);
  f.box.scrollHeight += 200;
  f.follower.request(); f.frame(16.67);
  assert.ok(f.box.scrollTop > 500 && f.box.scrollTop < 700);
  f.pause();
  const position = f.box.scrollTop;
  f.follower.setReducedMotion(true);
  assert.equal(f.box.scrollTop, position);
  assert.equal(f.callbacks.size, 0);
});

test("device-pixel rounding still reaches the exact tail and stops scheduling frames", () => {
  const f = fixture(); let top = 0;
  Object.defineProperty(f.box, "scrollTop", {get: () => top, set: value => {top = Math.round(value);}});
  f.follower.request();
  for (let time = 0; time < 1500; time += 8.33) f.frame(time);
  assert.equal(top, 500); assert.equal(f.callbacks.size, 0);
});

test("activity-only snapshot updates at the tail never schedule frames or write scroll position", () => {
  const f = fixture(); f.follower.jump();
  let writes = 0, top = f.box.scrollTop;
  Object.defineProperty(f.box, "scrollTop", {get: () => top, set: value => {writes++;top=value;}});
  for (let i=0;i<500;i++) f.follower.request();
  assert.equal(f.callbacks.size, 0); assert.equal(writes, 0);
  // Actual new content still follows; the optimization must not suppress it.
  f.box.scrollHeight += 100; f.follower.request();
  for(let time=0;time<1500;time+=16.67)f.frame(time);
  assert.equal(top,600); assert.ok(writes>0);
});

test("fractional browser tail stays still on activity updates and follows actual new content", () => {
  for (const reduced of [false, true]) {
    const f = fixture(reduced); let top = 0, writes = 0;
    // The DOM reports integer heights even when layout clamps to a half pixel.
    Object.defineProperty(f.box, "scrollTop", {get: () => top, set: value => {
      writes++; top = Math.min(value, f.box.scrollHeight - f.box.clientHeight - 0.5);
    }});
    f.follower.jump(); writes = 0;
    for (let i = 0; i < 100; i++) { f.follower.request(); f.frame(i * 16.67); }
    assert.equal(writes, 0); assert.equal(f.callbacks.size, 0); assert.equal(top, 499.5);
    f.box.scrollHeight += 100; f.follower.request();
    for (let time = 0; time < 1500; time += 16.67) f.frame(time);
    assert.ok(writes > 0); assert.equal(top, 599.5); assert.equal(f.callbacks.size, 0);
  }
});

test("reading just above the tail does not resume following until the reader reaches the bottom", () => {
  const box = {scrollTop: 464, scrollHeight: 1000, clientHeight: 500};
  assert.equal(atConversationTail(box), false);
  box.scrollTop = 498;
  assert.equal(atConversationTail(box), false);
  box.scrollTop = 499.5;
  assert.equal(atConversationTail(box), true);
  box.scrollTop = 500;
  assert.equal(atConversationTail(box), true);
  box.scrollTop = 506;
  assert.equal(atConversationTail(box), true, 'WebKit rubber-band overscroll is still at the tail');
  assert.equal(atConversationTail({scrollTop: 0, scrollHeight: 300, clientHeight: 500}), true);
});

test("unchanged historical cards reuse Markdown, while streamed content and tool state invalidate it", () => {
  const card = {id: "reason", type: "thinking", at: "2026-10-11T00:00:00Z", status: "completed", content: "**historical**", data: {target: "fixture", arguments: {command: "stat fixture"}}};
  assert.ok(sameCard(card, JSON.parse(JSON.stringify(card))));
  assert.equal(sameCard(card, {...card, content: "**updated**"}), false);
  assert.equal(sameCard(card, {...card, status: "pending"}), false);
  assert.equal(sameCard(card, {...card, data: {target: "different host"}}), false);
});


test('conversation observes actual growth, not same-height metadata or content shrink',()=>{
 const previousResize=globalThis.ResizeObserver,previousMutation=globalThis.MutationObserver;
 let resize=()=>{},replace=()=>{},disconnected=0;
 const requests:boolean[]=[];
 const observed=new Set<Element>();
 globalThis.ResizeObserver=class {constructor(callback:()=>void){resize=callback}observe(node:Element){observed.add(node)}unobserve(node:Element){observed.delete(node)}disconnect(){disconnected++}} as unknown as typeof ResizeObserver;
 globalThis.MutationObserver=class {constructor(callback:()=>void){replace=callback}observe(){}disconnect(){disconnected++}} as unknown as typeof MutationObserver;
 try {
  const container={scrollHeight:900,clientHeight:400,clientWidth:700,children:[]} as unknown as HTMLElement;
  const stop=observeConversationGrowth(container,viewportChanged=>requests.push(viewportChanged));
  for(let i=0;i<100;i++)resize();assert.deepEqual(requests,[]);
  Object.assign(container,{scrollHeight:940});resize();assert.deepEqual(requests,[false]);
  Object.assign(container,{scrollHeight:900});resize();assert.deepEqual(requests,[false]);
  const first={parentElement:container as HTMLElement|null}, second={parentElement:container};
  Object.assign(container,{children:[first,second]});replace();assert.deepEqual(requests,[false]);
  assert.deepEqual([...observed],[container,first,second]);
  first.parentElement=null;
  Object.assign(container,{children:[second]});replace();
  assert.deepEqual([...observed],[container,second]);assert.deepEqual(requests,[false]);
  Object.assign(container,{scrollHeight:920});resize();assert.deepEqual(requests,[false,false],'growth uses the post-collapse baseline');
  Object.assign(container,{clientWidth:600});resize();assert.deepEqual(requests,[false,false,true]);
  Object.assign(container,{clientHeight:350});resize();assert.deepEqual(requests,[false,false,true,true]);
  stop();assert.equal(disconnected,2);
 } finally {globalThis.ResizeObserver=previousResize;globalThis.MutationObserver=previousMutation}
});

test('layout scroll events cannot cancel line-growth following, but reader gestures still pause',()=>{
 const f=fixture();f.follower.jump();
 // The last frame/scroll anchoring can dispatch after new layout has grown.
 f.box.scrollTop-=40;
 assert.equal(followsConversationScroll(f.box,true),true);
 assert.equal(pausesConversationFollow(f.box,80,true),false,'downward catch-up keeps a running follow');
 f.box.scrollHeight+=120;f.follower.request();
 for(let time=0;time<1500;time+=16.67)f.frame(time);
 assert.equal(f.box.scrollTop,620);
 assert.equal(pausesConversationFollow(f.box,-80,true),true,'intentional upward reading pauses');
 f.pause();f.box.scrollTop-=80;f.box.scrollHeight+=100;f.follower.request();
 assert.equal(f.callbacks.size,0);assert.equal(followsConversationScroll(f.box,false),false);
 f.box.scrollTop=f.box.scrollHeight-f.box.clientHeight;
 assert.equal(followsConversationScroll(f.box,false),true,'manually reaching the tail resumes following');
});

test('following survives input at the old tail that did not scroll, while actual upward reading holds its position',()=>{
 const previous={Element:globalThis.Element,window:globalThis.window,ResizeObserver:globalThis.ResizeObserver,MutationObserver:globalThis.MutationObserver};
 class ScrollBox extends EventTarget {
  ownerDocument=Object.assign(new EventTarget(),{hidden:false});
  scrollHeight=1000;
  clientHeight=500;
  clientWidth=700;
  scrollTop=500;
  dataset:Record<string,string>={};
  children:Element[]=[];
  closest(){return this;}
 }
 let measure=()=>{},nextFrame=0,now=0;
 const frames=new Map<number,FrameRequestCallback>();
 Object.assign(globalThis,{
  Element:ScrollBox,
  window:{matchMedia:()=>Object.assign(new EventTarget(),{matches:false}),requestAnimationFrame(callback:FrameRequestCallback){frames.set(++nextFrame,callback);return nextFrame;},cancelAnimationFrame(id:number){frames.delete(id);}},
  ResizeObserver:class {constructor(callback:()=>void){measure=callback;}observe(){}disconnect(){}},
  MutationObserver:class {observe(){}disconnect(){}},
 });
 const box=new ScrollBox(),state={following:true};
 const wheel=(deltaY:number,deltaX=0)=>box.dispatchEvent(Object.assign(new Event('wheel'),{deltaX,deltaY}));
 const grow=()=>{box.scrollHeight+=80;measure();};
 const drain=()=>{for(let frame=0;frames.size&&frame<80;frame++){
  const pending=[...frames.values()];frames.clear();now+=16.67;pending.forEach(callback=>callback(performance.now()+now));
 }};
 try {
  const control=bindConversationFollow(box as unknown as HTMLElement,state);
  wheel(-0.4,100);
  assert.equal(state.following,true,'a horizontal gesture keeps the vertical follower engaged');

  wheel(-8);
  grow();
  box.scrollTop-=26;
  box.dispatchEvent(new Event('scroll'));
  drain();
  assert.equal(state.following,true,'a gesture that left the viewport at the old tail does not strand future content');
  assert.equal(box.scrollTop,580);

  wheel(-80);
  box.scrollTop=450;
  box.dispatchEvent(new Event('scroll'));
  grow();drain();
  assert.equal(state.following,false);
  assert.equal(box.scrollTop,450,'actual upward reading stays at the reader’s position');

  box.scrollTop=box.scrollHeight-box.clientHeight;
  control.setFollowing(false);
  wheel(80);
  assert.equal(state.following,true,'downward input at the tail resumes even without a scroll event');
  const visibility=(hidden:boolean)=>{
   box.ownerDocument.hidden=hidden;
   box.ownerDocument.dispatchEvent(new Event('visibilitychange'));
  };
  grow();
  assert.ok(frames.size);
  visibility(true);
  grow();
  assert.equal(frames.size,0,'hidden conversations cancel pending frames and ignore further growth');
  visibility(false);
  assert.equal(box.scrollTop,box.scrollHeight-box.clientHeight,'resume at the new tail without replaying missed frames');
  control.setFollowing(false);
  box.scrollTop=150;
  visibility(true);grow();visibility(false);
  assert.equal(box.scrollTop,150,'returning to a history reader preserves the reading position');
  control.dispose();
 } finally {Object.assign(globalThis,previous);}
});

test('completion relocation keeps the latest reply visible without pulling a history reader',()=>{
 const f=fixture();f.follower.jump();
 // The browser anchors the relocated elapsed caption without changing height.
 f.box.scrollTop-=200;
 assert.equal(followsConversationScroll(f.box,true),true);
 f.follower.request();for(let t=0;t<1500;t+=16.67)f.frame(t);
 assert.equal(f.box.scrollTop,500);
 f.pause();f.box.scrollTop=180;f.follower.jump();
 assert.equal(f.box.scrollTop,180,'completion does not resume intentional history reading');
});
