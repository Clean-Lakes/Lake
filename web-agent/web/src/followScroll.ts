type ScrollBox = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;
type Frames = { request: (callback: FrameRequestCallback) => number; cancel: (id: number) => void; now: () => number };

export function conversationCanScroll(box: ScrollBox) {
  return box.scrollHeight - box.clientHeight >= 2;
}

// A downward gesture at the tail (or any gesture before overflow) must not
// leave following paused when the browser has no scroll event to resume it.
export function pausesConversationFollow(box: ScrollBox, direction: number, following = false) {
  return conversationCanScroll(box) && (direction < 0 || !following && !atConversationTail(box));
}

// The tail can be fractional, and WebKit can briefly scroll past it.
export function atConversationTail(box: ScrollBox) {
  return Math.max(0, box.scrollHeight - box.clientHeight) - box.scrollTop < 2;
}

// Scroll events also come from layout/anchoring and our own last frame. Only
// explicit reader gestures pause; reaching the tail can resume a paused reader.
export function followsConversationScroll(box: ScrollBox, following: boolean) {
  return following || atConversationTail(box);
}

// A selected report belongs to the reader's current turn, even in history.
// Reveal its fold after it has gained height without enabling follow-to-tail.
export function revealConversationPreview(panel: HTMLElement) {
  const box = panel.closest<HTMLElement>('.conversation');
  if (!box) return;

  const interaction = new AbortController();
  const cancel = () => {
    cancelAnimationFrame(frame);
    interaction.abort();
  };
  const reveal = () => {
    if (interaction.signal.aborted) return;
    cancel();
    if (!panel.isConnected || panel.inert) return;

    const style = getComputedStyle(box);
    const boxTop = box.getBoundingClientRect().top + box.clientTop;
    const top = boxTop + (parseFloat(style.scrollPaddingTop) || 0) + 12;
    const bottom = boxTop + box.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0) - 12;
    const bounds = panel.getBoundingClientRect();
    // Keep the start of a report in view when the rest needs manual scrolling.
    const down = Math.min(bounds.bottom - bottom, bounds.top - top);
    if (down > 1 && bottom > top) {
      box.scrollTo({
        top: box.scrollTop + down,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  };
  const frame = requestAnimationFrame(() => {
    if (!panel.isConnected || panel.inert) {
      cancel();
      return;
    }
    const expansion = panel.getAnimations().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'grid-template-rows',
    );
    if (expansion) void expansion.finished.then(reveal, cancel);
    else reveal();
  });
  const options = {passive:true, signal:interaction.signal};
  box.addEventListener('wheel', cancel, options);
  box.addEventListener('touchmove', cancel, options);
  box.addEventListener('pointerdown', cancel, options);
  box.addEventListener('keydown', cancel, options);
  return cancel;
}

// Snapshot arrival changes the destination, not the animation cadence. All
// geometry reads and the single scroll write are coalesced into display frames.
export class FollowScroll {
  private frame: number | null = null;
  private previousTime: number | null = null;
  get animating() { return this.frame !== null; }
  constructor(private box: ScrollBox, private following: () => boolean,
    private frames: Frames = {request: callback => window.requestAnimationFrame(callback), cancel: id => window.cancelAnimationFrame(id),
      now: () => performance.now()}, private reducedMotion = false) {}
  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
    if (reduced) this.jump();
  }
  request() {
    if (!this.following() || this.frame !== null) return;
    // Cursor/activity updates are not necessarily new content. Avoid starting
    // an animation and writing scrollTop again when already at the tail.
    if (atConversationTail(this.box)) return;
    this.previousTime = this.frames.now();
    this.frame = this.frames.request(this.tick);
  }
  jump() {
    this.stop();
    if (this.following() && !atConversationTail(this.box)) this.box.scrollTop = Math.max(0, this.box.scrollHeight - this.box.clientHeight);
  }
  stop() {
    if (this.frame !== null) this.frames.cancel(this.frame);
    this.frame = null; this.previousTime = null;
  }
  private tick = (time: number) => {
    if (!this.following()) { this.stop(); return; }
    const destination = Math.max(0, this.box.scrollHeight - this.box.clientHeight);
    const current = this.box.scrollTop;
    const delta = Math.min(32, Math.max(1, time - (this.previousTime ?? time)));
    this.previousTime = time;
    const gap = destination - current;
    // Browsers quantize scrollTop to device pixels. Finish before a subpixel
    // easing step rounds back to the same position and leaves the loop alive.
    if (this.reducedMotion || Math.abs(gap) < 2) {
      this.box.scrollTop = destination; this.frame = null; this.previousTime = null; return;
    }
    const step = Math.max(1, Math.abs(gap) * (1 - Math.exp(-delta / 65)));
    this.box.scrollTop = current + Math.sign(gap) * step;
    this.frame = this.frames.request(this.tick);
  };
}


// Follow rendered line growth, never the SSE cursor or an activity timer. A
// shrinking transcript only updates the baseline; it must not pull the reader up.
export function observeConversationGrowth(container: HTMLElement, request: (viewportChanged: boolean) => void) {
  let height = container.scrollHeight, width = container.clientWidth, viewport = container.clientHeight;
  const measure = () => {
    const nextHeight = container.scrollHeight, nextWidth = container.clientWidth, nextViewport = container.clientHeight;
    const viewportChanged = nextWidth !== width || nextViewport !== viewport;
    const changed = nextHeight > height || viewportChanged;
    height = nextHeight; width = nextWidth; viewport = nextViewport;
    if (changed) request(viewportChanged);
  };
  const resize = new ResizeObserver(measure);
  resize.observe(container);
  const observed = new Set<Element>();
  const syncChildren = () => {
    for (const child of observed) {
      if (child.parentElement === container) continue;
      resize.unobserve(child);
      observed.delete(child);
    }
    for (const child of container.children) {
      if (!observed.has(child)) { resize.observe(child); observed.add(child); }
    }
  };
  syncChildren();
  const children = new MutationObserver(() => { syncChildren(); measure(); });
  children.observe(container, {childList: true});
  return () => { children.disconnect(); resize.disconnect(); };
}

// Conversations and open live logs own independent scroll positions. A gesture
// inside a nested log must not pause the conversation that contains it.
export function bindConversationFollow(box:HTMLElement, state:{following:boolean}, entering=()=>false) {
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let gestureTail: {top:number;height:number;viewport:number} | undefined;
  let gestureFrame: number | undefined;
  const page=box.ownerDocument;
  const follower=new FollowScroll(box,()=>state.following&&!gestureTail&&!page?.hidden,undefined,motion.matches);
  const events=new AbortController();
  const options={signal:events.signal,passive:true};
  const setFollowing=(value:boolean)=>{
    if(gestureFrame!==undefined)window.cancelAnimationFrame(gestureFrame);
    gestureFrame=undefined;
    gestureTail=undefined;
    state.following=value;
    box.dataset.followScroll=value?'tail':'reading';
    if(!value)follower.stop();
  };
  setFollowing(state.following);
  const followGrowth=()=>{
    if(entering())follower.jump();
    else follower.request();
  };
  // A layout change can move scrollTop in WebKit even with no user scroll.
  const movedUp=()=>!!gestureTail&&box.scrollHeight===gestureTail.height&&
    box.clientHeight===gestureTail.viewport&&box.scrollTop<gestureTail.top-1;
  const owns=(event:Event)=>event.target instanceof Element && event.target.closest('[data-follow-scroll]')===box;
  const pauseForScrollInput=()=>{
    if(!state.following||gestureTail)return;
    if(!atConversationTail(box)){setFollowing(false);return;}
    // Keep browser scroll anchoring disabled until input actually moves up.
    const {scrollHeight:height,clientHeight:viewport}=box;
    gestureTail={top:Math.min(box.scrollTop,height-viewport),height,viewport};
    follower.stop();
    // Unconsumed input produces no scroll event. Settle it after the browser
    // has had a frame to scroll, independently of the next content update.
    gestureFrame=window.requestAnimationFrame(()=>{
      gestureFrame=window.requestAnimationFrame(()=>{
        if(gestureTail)setFollowing(!movedUp());
        followGrowth();
      });
    });
  };
  const gesture=(event:Event,delta:number)=>{
    if(event.defaultPrevented||!owns(event))return;
    if(delta<0&&pausesConversationFollow(box,delta,state.following))pauseForScrollInput();
    if(delta>0&&(!state.following||gestureTail)&&atConversationTail(box))setFollowing(true);
  };
  box.addEventListener('wheel',event=>{
    if(!event.ctrlKey&&Math.abs(event.deltaY)>Math.abs(event.deltaX))gesture(event,event.deltaY);
  },options);
  let touchY=0;
  box.addEventListener('touchstart',event=>{touchY=event.touches[0]?.clientY??0;},options);
  box.addEventListener('touchmove',event=>{
    const y=event.touches[0]?.clientY??touchY;
    gesture(event,touchY-y);touchY=y;
  },options);
  box.addEventListener('keydown',event=>{
    if(event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable="true"]'))return;
    if(['ArrowUp','PageUp','Home'].includes(event.key))gesture(event,-1);
    if(['ArrowDown','PageDown','End'].includes(event.key))gesture(event,1);
  },options);
  box.addEventListener('pointerdown',event=>{
    if(event.target!==box||!conversationCanScroll(box))return;
    const left=box.getBoundingClientRect().left+box.clientLeft;
    if(event.clientX<left||event.clientX>=left+box.clientWidth)pauseForScrollInput();
  },options);
  box.addEventListener('pointermove',event=>{
    if(event.buttons===1&&owns(event)&&window.getSelection()?.type==='Range'&&conversationCanScroll(box))setFollowing(false);
  },options);
  box.addEventListener('scroll',()=>{
    if(page?.hidden)return;
    if(movedUp())setFollowing(false);
    else if((!state.following||gestureTail)&&atConversationTail(box))setFollowing(true);
  },options);
  page?.addEventListener('visibilitychange',()=>{
    if(page.hidden){
      if(gestureTail)setFollowing(!movedUp());
      follower.stop();
    }else follower.jump();
  },options);
  motion.addEventListener('change',event=>follower.setReducedMotion(event.matches),options);
  const stopObserving=observeConversationGrowth(box,followGrowth);
  return {follower,setFollowing,dispose(){
    if(gestureFrame!==undefined)window.cancelAnimationFrame(gestureFrame);
    stopObserving();events.abort();follower.stop();delete box.dataset.followScroll;
  }};
}
