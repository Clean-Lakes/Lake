import {useCallback,useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {TranscriptEntry} from './timeline';

const firstPageTurns = 4;
const turnsPerPage = 8;
const earlierScrollThreshold = 88;
type Turns = readonly (readonly TranscriptEntry[])[];

function groupTranscriptStart(turns:Turns, firstTurnId:string|null, activeSources:ReadonlySet<string>, centeredSource?:string) {
  if (!firstTurnId) return 0;
  const savedIndex = turns.findIndex(turn => turn[0]?.id === firstTurnId);
  if (savedIndex <= 0) return 0;
  const activeIndex = turns.slice(0,savedIndex).findIndex(turn => turn.some(entry =>
    activeSources.has(entry.id) || entry.action?.status === 'pending',
  ));
  const start = activeIndex < 0 ? savedIndex : activeIndex;
  // Keep one page above a notification so the scroll container can center it.
  if (centeredSource && start > 0) {
    const index = turns.findIndex(turn => turn.some(entry => entry.id === centeredSource));
    if (index >= 0) return Math.min(start, Math.max(0, index - turnsPerPage));
  }
  return start;
}

export function useGroupTranscriptHistory({
  turns, enabled, limitOnMount, activeSources, centeredSource, transcript, onInspect,
}: {
  turns:Turns;
  enabled:boolean;
  limitOnMount:boolean;
  activeSources:ReadonlySet<string>;
  centeredSource?:string;
  transcript:RefObject<HTMLDivElement|null>;
  onInspect?:()=>void;
}) {
  const [firstTurnId,setFirstTurnId] = useState(() =>
    enabled && limitOnMount && turns.length > firstPageTurns ? turns.at(-firstPageTurns)?.[0]?.id ?? null : null,
  );
  const afterPrepend = useRef<(()=>void)|undefined>(undefined);
  const start = enabled ? groupTranscriptStart(turns,firstTurnId,activeSources,centeredSource) : 0;
  const visibleFirstId = start > 0 ? turns[start]?.[0]?.id ?? null : null;
  const revealFrom = useCallback((index:number, onReady:()=>void) => {
    if (index < 0 || index >= start) return false;
    afterPrepend.current = onReady;
    setFirstTurnId(index > 0 ? turns[index]?.[0]?.id ?? null : null);
    return true;
  },[start,turns]);

  const revealEarlier = useCallback(() => {
    const box = transcript.current?.closest<HTMLElement>('.conversation');
    const anchor = transcript.current?.querySelector<HTMLElement>('.ai-turn');
    if (!start || afterPrepend.current || !box || box.inert || !anchor) return;
    const focused = document.activeElement?.closest('.group-history-older');
    const offset = anchor.getBoundingClientRect().top-box.getBoundingClientRect().top;
    onInspect?.();
    revealFrom(Math.max(0,start-turnsPerPage),() => {
      onInspect?.();
      const delta = anchor.getBoundingClientRect().top-box.getBoundingClientRect().top-offset;
      box.scrollTo({top:box.scrollTop+delta,behavior:'instant'});
      if (focused && (document.activeElement === focused || document.activeElement === document.body)) {
        box.focus({preventScroll:true});
      }
    });
  },[onInspect,revealFrom,start,transcript]);

  useLayoutEffect(() => {
    // Keep an earlier live turn readable after its execution settles.
    if (enabled && firstTurnId !== visibleFirstId) setFirstTurnId(visibleFirstId);
    const onReady = afterPrepend.current;
    afterPrepend.current = undefined;
    onReady?.();
  },[enabled,firstTurnId,start,visibleFirstId]);

  useEffect(() => {
    const box = transcript.current?.closest<HTMLElement>('.conversation');
    if (!start || !box) return;
    let previousTop = box.scrollTop;
    const lookForEarlier = () => {
      const top = box.scrollTop;
      if (top < previousTop && top <= earlierScrollThreshold) revealEarlier();
      previousTop = top;
    };
    box.addEventListener('scroll',lookForEarlier,{passive:true});
    return () => box.removeEventListener('scroll',lookForEarlier);
  },[revealEarlier,start,transcript]);

  return {start,revealFrom,revealEarlier};
}
