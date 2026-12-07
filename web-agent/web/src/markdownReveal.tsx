import {Fragment,createContext,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {ExtraProps} from 'react-markdown';
import {splitRevealTokens} from './answerRevealTokens';
import {isLakeAvatarName,type LakeAvatarName} from './lakeAvatarCatalog';
import {SpecialistReplyCursor,SpecialistReplyCursorTail} from './SpecialistReplyCursor';
import {firstGrapheme,lastGrapheme} from './textReveal';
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
const inlineContainers = new Set(['paragraph','heading','strong','emphasis','delete']);
const invisibleTailNodes = new Set(['definition','html','break']);
const VisibleOffset = createContext<number | undefined>(undefined);
const RevealHydrated = createContext<{hydrated: boolean; baseline: number}>({hydrated: false, baseline: Infinity});

function wrapRevealText(node:ProseNode,start?:number) {
  node.type='lakeRevealText';
  const properties:Record<string,unknown>=start===undefined?{}:{'data-reveal-start':start};
  node.data={hName:'lake-reveal-text',hProperties:properties};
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

/** Keep the cursor on painted prose until a later leaf draws its first grapheme. */
export function remarkSpecialistReplyCursor(avatar: LakeAvatarName) {
  return () => (tree:ProseNode) => {
    let replacedAt:number|undefined;
    let firstPending:{properties:Record<string,unknown>;firstLength:number}|undefined;
    const cursorProperties=()=>({'data-cursor-avatar':avatar,...(replacedAt!==undefined&&{'data-cursor-replaced-at':replacedAt})});
    // Walk back only as far as a visible anchor. Tables and fenced code keep
    // their layout and can leave the cursor on the prose above them.
    function anchor(node:ProseNode):boolean {
      const children=node.children??[];
      for(let index=children.length-1;index>=0;index--){
        const child=children[index]!;
        if(invisibleTailNodes.has(child.type))continue;
        if(child.type==='text'||child.type==='lakeRevealText'){
          const value=(child.type==='text'?child.value:child.children?.[0]?.value)??'';
          const trimmed=value.trimStart();
          if(!trimmed)continue;
          if(child.type==='text')wrapRevealText(child);
          const properties=child.data!.hProperties!;
          const start=properties['data-reveal-start'];
          if(typeof start!=='number'){
            Object.assign(properties,cursorProperties());
            return true;
          }
          const firstLength=value.length-trimmed.length+firstGrapheme(trimmed).length;
          const visibleAt=start+firstLength;
          if(replacedAt!==undefined&&visibleAt>=replacedAt)continue;
          Object.assign(properties,cursorProperties());
          firstPending={properties,firstLength};
          replacedAt=visibleAt;
        }else if(textContainers.has(child.type)&&!child.data?.hName){
          if(anchor(child))return true;
        }else if(inlineContainers.has(node.type)){
          children.splice(index+1,0,{type:'lakeSpecialistCursor',data:{hName:'lake-specialist-cursor',hProperties:cursorProperties()}});
          return true;
        }
      }
      return false;
    }
    // A new stage can start with Markdown delimiters or blocks without inline
    // prose. Paint its first prose grapheme or append a cursor anchor reliably.
    if(!anchor(tree)){
      if(firstPending)firstPending.properties['data-cursor-minimum']=firstPending.firstLength;
      else if(tree.children)tree.children.push({
        type:'paragraph',
        children:[{type:'lakeSpecialistCursor',data:{hName:'lake-specialist-cursor',hProperties:cursorProperties()}}],
      });
    }
  };
}

export function MarkdownReveal({source,active,animateInitial,finishPending,paceBursts,render}: MarkdownRevealOptions & {source: string; render: (paintedThrough?:number)=>ReactNode}) {
  const visible = useSmoothText(source,active,{animateInitial,finishPending,paceBursts});
  const [hydrated,setHydrated] = useState(false);
  useEffect(()=>{setHydrated(true);},[]);
  const baselineRef = useRef(visible.length);
  const revealCtx = useMemo(()=>({hydrated,baseline:baselineRef.current}),[hydrated]);
  // Completion with the same source leaves the parsed text nodes mounted,
  // even if references change and the Markdown needs to be parsed again.
  const packet=useRef({source,paintedThrough:visible.length});
  const paintedThrough=packet.current.source===source?packet.current.paintedThrough:visible.length;
  useLayoutEffect(()=>{packet.current={source,paintedThrough};},[source,paintedThrough]);
  const prose=useMemo(()=>render(paintedThrough<source.length?paintedThrough:undefined),[source,render,paintedThrough]);
  return <RevealHydrated.Provider value={revealCtx}><VisibleOffset.Provider value={visible.length}>{prose}</VisibleOffset.Provider></RevealHydrated.Provider>;
}

function cursorAvatar(node: ExtraProps['node'],offset:number|undefined) {
  const replacedAt=node?.properties?.['data-cursor-replaced-at'];
  if(typeof replacedAt==='number'&&(offset===undefined||offset>=replacedAt))return undefined;
  const value = node?.properties?.['data-cursor-avatar'];
  return typeof value === 'string' && isLakeAvatarName(value) ? value : undefined;
}

export const markdownRevealComponents = {
  'lake-reveal-text': function RevealText({node}: ExtraProps) {
    const offset = useContext(VisibleOffset);
    const {hydrated, baseline} = useContext(RevealHydrated);
    const start = node?.properties?.['data-reveal-start'];
    const minimum = node?.properties?.['data-cursor-minimum'];
    const text = node?.children.map(child=>child.type==='text'?child.value:'').join('')??'';
    const shown = offset === undefined || typeof start !== 'number' ? text : text.slice(0,Math.max(typeof minimum==='number'?minimum:0,offset-start));
    const avatar = cursorAvatar(node,offset);
    const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!hydrated || offset === undefined || typeof start !== 'number' || !shown || reduced) {
      return avatar ? <SpecialistReplyCursorTail avatar={avatar}>{shown}</SpecialistReplyCursorTail> : shown;
    }
    const tokens = splitRevealTokens(text);
    const endTrimmed = shown.trimEnd().length;
    const last = avatar ? lastGrapheme(shown.slice(0, endTrimmed)) : undefined;
    return <>
      {tokens.map(tok => {
        if (tok.start >= shown.length) return null;
        const visEnd = Math.min(tok.end, shown.length);
        const isNew = start + tok.start >= baseline;
        if (avatar && last && tok.start <= last.index && last.index < visEnd) {
          const pre = shown.slice(tok.start, last.index);
          const afterCursor = shown.slice(last.index + last.segment.length, visEnd);
          const inner = <>{pre}<span className="specialist-reply-cursor-tail">{last.segment}<SpecialistReplyCursor avatar={avatar}/></span>{afterCursor}</>;
          return isNew ? <span key={tok.start} className="lake-reveal-word">{inner}</span> : <Fragment key={tok.start}>{inner}</Fragment>;
        }
        const slice = shown.slice(tok.start, visEnd);
        return isNew ? <span key={tok.start} className="lake-reveal-word">{slice}</span> : <Fragment key={tok.start}>{slice}</Fragment>;
      })}
    </>;
  },
  'lake-specialist-cursor': function InlineCursor({node}: ExtraProps) {
    const avatar = cursorAvatar(node,useContext(VisibleOffset));
    return avatar ? <SpecialistReplyCursor avatar={avatar}/> : null;
  },
};
