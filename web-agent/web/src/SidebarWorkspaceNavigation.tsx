import {useContext,useEffect,useId,useState,type ReactNode} from 'react';
import {SidebarScrollArea} from './SidebarScrollArea';
import {SidebarResourceActions} from './SidebarResourceActions';
import {Glyph} from './Icons';
import {ProjectSwitcher, type ProjectSwitcherProps} from './ProjectSwitcher';
import {TabSelectionIndicator} from './TabSelectionIndicator';
import {WorkbenchSidebar} from './WorkbenchNavigation';

type NavigationPanel = 'specialists'|'resources';
type WorkspaceNavigation = {
 open:boolean;unreadUpdate:boolean;onOpen:()=>void;
};
export type WorkspaceProjectTrigger = {
 name:string;open?:boolean;onOpen:()=>void;
};

function initialPanel(projectId:string|undefined,selected:NavigationPanel):NavigationPanel {
 if(selected==='resources')return 'resources';
 if(projectId)try{if(localStorage.getItem(`lake.sidebar-panel.${projectId}`)==='resources')return 'resources';}catch{}
 return 'specialists';
}

/** Both lists stay mounted so switching preserves their scroll and folder state. */
export function SidebarWorkspaceNavigation({projectId,specialists,specialistRail,children,resourceCount,selectionId,selectedPanel,attention=false,onSelectPanel,workspace,empty,header,headerActions,projectPicker,projectTrigger,contentId}:{
 projectId?:string;specialists:ReactNode;children:ReactNode;resourceCount:number;
 specialistRail?:ReactNode;
 selectionId:string;selectedPanel:NavigationPanel;attention?:boolean;onSelectPanel?:(panel:NavigationPanel,select:()=>void)=>void;workspace?:WorkspaceNavigation;empty?:ReactNode;
 header?:ReactNode;headerActions?:ReactNode;projectPicker?:ProjectSwitcherProps;projectTrigger?:WorkspaceProjectTrigger;contentId?:string;
}) {
 const id=useId();
 const {collapsed,expand}=useContext(WorkbenchSidebar);
 const [resourceActions,setResourceActions]=useState<HTMLElement|null>(null);
 const [selection,setSelection]=useState(()=>({projectId,selectionId,panel:initialPanel(projectId,selectedPanel)}));
 const {panel}=selection;
 if(projectId!==selection.projectId||selectionId!==selection.selectionId){
  setSelection({projectId,selectionId,panel:projectId!==selection.projectId?initialPanel(projectId,selectedPanel):selectedPanel});
 }
 const selectPanel=(panel:NavigationPanel)=>{
  const select=()=>{expand();setSelection({...selection,panel});};
  if(onSelectPanel)onSelectPanel(panel,select);else select();
 };
 useEffect(()=>{if(projectId)try{localStorage.setItem(`lake.sidebar-panel.${projectId}`,panel);}catch{}},[projectId,panel]);
 const specialistsOpen=panel==='specialists';
 const resourcesOpen=panel==='resources';
 const conversationLabel=specialistRail?'对话':'专员';
 const attentionLabel=specialistRail?'对话，专员有待确认事项或未读消息':'专员，有待确认事项或未读消息';
 return <div className="sidebar-workspace-navigation">
  <nav className="sidebar-navigation-rail" aria-label="侧栏视图">
   {projectId&&<><button type="button" className="sidebar-rail-button" aria-label={attention?attentionLabel:conversationLabel} aria-pressed={specialistsOpen}
    aria-controls={`${id}-specialists-panel`} title={conversationLabel}
    onClick={()=>selectPanel('specialists')}>
    <Glyph name="lakeSpecialists" size={22} filled={specialistsOpen}/>{attention&&<span className="sidebar-specialist-attention" aria-hidden="true"/>}
   </button>
   <button type="button" className="sidebar-rail-button" aria-label="资源" aria-pressed={resourcesOpen}
    aria-controls={`${id}-resources-panel`} title="资源" onClick={()=>selectPanel('resources')}><Glyph name="lakeResources" size={22} filled={resourcesOpen}/></button>
   <TabSelectionIndicator className="sidebar-rail-selection" selection={panel} selector=':scope > .sidebar-rail-button[aria-pressed="true"]'/></>}
   {collapsed && !projectTrigger && projectPicker && <ProjectSwitcher {...projectPicker} iconOnly/>}
   {specialistRail}
   {workspace&&<button type="button" className="sidebar-rail-button workspace-rail-button" aria-label={workspace.unreadUpdate?'控制台，有新版本':'控制台'}
    aria-haspopup="dialog" aria-expanded={workspace.open} aria-controls="workspace-console" title="控制台" onClick={workspace.onOpen}>
    <Glyph name="lakeWorkspace" size={22} filled={workspace.open}/>{workspace.unreadUpdate&&<span className="workspace-update-dot" aria-hidden="true"/>}
   </button>}
  </nav>
  <div className="sidebar-navigation-viewport">
   <div id={contentId} className="sidebar-navigation-content" inert={collapsed} aria-hidden={collapsed||undefined}>
    {(projectTrigger || projectPicker || headerActions) && <div className="sidebar-brand-row">
     {projectTrigger ? <button type="button" className="sidebar-project-trigger"
      disabled={collapsed}
      aria-label={`当前项目：${projectTrigger.name}，打开工作区切换项目`}
      aria-haspopup="dialog" aria-expanded={Boolean(projectTrigger.open)} aria-controls="workspace-console"
      aria-keyshortcuts="Meta+P Control+P"
      title={`切换或管理项目（${/Mac/.test(navigator.platform) ? '⌘P' : 'Ctrl P'}）`}
      onClick={projectTrigger.onOpen}>
      <span className="sidebar-project-trigger-name">{projectTrigger.name}</span>
     </button> : projectPicker ? <ProjectSwitcher {...projectPicker} disabled={collapsed || projectPicker.disabled}/> :
     <span className="brand" aria-label="Lake"><strong>Lake</strong></span>}
     {headerActions && <div className="sidebar-brand-actions">{headerActions}</div>}
    </div>}
    {header}
    {projectId?<><section key={`specialists:${projectId}`} className="sidebar-navigation-panel" id={`${id}-specialists-panel`} aria-label={conversationLabel} hidden={!specialistsOpen}>
     <SidebarScrollArea>
      <div className="sidebar-conversation-list">
       {specialists}
       <TabSelectionIndicator
         className="sidebar-conversation-selection"
         selection={specialistsOpen?selectionId:''}
         selector=':is(.sidebar-pilot-entry,.pilot-worker-row,.chat-group-nav-row)[aria-current="page"]'
       />
      </div>
     </SidebarScrollArea>
    </section>
    <section key={`resources:${projectId}`} className="sidebar-navigation-panel sidebar-resources-panel" id={`${id}-resources-panel`} aria-labelledby={`${id}-resources-title`} hidden={!resourcesOpen}>
     <div className="sidebar-content-header">
      <div className="sidebar-content-title"><h2 id={`${id}-resources-title`}>资源</h2><small>{resourceCount}</small></div>
      <div ref={setResourceActions} className="sidebar-resource-actions"/>
     </div>
     <SidebarResourceActions.Provider value={resourceActions}>
      <SidebarScrollArea>{children}</SidebarScrollArea>
     </SidebarResourceActions.Provider>
    </section></>:<SidebarScrollArea>{empty}</SidebarScrollArea>}
   </div>
  </div>
 </div>;
}
