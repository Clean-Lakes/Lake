import {Fragment,createContext,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {ExtraProps} from 'react-markdown';
import {revealTail,splitRevealTokens} from './answerRevealTokens';
import {useSmoothText} from './useSmoothText';

export type MarkdownRevealOptions = {active: boolean; animateInitial?: boolean; finishPending?: boolean; paceBursts?: boolean};

type ProseNode = {
  type: string;
  value?: string;
  children?: ProseNode[];
  position?: {end: {offset?: number}};
  data?: {hName?: string; hProperties?: Record<string, unknown>};
};

const textContainers = new Set(['root','paragraph','heading','blockquote','list','listItem','strong','emphasis','delete']);
const VisibleOffset = createContext<number | undefined>(undefined);
const RevealHydrated = createContext<{hydrated: boolean; baseline: number}>({hydrated: false, baseline: Infinity});

function wrapRevealText(node:ProseNode,start:number) {
  node.type='lakeRevealText';
  node.data={hName:'lake-reveal-text',hProperties:{'data-reveal-start':start}};
  node.children=[{type:'text',value:node.value}];
  delete node.value;
}

/** Preserve the playout cursor across paragraph and inline formatting boundaries. */
export function remarkRevealText(paintedThrough:number) {
  return () => (tree: ProseNode, file: {value: unknown}) => {
    const source=String(file.value??'');
    function visit(node:ProseNode,inheritedEnd?:number) {
      const end=node.position?.end.offset??inheritedEnd;
      if(node.data?.hName||end!==undefined&&end<=paintedThrough)return;
      if(textContainers.has(node.type)){
        const children=node.children??[];
        for(let index=children.length-1;index>=0;index--){
          const child=children[index]!;
          if(child.position?.end.offset!==undefined&&child.position.end.offset<=paintedThrough)break;
          visit(child,index===children.length-1?end:undefined);
        }
        return;
      }
      // Links, code, tables and decorated references keep their parser-owned
      // structure. A literal text leaf can safely be sliced at source offsets.
      if(node.type!=='text'||!node.value||end===undefined)return;
      const value=node.value,start=end-value.length;
      if(start<0||source.slice(start,end)!==value)return;
      wrapRevealText(node,start);
    }
    visit(tree);
  };
}

export function MarkdownReveal({source,active,animateInitial,finishPending,paceBursts,render}: MarkdownRevealOptions & {source: string; render: (paintedThrough?:number)=>ReactNode}) {
  const visible = useSmoothText(source,active,{animateInitial,finishPending,paceBursts});
  const [hydrated,setHydrated] = useState(false);
  useEffect(()=>{setHydrated(true);},[]);
  const [baseline,setBaseline] = useState(visible.length);
  const revealCtx = useMemo(()=>({hydrated,baseline}),[hydrated,baseline]);
  // Completion with the same source leaves the parsed text nodes mounted,
  // even if references change and the Markdown needs to be parsed again.
  const packet=useRef({source,paintedThrough:visible.length});
  const paintedThrough=packet.current.source===source?packet.current.paintedThrough:visible.length;
  useLayoutEffect(()=>{packet.current={source,paintedThrough};},[source,paintedThrough]);
  const hasReveal=paintedThrough<source.length&&baseline<source.length;
  useLayoutEffect(()=>{
    if(!hasReveal)return;
    const media=window.matchMedia('(prefers-reduced-motion: reduce)');
    const settle=()=>{
      if(document.hidden||media.matches)setBaseline(packet.current.source.length);
    };
    settle();
    document.addEventListener('visibilitychange',settle);
    media.addEventListener('change',settle);
    return ()=>{
      document.removeEventListener('visibilitychange',settle);
      media.removeEventListener('change',settle);
    };
  },[hasReveal]);
  const prose=useMemo(()=>render(paintedThrough<source.length?paintedThrough:undefined),[source,render,paintedThrough]);
  return <RevealHydrated.Provider value={revealCtx}><VisibleOffset.Provider value={visible.length}>{prose}</VisibleOffset.Provider></RevealHydrated.Provider>;
}

export const markdownRevealComponents = {
  'lake-reveal-text': function RevealText({node}: ExtraProps) {
    const offset = useContext(VisibleOffset);
    const {hydrated, baseline} = useContext(RevealHydrated);
    const start = node?.properties?.['data-reveal-start'];
    const text = node?.children.map(child=>child.type==='text'?child.value:'').join('')??'';
    const shown = offset === undefined || typeof start !== 'number' ? text : text.slice(0,Math.max(0,offset-start));
    const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // The playback cursor advances on every frame, but only a new packet
    // changes token boundaries. Keep the painted prefix as one text node.
    const tokens = useMemo(() => splitRevealTokens(text), [text]);
    if (!hydrated || offset === undefined || typeof start !== 'number' || !shown || reduced) return shown;
    const tail = revealTail(tokens, shown.length);
    return <>
      <Fragment key="prefix">{shown.slice(0,tail[0]?.start ?? 0)}</Fragment>
      {tail.map(tok => {
        const visEnd = Math.min(tok.end, shown.length);
        const isNew = start + tok.start >= baseline;
        const slice = shown.slice(tok.start, visEnd);
        const key = start + tok.start;
        return isNew ? <span key={key} className="lake-reveal-word">{slice}</span> : <Fragment key={key}>{slice}</Fragment>;
      })}
    </>;
  },
};
