import {createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import Markdown, {type Components,type ExtraProps} from 'react-markdown';
import {useReplyEntrance} from './replyEntrance';
import remarkGfm from 'remark-gfm';
import type {AICard, AgentRun, Resource} from '../../shared/contracts';
import {remarkAssistantProse} from './assistantProse';
import {mergeObjectCatalog, objectCatalog, objectMatches, remarkObjectReferences, type ObjectCatalog, type ObjectReference} from './objectReferences';
import {fileChangeSourceCards, summarizeFileChanges, type FileChange} from './file-changes-model';
import {sameCard} from './cardEquality';
import {reuseUnchanged} from './snapshotUpdates';
import {FilePreview} from './FilePreview';
import {Glyph, ResourceIcon} from './Icons';
import {MarkdownCodeBlock} from './MarkdownCodeBlock';
import {remarkReplyInfo} from './replyInfo';
import {replyInfoComponents, ReplyInfoSpan} from './ReplyInfoElements';
import {LiveTextMotionBoundary,LiveTextMotionText,pilotSummaryCursorComponents,remarkLiveTextMotion,remarkPilotSummaryCursor} from './liveTextMotion';
import {MarkdownReveal,markdownRevealComponents,remarkRevealText,remarkSpecialistReplyCursor} from './markdownReveal';
import {useReplyWaitingMotion} from './replyWaitingMotion';
import type {LakeAvatarName} from './lakeAvatarCatalog';

const emptyCatalog = objectCatalog();
const References = createContext<{catalog: ObjectCatalog; open?: (reference: ObjectReference) => void}>({catalog: emptyCatalog});
export const AnswerSourceHighlightContext = createContext<{litIds: ReadonlySet<string>; onHover?: (id: string | null) => void}>({litIds: new Set()});
export const useObjectReferences = () => useContext(References);
export const TextOnlyReplies = createContext(false);

function ReferenceDetails({reference, onClose}: {reference: ObjectReference; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => { dialog.current?.close(); if (previous?.isConnected) previous.focus({preventScroll: true}); };
  }, []);
  const resource = reference.resource;
  // Only these display fields are allowed. Never serialize settings or render
  // credentials, connection strings, task arguments or arbitrary tool output.
  const host = resource?.ssh?.host ?? resource?.settings?.host;
  const port = resource?.ssh?.port ?? resource?.settings?.port;
  const rows = resource ? [
    ['类型', reference.description.split(' · ')[0]],
    ['地址', typeof host === 'string' ? host : ''],
    ['端口', typeof port === 'number' || typeof port === 'string' ? String(port) : ''],
    ['用户', resource.ssh?.username ?? ''],
  ] : reference.task ? [['任务', reference.task.name ?? ''], ['状态', reference.task.status], ['说明', reference.task.task]] : [];
  return <dialog ref={dialog} className="object-reference-details" aria-label={`对象详情：${resource?.name ?? reference.label}`} onCancel={event => {event.preventDefault(); onClose();}} onClick={event => {if (event.target === event.currentTarget) {const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();}}}>
    <header><span><Glyph name={reference.icon} size={17}/>{resource?.name ?? reference.label}</span><button type="button" className="icon-button" aria-label="关闭对象详情" onClick={onClose}><Glyph name="close" size={16}/></button></header>
    <dl>{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </dialog>;
}

export function ObjectReferencesProvider({resources, files, tasks, children}: {resources?: readonly Resource[]; files?: readonly FileChange[]; tasks?: readonly AgentRun[]; children: ReactNode}) {
  const parent = useContext(References);
  // A text packet changes the run object without changing its reference.
  const taskDetails = useMemo(() => tasks?.map(({id, name, status, task}) => ({id, name, status, task})), [tasks]);
  const [previousTasks, setPreviousTasks] = useState(taskDetails);
  const referencedTasks = reuseUnchanged(previousTasks, taskDetails);
  if (referencedTasks !== previousTasks) setPreviousTasks(referencedTasks);
  const catalog = useMemo(() => mergeObjectCatalog(parent.catalog, objectCatalog(resources, files, referencedTasks)),
    [parent.catalog, resources, files, referencedTasks]);
  const [selected, setSelected] = useState<ObjectReference | null>(null);
  const value = useMemo(() => ({catalog, open: setSelected}), [catalog]);
  return <References.Provider value={value}>{children}{selected?.file ? <FilePreview file={selected.file} files={[...files ?? []]} target={selected.file.target || '会话文件'} hrefFor={() => '#'} onOpen={file => setSelected({...selected, file, label: file.path})} onClose={() => setSelected(null)}/> : selected && <ReferenceDetails reference={selected} onClose={() => setSelected(null)}/>}</References.Provider>;
}

export function ReplyReferenceScope({cards, children}: {cards: AICard[]; children: ReactNode}) {
  const previous = useRef<{source: AICard[]; files: FileChange[]}>({source: [], files: []});
  const source = useMemo(() => fileChangeSourceCards(cards), [cards]);
  // Rebuilt turn arrays, streamed prose and sidebar state all share the same
  // reference catalog until the file receipts in this turn actually change.
  const unchanged = source.length === previous.current.source.length &&
    source.every((card, index) => sameCard(previous.current.source[index]!, card));
  const changes = unchanged ? previous.current : {source, files: summarizeFileChanges(source).files};
  useLayoutEffect(() => { previous.current = changes; }, [changes]);
  return <ObjectReferencesProvider files={changes.files}>{children}</ObjectReferencesProvider>;
}

function InlineReference({reference}: {reference: ObjectReference}) {
  const {open} = useContext(References);
  const {litIds, onHover} = useContext(AnswerSourceHighlightContext);
  const inspectable = !!open && !!(reference.resource || reference.file || reference.task);
  const lit = litIds.has(reference.key) || undefined;
  const className = `object-reference${reference.resource ? ' message-reference-token' : ''}`;
  const content = <>{reference.resource ? <ResourceIcon kind={reference.resource.jumpServer ? "jumpserver" : reference.resource.kind} size={12}/> : <Glyph name={reference.icon} size={12}/>}<span className="object-reference-label">{reference.label}</span></>;
  const hoverProps = onHover ? {
    onMouseEnter: () => onHover(reference.key),
    onMouseLeave: () => onHover(null),
    onFocus: () => onHover(reference.key),
    onBlur: () => onHover(null),
  } : {};
  return inspectable ? <button type="button" className={className} data-object-kind={reference.kind} data-object-id={reference.key} data-lit={lit} title={reference.description} aria-label={`查看${reference.description}`} {...hoverProps} onClick={() => open(reference)}>{content}</button> : <span className={className} data-object-kind={reference.kind} data-lit={lit} title={reference.description} {...hoverProps}>{content}</span>;
}

const liveTextComponents={
  'lake-live-text':function LiveTextSpan({node}:ExtraProps){
    const start=node?.properties?.['data-live-text-start'];
    return <LiveTextMotionText text={node?.children.map(child=>child.type==='text'?child.value:'').join('')??''} start={typeof start==='number'?start:0} pilotCursor={node?.properties?.['data-pilot-cursor']==='true'}/>;
  },
};

// Keep renderer identity stable while streamed text and snapshots are updated.
const components: Components = {
  ...replyInfoComponents,
  ...liveTextComponents,
  ...pilotSummaryCursorComponents,
  ...markdownRevealComponents,
  pre: MarkdownCodeBlock,
  table: ({node, ...props}) => <div className="markdown-table-scroll"><table {...props}/></div>,
  span: function ReferenceSpan({node, children, ...props}) {
    const {catalog} = useContext(References);
    const key = node?.properties?.['data-object-key'];
    const label = node?.properties?.['data-object-label'];
    if (typeof key === 'string' && typeof label === 'string') {
      const reference = objectMatches(label, catalog).find(match => match.start === 0 && match.end === label.length && match.reference.key === key)?.reference;
      return reference ? <InlineReference reference={reference}/> : <>{children}</>;
    }
    return <ReplyInfoSpan node={node} {...props}>{children}</ReplyInfoSpan>;
  },
};

const textImageComponents:Components={...components,img:({alt})=>alt?<span>{alt}</span>:null};
const plainLink=({children}:ExtraProps&{children?:ReactNode})=><>{children}</>;

const textOnlyComponents:Components={...textImageComponents,a:plainLink};

export const AssistantMarkdown = memo(function AssistantMarkdown({children, className = '', allowImages = true,liveMotion,reveal,animateInitial,finishPending,paceBursts,cursorAvatar,pilotCursor=false,arrive=false}: {children: string; className?: string; allowImages?: boolean;liveMotion?:boolean;reveal?:boolean;animateInitial?:boolean;finishPending?:boolean;paceBursts?:boolean;cursorAvatar?:LakeAvatarName;pilotCursor?:boolean;arrive?:boolean}) {
  const {catalog} = useContext(References);
  const textOnly=useContext(TextOnlyReplies);
  const body = useRef<HTMLDivElement>(null);
  useReplyEntrance(body,arrive);
  useReplyWaitingMotion(body,children,!!cursorAvatar);
  const decorateObjects = useMemo(() => remarkObjectReferences(catalog), [catalog]);
  const proseClass=`ai-markdown assistant-prose${className ? ` ${className}` : ''}`;
  const decorateMotion=liveMotion!==undefined;
  const renderers=textOnly?textOnlyComponents:allowImages?components:textImageComponents;
  const render=useCallback((paintedThrough?:number)=><Markdown remarkPlugins={[
    remarkGfm, remarkAssistantProse, remarkReplyInfo, decorateObjects,
    ...(decorateMotion?[remarkLiveTextMotion]:[]),
    ...(paintedThrough===undefined?[]:[remarkRevealText(paintedThrough)]),
    ...(cursorAvatar?[remarkSpecialistReplyCursor(cursorAvatar)]:[]),
    ...(pilotCursor?[remarkPilotSummaryCursor]:[]),
  ]} components={renderers} skipHtml>{children}</Markdown>,
  [children,decorateObjects,decorateMotion,renderers,cursorAvatar,pilotCursor]);
  const prose=reveal===undefined?render():<MarkdownReveal source={children} active={reveal} animateInitial={animateInitial} finishPending={finishPending} paceBursts={paceBursts} render={render}/>;
  return liveMotion===undefined?<div ref={body} className={proseClass}>{prose}</div>:<LiveTextMotionBoundary ref={body} active={liveMotion} className={proseClass}>{prose}</LiveTextMotionBoundary>;
});
