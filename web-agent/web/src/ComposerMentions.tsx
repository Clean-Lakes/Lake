import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type PointerEvent} from "react";
import {api,readableError} from "./api";
import {Glyph,ResourceIcon,type GlyphName} from "./Icons";
import {RoleMentionAvatar} from './RoleMentionAvatar';
import {TabSelectionIndicator} from "./TabSelectionIndicator";
import {useMenuMotion} from "./useMenuMotion";
import type {MCPServerConfig,SkillConfig} from "../../shared/contracts";
import {visibleMentionCategories,mentionTypeLabel,type MentionCategory,type MentionOption,type MentionRow} from "./composerMentionState";
import "./composerMentions.css";

export function useMentionExtensions(open:boolean,sessionId:string|null) {
 const [catalog,setCatalog]=useState<{skills:SkillConfig[];servers:MCPServerConfig[]}>({skills:[],servers:[]});
 const [loading,setLoading]=useState(false),[error,setError]=useState("");
 const [revision,reload]=useState(0);
 useEffect(()=>{
  if(!open||!sessionId)return;
  let cancelled=false;setLoading(true);setError("");setCatalog({skills:[],servers:[]});
  void Promise.allSettled([api.skills(),api.mcpServers()]).then(([skills,servers])=>{
   if(cancelled)return;
   setCatalog({skills:skills.status==="fulfilled"?skills.value.skills:[],servers:servers.status==="fulfilled"?servers.value.servers:[]});
   const failures=[skills,servers].flatMap(result=>result.status==="rejected"?[readableError(result.reason)]:[]);
   setError(failures.length?`扩展列表未能完整加载：${failures.join("；")}`:"");setLoading(false);
  });return()=>{cancelled=true;};
 },[open,sessionId,revision]);
 return {...catalog,loading,error,reload:()=>reload(value=>value+1)};
}
export const mentionRowId = (row: MentionRow) => `composer-mention-${encodeURIComponent(row.key)}`;

const categoryGlyphs: Record<MentionCategory,GlyphName> = {
 all: "listTasks", role: "lakeSpecialists", resource: "lakeResources",
 jumpserver: "shield", skill: "book", mcp: "plug",
};
const emptyMessages: Partial<Record<MentionCategory,string>> = {
 jumpserver: "没有匹配的 JumpServer 资产",
 skill: "没有匹配的已启用 Skill",
 mcp: "没有匹配的已启用 MCP 服务",
};

function revealActiveItem(scroller: HTMLDivElement|null, selector: string) {
 const item=scroller?.querySelector<HTMLButtonElement>(selector);
 if(!scroller||!item)return;
 const top=item.offsetTop, bottom=top+item.offsetHeight;
 // Keep automatic scrolling inside the picker, even when it overlays the transcript.
 if(top<scroller.scrollTop)scroller.scrollTop=top;
 else if(bottom>scroller.scrollTop+scroller.clientHeight)scroller.scrollTop=bottom-scroller.clientHeight;
}

type ComposerMentionsProps = {
 rows: MentionRow[];
 allOptions: MentionOption[];
 index: number;
 query: string;
 category: MentionCategory;
 tree: boolean;
 onCategory: (kind: MentionCategory)=>void;
 onActive: (key: string)=>void;
 onSelect: (row: MentionRow)=>void;
 loading: boolean;
 error: string;
 onReload: ()=>void;
 onImport: ()=>void;
 onClose: ()=>void;
 onFocusInput: ()=>void;
};

export function ComposerMentions({
 rows, allOptions, index, query, category, tree, onCategory, onActive, onSelect,
 loading, error, onReload, onImport, onClose, onFocusInput,
}: ComposerMentionsProps) {
 const list=useRef<HTMLDivElement>(null),menu=useRef<HTMLDivElement>(null),categories=useRef<HTMLDivElement>(null);
 const pointer=useRef<{x:number;y:number}|null>(null);
 const activeRow = rows[index];
 const activeId = activeRow && mentionRowId(activeRow);
 const activeDetail = activeRow?.kind === "option"
  ? [activeRow.path, activeRow.option.detail || mentionTypeLabel(activeRow.option)].filter(Boolean).join(" · ")
  : activeRow?.path;
 const selectAction = activeRow?.kind === "folder" ? (activeRow.expanded ? "收起" : "展开") : "引用";

 function activate(event:PointerEvent<HTMLButtonElement>,row:MentionRow){
  if(event.pointerType==='touch')return;
  const previous=pointer.current,moved=!previous||previous.x!==event.clientX||previous.y!==event.clientY;
  pointer.current={x:event.clientX,y:event.clientY};
  // A keyboard scroll can put a different row under a stationary pointer.
  // Compare coordinates rather than movementX/Y, which WebViews may report as 0.
  if(moved&&row.key!==activeRow?.key)onActive(row.key);
 }
 useEffect(()=>{
  const close=(event:Event)=>{if(event.target instanceof Element&&!menu.current?.contains(event.target)&&!event.target.closest("#message-input"))onClose();};
  document.addEventListener("mousedown",close);document.addEventListener("focusin",close);
  return()=>{document.removeEventListener("mousedown",close);document.removeEventListener("focusin",close);};
 },[onClose]);
 useLayoutEffect(()=>revealActiveItem(list.current,'[aria-selected="true"]'),[activeId,index,category,query,error]);
 useLayoutEffect(()=>revealActiveItem(categories.current,'[aria-pressed="true"]'),[category]);
 useMenuMotion(menu,true,true);

 function dismiss() {
  onClose();
  onFocusInput();
 }

 return <div ref={menu} className="mention-menu composer-mentions" data-menu-motion="true" style={{transformOrigin:"bottom left"}} role="group" aria-label="插入引用"
  onMouseDown={event=>event.preventDefault()} onKeyDown={event=>{
   if(event.key!=="Escape")return;
   event.preventDefault();
   event.stopPropagation();
   dismiss();
  }}>
  <div className="mention-header">
   <strong className="mention-title"><Glyph name="at" size={15}/>插入引用</strong>
   <button type="button" className="mention-query" aria-label="在输入框中搜索引用" onClick={onFocusInput}
    data-filled={!!query||undefined} title={query||"名称、地址、类型或路径"}>
    <Glyph name="search" size={13}/><span>{query||"名称、地址、类型或路径"}</span>
   </button>
   <button type="button" className="mention-close" aria-label="关闭引用" title="关闭引用 · Esc" onClick={dismiss}>
    <Glyph name="close" size={14}/>
   </button>
  </div>
  <div className="mention-columns">
   <div className="mention-categories" ref={categories} role="group" aria-label="引用分类">
    {visibleMentionCategories(allOptions).map(group=><button key={group.kind} type="button"
     data-category={group.kind} aria-pressed={group.kind===category}
     onClick={()=>{onCategory(group.kind);onFocusInput();}}>
     <Glyph name={categoryGlyphs[group.kind]} size={15}/><span>{group.label}</span>
    </button>)}
    <TabSelectionIndicator selection={category} selector='button[aria-pressed="true"]'/>
   </div>
   <div className="mention-result-pane">
    {error&&<div className="mention-error">
     <span role="status" title={error}>{error}</span>
     <button type="button" onClick={()=>{onReload();onFocusInput();}}>重试</button>
    </div>}
    <div className="mention-results" id="composer-mention-options" ref={list} role={tree?"tree":"listbox"} aria-label="引用候选" aria-busy={loading}>
     {rows.map((row,i)=>{
      const option = row.kind === "option" ? row.option : undefined;
      const name = row.kind === "folder" ? row.name : row.option.name;
      const type = option && mentionTypeLabel(option);
      const location = row.kind === "folder" ? row.path : [row.path,name].filter(Boolean).join(" / ");
      return <button key={row.key} id={mentionRowId(row)} tabIndex={-1} type="button"
       role={tree?"treeitem":"option"} aria-selected={i===index} aria-level={tree?row.depth+1:undefined}
       aria-expanded={row.kind==="folder"?row.expanded:undefined}
       aria-label={[location,type].filter(Boolean).join("，")} title={location}
       aria-describedby={i===index?"composer-mention-detail":undefined} className="mention-item"
       data-tree={tree||undefined} style={{"--mention-depth":Math.min(row.depth,4)} as CSSProperties}
       onPointerEnter={event=>activate(event,row)} onPointerMove={event=>activate(event,row)} onClick={()=>onSelect(row)}>
       <span className="mention-row-icon" aria-hidden="true">
        {row.kind==="folder"?<>
         <Glyph name="next" size={11} className="mention-folder-chevron"/>
         <Glyph name="folder" size={16} className="resource-tree-folder-icon"/>
        </>:option?.kind==="role"?<RoleMentionAvatar id={option.id} name={option.name} size={18}/>
        :option?.kind==="resource"?<ResourceIcon kind={option.fromJumpServer?"jumpserver":option.resourceKind??"ssh"} size={16}/>
        :<Glyph name={option?.kind==="skill"?"book":"plug"} size={16}/>}
       </span>
       <span className="mention-entry-label">
        <span className="mention-name">{name}</span>
        {!!query && row.path && <span className="mention-path">{row.path}</span>}
       </span>
       {type && <span className="mention-kind">{type}</span>}
      </button>;
     })}
     {!rows.length&&<p className="mention-empty" role="status">
      {loading?"正在加载…":emptyMessages[category]??"没有匹配的引用"}
     </p>}
    </div>
    <div className="mention-detail" id="composer-mention-detail" title={activeDetail}>{activeDetail}</div>
   </div>
  </div>
  <div className="mention-footer">
   <div className="mention-shortcuts" aria-hidden="true">
    <span className="mention-category-shortcut"><kbd>←</kbd><kbd>→</kbd> 分类</span>
    <span className="mention-move-shortcut"><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
    <span><kbd>Tab</kbd><kbd>↵</kbd> {selectAction}</span>
   </div>
   {(category==="all"||category==="resource")&&<button type="button" onClick={onImport}>
    <Glyph name="plus" size={13}/>导入资源
   </button>}
  </div>
 </div>;
}
