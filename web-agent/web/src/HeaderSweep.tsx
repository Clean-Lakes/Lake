import {useEffect,useRef,useState} from 'react';
import {usePageVisible} from './usePageVisible';
import {useSynchronizedLight} from './synchronizedLight';

export const HEADER_SWEEP_FADE_MS=420;
export const HEADER_SWEEP_ENTER_MS=360;

/** Fade the surface light in gently on start and let it keep gliding while dissolving on exit. */
export function HeaderSweep({active}:{active:boolean}) {
 const visible=usePageVisible();
 const sweep=useRef<HTMLSpanElement>(null);
 useSynchronizedLight(sweep,active&&visible);
 const [retained,setRetained]=useState(active);
 const [shown,setShown]=useState(false);
 useEffect(()=>{
  if(active){
   setRetained(true);
   const frame=window.requestAnimationFrame(()=>setShown(true));
   return ()=>window.cancelAnimationFrame(frame);
  }
  setShown(false);
  if(!retained)return;
  const timer=window.setTimeout(()=>setRetained(false),HEADER_SWEEP_FADE_MS);
  return ()=>window.clearTimeout(timer);
 },[active,retained]);
 if(!active&&!retained)return null;
 const receding=!active||!shown;
 return <span ref={sweep} className={`workspace-header-sweep${receding?' is-receding':''}`} style={{transitionDuration:`${active?HEADER_SWEEP_ENTER_MS:HEADER_SWEEP_FADE_MS}ms`}} aria-hidden="true"><span className="header-sweep-light" style={{animationPlayState:visible?'running':'paused'}}/></span>;
}
