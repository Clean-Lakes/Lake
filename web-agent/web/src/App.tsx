import {ConversationReadMarker,hasUnreadMessages} from './ConversationReadMarker';
import {useGroupNotifications,type NotificationGroup} from './groupNotifications';
import {RoleMentionAvatar} from './RoleMentionAvatar';
import {prepareSessionEntrance} from './sessionEntrance';
import {preferredChannelTask,SpecialistChannel} from './SpecialistChannel';
import {SpecialistTaskDetail} from './SpecialistTaskDetail';
import {SpecialistTaskMetadata} from './SpecialistTaskList';
import type {SpecialistTaskFilters,SpecialistTaskSources} from './specialistTaskListModel';
import {SpecialistTaskControls} from './SpecialistTaskControls';
import {PilotSpecialistQuestions} from './PilotSpecialistQuestions';
import './specialistChannel.css';
import './specialistTaskList.css';
import {DutyDraftAction,ResourceDuties,SpecialistDuty} from './LocalDuty';
import {dutyGroupPreviews} from './dutyGroupPreview';
import {useLocalDuties,type DutyWorkspace} from './useLocalDuties';
import {useDutyRail} from './useDutyRail';
import type {DutyRailEntry} from './dutyRailModel';
import {dutyPending, supportsDuty} from './localDutyModel';
import './localDuty.css';
import {pilotConversationView,PilotWorkspace,usePilotWorkspace} from './PilotWorkspace';
import {ChatGroupNavigation} from './ChatGroup';
import {ChatGroupStart} from './ChatGroupStart';
import {SpecialistAvatarProvider,SuperRoleAvatar} from './SuperRoleAvatar';
import {AgentBackendLogo} from './AgentBackendLogo';
import {conversationActivity,conversationAvatarMotion,pilotIdentity,superTaskHeaderPresentation,specialistTaskActivity,stopControlPresentation} from './superAgentPresentation';
import {pendingPilotWorkPresentation,superPilotActivity} from './superPilotActivity';
import {useTerminalPopover} from './useTerminalPopover';
import {useMenuMotion} from './useMenuMotion';
import {WorkbenchIsland,useWideWorkbench,type WorkbenchIslandHeaderControls} from './WorkbenchIsland';
import {ConversationComposer,ConversationDock,ConversationHeader,ConversationPane,ConversationSendButton} from './ConversationView';
import {GroupDispatchThinking} from './GroupDispatchThinking';
import {LakeIslandCompactLive,LakeIslandDrawer} from './LakeIslandDrawer';
import {deriveLakeIslandPresentation,resolveIslandQuestionTarget} from './lakeIslandStage';
import {useInspectorWindow} from './inspectorWindow';
import {inspectorExitMs,retainConversation,SessionInspectorProvider,useSessionInspector} from './SessionInspectorContext';
import {SessionInspector} from './SessionInspector';
import {inspectorWorker,latestInspectorSelection} from './sessionInspectorModel';
import {applySpecialistInspectionText,InspectionRequestGuard,matchesSpecialistInspection,selectedRoleInspection,snapshotInspectionTarget,watchSpecialistExecution,workerInspectionTarget,type SpecialistInspectionTarget} from './specialistInspection';
import {ServiceResourceFields} from "./ServiceResourceFields";
import {ServiceConfigEdit} from "./ServiceConfigEdit";
import {GrafanaResourceWebhook} from "./GrafanaEventSource";
import {GrafanaResourceRead} from "./GrafanaResourceRead";
import {emptyServiceDraft, resourceTypeOptions, resourceTypeLabel, serviceResourceType, serviceResourceInput, type ResourceInputType} from "./serviceResourceModel";

import {LakeLogo} from "./LakeLogo";
import {WelcomePage,WelcomeSidebar} from "./WelcomePage";
import {FirstRunOnboarding} from "./FirstRunOnboarding";
import {useSessionComposerDraft} from "./sessionComposerDrafts";
import {PilotTaskReferenceChip,pilotTaskParticipants} from './PilotTaskDirectory';
import {MessageText} from './MessageText';
import {SidebarWorkspaceNavigation} from './SidebarWorkspaceNavigation';
import {planComposerDraft} from './PlanMode';
import './planMode.css';
import {DisclosureSummary} from './DisclosureSummary';
import {acceptSnapshot,applyConversationMode,applyMessageReceipt,applySessionModel,reuseUnchanged} from './snapshotUpdates';
import {NaturalMemoryNotice} from './NaturalMemoryNotice';
import {useAutoRefresh} from './useAutoRefresh';
import {applyLiveText} from './liveTextUpdates';
import {SessionStatusDot} from './SessionStatusDot';
import {sreSessionPresentation} from './sreSessionPresentation';
import {workGoalPresentation} from './workGoalPresentation';
import {ComposerMentions,useMentionExtensions,mentionRowId} from "./ComposerMentions";
import {LakePilotControl} from './LakePilotControl';
import {sessionBadgeState} from './sessionBadgeState';
import {pilotIslandModel} from './pilotIslandModel';
import './pilot.css';
import {composerMentionQuery,composerMentionRows,type ComposerMentionQuery,appendComposerMention,appendResourceMention,composerMessage,composerResourceIds,selectComposerMention,mentionOptions,nextMentionCategory,type MentionCategory,type MentionOption,type MentionRow} from "./composerMentionState";
import {projectResourceTree,readExpandedResourceFolders} from "./resource-tree-model";
import {ComposerTextInput,type ComposerInputHandle} from "./ComposerTextInput";
import {AppSelect} from "./AppSelect";
import {ComposerModelSelect} from "./ComposerModelSelect";
import {currentComposerModel,hasComposerModelChoices} from "./composerModelState";
import {modelBrand} from "./modelBrand";
import {useSpecialistModel} from "./useSpecialistModel";
import {CodexModelConfiguration} from "./CodexModelConfiguration";
import {executionAgentBrands} from "./ExecutionAgentIcon";
import {BulkCheckbox, BulkNavigationDelete, type BulkSelection} from "./BulkNavigationDelete";
import {addBulkTargets, bulkCatalogTargets, bulkKey, orderBulkDeletion, type BulkTarget, type BulkDeleteResult} from "./bulkNavigation";
import {NavigationDelete,NavigationMenu,type NavigationDeleteTarget} from "./NavigationDelete";
import {SessionEdit} from "./SessionEdit";
import {TerminalConfigEdit} from "./TerminalConfigEdit";
import { Workflows } from "./Workflows";
import { ProjectMemory } from "./ProjectMemory";
import {DesktopUpdate} from "./DesktopUpdate";
import {WorkspacePage} from "./WorkspacePage";
import { ActivityIndicator } from "./ActivityIndicator";
import { PendingMessages } from "./PendingMessages";
import { ModelSettings, type SettingsNavigationHandle } from "./ModelSettings";
import {WorkspaceConsole} from './WorkspaceConsole';
import {SpecialistManagement} from './SpecialistManagement';
import {availableSettingsPage, type ConsolePage, type SettingsPage} from './workspaceConsoleTabs';
import { readImageSelection } from "./imageAttachments";
import {clipboardFiles,partitionAttachments,attachmentCountLimit} from "./fileAttachments";
import {ComposerAttachments,type PendingAttachment} from './ComposerAttachments';
import {useComposerFileDrop} from './useComposerFileDrop';
import {JumpServerSettings, JumpServerAccounts} from "./JumpServerSettings";
import { ResourceImport } from "./ResourceImport";
import { SSHResourceFields, emptySSH } from "./SSHResourceFields";
import type { PilotTaskReference,SSHConnectionInput,SuperWorker,SpecialistChannelInfo,SpecialistChannelPage } from "../../shared/contracts";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  Action,
  Catalog,
  ChatGroup,
  FirstProjectInput,
  Message,
  AvailableModels,
  AvailableModelEntry,
  Project,
  Resource,
  SessionEvent,
  SessionSnapshot,
  Specialist,
  TerminalHistory,
  TerminalSession,
  WorkSession,
} from "../../shared/contracts";
import { api, ApiRequestError, readableError, type Bootstrap } from "./api";
import {SessionPlansPage} from "./PlanList";
import {isWorkspacePageView,readWorkspaceRoute,workspaceURL,type WorkspacePageView,type WorkspaceRoute} from "./workspaceRoute";
import {useWorkspaceHistory} from "./workspaceHistory";
import {WorkbenchShell} from "./WorkbenchNavigation";
import { AIControls, AITranscript } from "./AIPanel";
import { Glyph, ResourceIcon, type GlyphName } from "./Icons";
import {HeaderSweep} from "./HeaderSweep";
import { SessionActions, SessionStateBadge } from "./SessionPresentation";
import { ContextUsage } from "./ContextUsage";
import { uniqueTerminalRows } from "./terminalAIState";
import { TerminalPane, type TerminalHandle } from "./TerminalPane";
import { TerminalInputQueue } from "./terminalInputQueue";
import { TerminalSidePanel } from "./TerminalSidePanel";
import { reusableResourceTerminal, onlineTerminalOptions, panelTerminalSessions, ResourceTerminalConnections } from "./resourceTerminalState";
import { ResourceTree } from "./ResourceTree";
import { WorkspaceSearch } from "./WorkspaceSearch";
import { ResourceTerminalMenu } from "./ResourceTerminalMenu";
import { defaultGroupOrWorkspaceSession, defaultWorkspaceSession, initialSidebarProject, initialWorkspaceSelection, isUserWorkspaceSession } from "./sidebarState";
import {savedWorkspaceProject,saveWorkspaceProject} from './workspaceProjectPreference';
import {SessionNavigation} from "./SessionNavigation";
import {sortSessionNavigation} from "./sessionNavigationModel";
import { CompositionGuard, isSendKey, parseSendShortcut, sendShortcutStorageKey, type SendShortcut } from "./composerKeyboard";
import {composerCompletionStorageKey} from './composerCompletion';
import { HostKeyTrust } from "./HostKeyTrust";
import { conversationActive, sessionConnection, type StreamState } from "./connection";
import {continuousPilotInput,queuesComposerMessage} from './messageQueue';
import { conversationCanScroll, bindConversationFollow } from "./followScroll";
import { type CommandPolicy, dangerConfirmation } from "../../shared/command-policy";
import './conversationStyles';
import "./workspacePage.css";
import "./memorySettings.css";
import './fileOperationApproval.css';
import './operationApproval.css';
import "./agentTasks.css";
import "./workbenchLayout.js";

// Keep the workflow editor available for later development without exposing it.
const showWorkflows = false;


const sessionLabels: Record<WorkSession["status"], string> = {
  idle: "待命中", investigating: "调查中", waiting_approval: "等待确认", completed: "回复结束", failed: "需要关注",
};
const actionLabels: Record<Action["status"], string> = {
  pending: "等待确认", rejected: "已拒绝", running: "执行中", succeeded: "命令已执行", failed: "执行失败", unknown: "状态待核查",
};
const terminalLabels: Record<TerminalSession["status"], string> = {
  connecting: "连接中", ready: "已连接", busy: "执行中", disconnected: "已断开", unknown: "状态待核查",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
function dateLabel(value: string, compact = false) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : (compact ? timeFormat : dateFormat).format(date);
}
const specialistLabels: Record<string, string> = { terminal: "终端专员", host: "主机专员", logs: "日志专员" };
function resourceLabel(resource?: Resource) { return resource?.name ?? "未知资源"; }
function initialRoute() {
  return readWorkspaceRoute(window.location.search);
}

type TimelineItem =
  | { kind: "message"; at: string; id: string; item: Message }
  | { kind: "specialist"; at: string; id: string; item: Specialist }
  | { kind: "action"; at: string; id: string; item: Action };

function timelineItems(snapshot: SessionSnapshot): TimelineItem[] {
  return [
    ...snapshot.messages.map(item => ({ kind: "message" as const, at: item.createdAt, id: item.id, item })),
    ...snapshot.specialists.map(item => ({ kind: "specialist" as const, at: item.createdAt, id: item.id, item })),
    ...snapshot.actions.map(item => ({ kind: "action" as const, at: item.createdAt, id: item.id, item })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

type ConversationSnapshot = SessionSnapshot & {serverSnapshotCursor?: number};

function hydrateConversation(previous: ConversationSnapshot | null, next: SessionSnapshot): ConversationSnapshot {
  const hydrated: ConversationSnapshot = {...next, serverSnapshotCursor: next.cursor};
  return acceptSnapshot(previous, hydrated);
}

function AppContent() {
  const inspector=useSessionInspector()!;
  const wideWorkbench=useWideWorkbench();
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [authInput, setAuthInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authMode, setAuthMode] = useState<"token" | "password" | null>(null);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [booting, setBooting] = useState(true);
  const [bootLoadingVisible, setBootLoadingVisible] = useState(false);
  useEffect(() => {
    setBootLoadingVisible(false);
    if (!booting) return;
    const timer = setTimeout(() => setBootLoadingVisible(true), 250);
    return () => clearTimeout(timer);
  }, [booting]);
  const [route, setRoute] = useState(initialRoute);
  const routeRef=useRef(route);routeRef.current=route;
  const isWorkspacePage=isWorkspacePageView(route.view);
  const isSettingsPage=route.view==='settings';
  const [settingsVisit,setSettingsVisit]=useState({active:isSettingsPage,id:0});
  // A new visit starts with fresh settings even if the previous view is still fading out.
  if(settingsVisit.active!==isSettingsPage){
    setSettingsVisit({active:isSettingsPage,id:settingsVisit.id+(isSettingsPage?1:0)});
  }
  const settingsNavigation=useRef<SettingsNavigationHandle>(null);
  const [workspaceUpdateUnread,setWorkspaceUpdateUnread]=useState(false);
  const [snapshot, setSnapshot] = useState<ConversationSnapshot | null>(null);
  const liveSnapshot=useRef(snapshot);liveSnapshot.current=snapshot;
  const [sessionError, setSessionError] = useState("");
  const [sessionReload, setSessionReload] = useState(0);
  const [streamState, setStreamState] = useState<StreamState>("connecting");
  const [streamSessionId, setStreamSessionId] = useState<string | null>(null);
  const [warningSessionId, setWarningSessionId] = useState<string | null>(null);
  const [historyVisibleId,setHistoryVisibleId]=useState<string|null>(null);
  const historyVisible=useRef<string|null>(null);historyVisible.current=historyVisibleId;
  const [roleContentReady,setRoleContentReady]=useState<string|null>(null);
  // Child layout effects run before the parent's passive session-ref update.
  // Bind readiness to the rendered route so revisiting a cached channel can reveal.
  const updateRoleContentReady=useCallback((id:string,ready:boolean)=>{if(route.sessionId===id)setRoleContentReady(ready?id:null);},[route.sessionId]);
  const snapshotCache = useRef(new Map<string, ConversationSnapshot>());
  const sidebarPilotButton = useRef<HTMLButtonElement|null>(null);
  useLayoutEffect(() => {
    if (!snapshot) return;
    snapshotCache.current.delete(snapshot.session.id);
    snapshotCache.current.set(snapshot.session.id, snapshot);
    while (snapshotCache.current.size > 8) {
      snapshotCache.current.delete(snapshotCache.current.keys().next().value!);
    }
  }, [snapshot]);
  const [sidebarProjectId, setSidebarProjectId] = useState<string | null>(null);
  const [allSessionGroups, setAllSessionGroups] = useState<string[]>([]);
  const [sessionNavigationBusy,setSessionNavigationBusy]=useState(false);
  const sessionNavigationSaving=useRef(false);
  const [closedSessionGroups, setClosedSessionGroups] = useState<string[]>(() => {
    try { const saved: unknown = JSON.parse(localStorage.getItem("lake.closed-session-groups") || "[]"); return Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []; } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem("lake.closed-session-groups", JSON.stringify(closedSessionGroups)); } catch {} }, [closedSessionGroups]);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "project" } | { kind: "session"; projectId: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkSession | null>(null);
  const [editSession, setEditSession] = useState<WorkSession | null>(null);
  const [editTerminalResource, setEditTerminalResource] = useState<Resource | null>(null);
  const [resourceConfigContext, setResourceConfigContext] = useState<{resource: Resource; x: number; y: number} | null>(null);
  const [sessionContext, setSessionContext] = useState<{session: WorkSession; x: number; y: number} | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [draftProject, setDraftProject] = useState("");
  const [firstRunEditing, setFirstRunEditing] = useState(false);
  const [firstRunSaving, setFirstRunSaving] = useState(false);
  const [firstRunStarter, setFirstRunStarter] = useState<{sessionId: string; roleId?: string} | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [resourceKind, setResourceKind] = useState<ResourceInputType>("ssh");
  const [serviceSettings, setServiceSettings] = useState(emptyServiceDraft());
  const [sshProject, setSshProject] = useState<string | null>(null);
  const [sshParent, setSshParent] = useState<string | null>(null);
  const [workflowProject, setWorkflowProject] = useState<Project | null>(null);
  const [memoryProject, setMemoryProject] = useState<Project | null>(null);
  const [jumpProject,setJumpProject]=useState<Project|null>(null);
  const [jumpAccount,setJumpAccount]=useState<Resource|null>(null);
  const [importProject, setImportProject] = useState<Project | null>(null);
  const [importHexhub, setImportHexhub] = useState(false);
  const [sshName, setSshName] = useState("");
  const [sshDraft, setSshDraft] = useState<SSHConnectionInput>(emptySSH());
  const [sshError, setSshError] = useState("");
  const [sshBusy, setSshBusy] = useState(false);
  const inputQueue = useRef<TerminalInputQueue | null>(null);
  const {draft: composerDraft, setMessageDraft, setMessageDraftFor, setMentionRefs, setImageDraft, setFileDraft, clearSubmitted} = useSessionComposerDraft(route.sessionId);
  const [pilotTaskReferences,setPilotTaskReferences]=useState<ReadonlyMap<string,PilotTaskReference&{sent:boolean}>>(()=>new Map());
  const {message: messageDraft, references: mentionRefs, images: imageDraft, files: fileDraft, ignoreProjectMemory} = composerDraft;
  const attachmentReading = useRef(new Set<string>());
  const [attachmentBatches,setAttachmentBatches] = useState<ReadonlyMap<string,readonly PendingAttachment[]>>(()=>new Map());
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const messageComposition = useRef(new CompositionGuard());
  const [sendShortcut, setSendShortcut] = useState<SendShortcut>(() => {
    try { return parseSendShortcut(localStorage.getItem(sendShortcutStorageKey)); } catch { return "enter"; }
  });
  useEffect(() => { try { localStorage.setItem(sendShortcutStorageKey, sendShortcut); } catch {} }, [sendShortcut]);
  const [completionEnabled,setCompletionEnabled]=useState(()=>{
    try {return localStorage.getItem(composerCompletionStorageKey)!=='off';} catch {return true;}
  });
  useEffect(()=>{
    try {localStorage.setItem(composerCompletionStorageKey,completionEnabled?'on':'off');} catch {}
  },[completionEnabled]);
  const sendShortcutLabel = sendShortcut === "command-enter" ? "Command / Ctrl + Enter" : "Enter";
  const [navigationDelete,setNavigationDelete]=useState<NavigationDeleteTarget|null>(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<BulkTarget[]>([]);
  const [bulkConfirmation, setBulkConfirmation] = useState<BulkTarget[] | null>(null);
  useLayoutEffect(() => {
    setBulkMode(false);
    setBulkSelected(current => current.length ? [] : current);
  }, [route.view]);
  useEffect(() => {
    if (!catalog) return;
    const available = new Set(bulkCatalogTargets(catalog).map(bulkKey));
    setBulkSelected(current => current.every(target => available.has(bulkKey(target))) ? current : current.filter(target => available.has(bulkKey(target))));
  }, [catalog]);
  const [settingsTab,setSettingsTab] = useState<SettingsPage>('models');
  const [settingsBusy,setSettingsBusy] = useState(false);
  const consoleRef = useRef<HTMLDialogElement>(null);
  const typescriptBackend = bootstrap?.backendRuntime === 'typescript';
  const firstRun = typescriptBackend && (catalog?.projects.length === 0 || firstRunSaving);
  const activeSettingsTab = availableSettingsPage(settingsTab, typescriptBackend);
  const [navigationSearchOpen, setNavigationSearchOpen] = useState(false);
  const newSessionButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing || event.repeat) return;
      if(event.key.toLowerCase()==="n"){
        if(/Mac/.test(navigator.platform)?!event.metaKey:!event.ctrlKey)return;
        const button=newSessionButton.current;
        if(!button||button.disabled||button.closest('[hidden],[inert]')||document.querySelector('dialog[open],[role="dialog"]:not(dialog),.modal-scrim'))return;
        event.preventDefault();button.click();return;
      }
      if(firstRun || event.key.toLowerCase()!=="k" || document.querySelector('dialog[open],[role="dialog"]:not(dialog),.modal-scrim'))return;
      event.preventDefault();
      setNavigationSearchOpen(true);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [firstRun]);
  const [compactNavigation, setCompactNavigation] = useState(() => matchMedia("(max-width: 700px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 700px)");
    const update = () => setCompactNavigation(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [conversationMode, setConversationMode] = useState<"conversation" | "activity" | "evidence">("conversation");
  useEffect(() => { setConversationMode("conversation"); }, [route.sessionId]);
  const [agentOptionsOpen, setAgentOptionsOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const permissionButtonRef = useRef<HTMLButtonElement>(null);
  const [modelMenuSession, setModelMenuSession] = useState<string | null>(null);
  const modelMenuOpen = modelMenuSession !== null && modelMenuSession === route.sessionId;
  const setModelMenuOpen = useCallback((open: boolean) => setModelMenuSession(open ? routeRef.current.sessionId : null), []);
  useEffect(() => { setModelMenuSession(null); }, [route.sessionId]);
  const [codexConfiguration,setCodexConfiguration]=useState<{projectId:string;anchor?:HTMLElement|null;channel?:SpecialistChannelInfo}|null>(null);
  const openCodexConfiguration=useCallback((projectId:string|undefined,anchor?:HTMLElement|null,channel?:SpecialistChannelInfo)=>{
    if(!typescriptBackend||!projectId)return;
    setModelMenuOpen(false);
    setCodexConfiguration({projectId,anchor,channel});
  },[typescriptBackend,setModelMenuOpen]);
  const [reasoningSaving,setReasoningSaving]=useState<ReadonlySet<string>>(()=>new Set());
  const modelSaveSessions = useRef(new Set<string>());
  const [modelSaving, setModelSaving] = useState<ReadonlySet<string>>(() => new Set());
  const [modeSaving,setModeSaving]=useState<ReadonlySet<string>>(()=>new Set());
  const modeSaveSessions=useRef(new Set<string>());
  const [modelMenu, setModelMenu] = useState<AvailableModels & { loading: boolean }>({ loading: false, models: [], message: "" });
  const [mention, setMention] = useState<(ComposerMentionQuery & {activeKey?:string}) | null>(null);
  const [mentionCategory, setMentionCategory] = useState<MentionCategory>("all");
  const [expandedMentionFolders, setExpandedMentionFolders] = useState<string[]>([]);
  const messageInputRef = useRef<ComposerInputHandle>(null);
  const [pendingOperation, setPendingOperation] = useState("");
  const messageSending=useRef(false);
  const [messageSubmission,setMessageSubmission]=useState<{session:string;accepted:boolean;messageId?:string}|null>(null);
  const syncModels = useAutoRefresh(async signal => {
    const sessionId = routeRef.current.sessionId;
    return {sessionId, state: await api.modelState(signal, sessionId)};
  }, ({sessionId, state}) => {
    const {available, providers: _providers, settings: _settings, sessionModel, ...model} = state;
    setBootstrap(current => current ? reuseUnchanged(current, {...current, ...model}) : current);
    if (sessionId && sessionModel) setSnapshot(current => applySessionModel(current, sessionId, sessionModel));
    // Legacy discovery remains on demand; background sync only reads local state.
    setModelMenu(current => available ? reuseUnchanged(current, {...available, loading: false}) : current.entries ? {models: [], loading: false} : current);
  }, !!bootstrap?.authenticated && !pendingOperation);
  const [stoppingTurn, setStoppingTurn] = useState(false);
  const [notice, setNotice] = useState("");
  const [resourceTerminalMenu, setResourceTerminalMenu] = useState<string | null>(null);
  const resourceMenuRef = useRef<HTMLDivElement>(null);
  const resourcePopupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!resourceTerminalMenu) return;
    const dismiss = (event: Event) => { if (!resourceMenuRef.current?.contains(event.target as Node) && !resourcePopupRef.current?.contains(event.target as Node)) setResourceTerminalMenu(null); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { document.getElementById(`resource-trigger-${resourceTerminalMenu}`)?.focus(); setResourceTerminalMenu(null); } };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("focusin", dismiss); document.removeEventListener("keydown", key); };
  }, [resourceTerminalMenu]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const terminalVisible=terminalOpen;
  const [terminalContext, setTerminalContext] = useState<{sessionId: string; resourceId: string} | null>(null);
  const activeTerminalContext = useRef(terminalContext);
  activeTerminalContext.current = terminalContext;
  const [resourceTerminalSnapshot, setResourceTerminalSnapshot] = useState<SessionSnapshot | null>(null);
  const [resourceLiveTerminals, setResourceLiveTerminals] = useState<TerminalSession[]>([]);
  const [resourceTerminalConnected, setResourceTerminalConnected] = useState(false);
  const terminalSessionId = terminalContext?.sessionId ?? route.sessionId;
  const [terminalOpeningResource, setTerminalOpeningResource] = useState<string | null>(null);
  const terminalConnections = useRef(new ResourceTerminalConnections());
  const [connectingResources, setConnectingResources] = useState<string[]>([]);
  const [localShell,setLocalShell]=useState("bash");
  const terminalControlRef = useRef<TerminalHandle | null>(null);
  const [terminalOptionsOpen, setTerminalOptionsOpen] = useState(false);
  const [terminalListOpen, setTerminalListOpen] = useState(false);
  const terminalOptionsPopup=useTerminalPopover(terminalOptionsOpen,()=>setTerminalOptionsOpen(false));
  const terminalListPopup=useTerminalPopover(terminalListOpen,()=>setTerminalListOpen(false));
  const retainTerminalOptions=useMenuMotion(terminalOptionsPopup.menu,terminalOptionsOpen,true);
  const retainTerminalList=useMenuMotion(terminalListPopup.menu,terminalListOpen,true);
  const [terminalTabContext, setTerminalTabContext] = useState<{terminal: TerminalSession; x: number; y: number} | null>(null);
  const [commandEditorOpen, setCommandEditorOpen] = useState(false);
  const [restoringStream, setRestoringStream] = useState(false);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  useEffect(()=>{setTerminalOptionsOpen(false);setTerminalListOpen(false);},[terminalId,terminalOpen]);
  const [terminalHistory, setTerminalHistory] = useState<TerminalHistory | null>(null);
  const [terminalHistories, setTerminalHistories] = useState<Record<string, TerminalHistory>>({});
  const terminalHistoriesRef = useRef(terminalHistories);
  terminalHistoriesRef.current = terminalHistories;
  const refreshTerminalHistoryRef = useRef<() => void>(() => {});
  const seenTerminalRevision = useRef(0);
  const [terminalError, setTerminalError] = useState("");
  const [terminalRevision, setTerminalRevision] = useState(0);
  const [terminalRefresh, setTerminalRefresh] = useState(0);
  const [commandDraft, setCommandDraft] = useState("");
  const commandInputRef = useRef<HTMLTextAreaElement>(null);
  const [commandError, setCommandError] = useState("");
  const [confirmedCommand, setConfirmedCommand] = useState<string | null>(null);
  const [confirmedPolicy, setConfirmedPolicy] = useState<CommandPolicy | null>(null);
  const commandTargetRef = useRef({session: terminalSessionId, terminal: terminalId});
  commandTargetRef.current = {session: terminalSessionId, terminal: terminalId};
  const [dangerousAction, setDangerousAction] = useState<Action | null>(null);
  const [dangerText, setDangerText] = useState("");
  const [dangerStage, setDangerStage] = useState(false);
  const readonlyAttempts = useRef(new Set<string>());
  const [commandBusy, setCommandBusy] = useState(false);
  const streamCursor = useRef(0);
  const activeSession = useRef<string | null>(route.sessionId);
  const conversationRef = useRef<HTMLElement>(null);
  const [conversationBox,setConversationBox]=useState<HTMLElement|null>(null);
  const attachConversation=useCallback((node:HTMLElement|null)=>{
    conversationRef.current=node;
    setConversationBox(node);
  },[]);
  const conversationScroll = useRef({ key: "", following: true });
  const conversationFollower = useRef<ReturnType<typeof bindConversationFollow> | null>(null);
  const pauseFollowing = useCallback(() => {
    conversationScroll.current.following = false;
    conversationFollower.current?.setFollowing(false);
  }, []);
  const jumpToLatest = useCallback(() => {
    conversationScroll.current.following = true;
    conversationFollower.current?.setFollowing(true);
    conversationFollower.current?.follower.request();
  }, []);
  const conversationResume=useRef(new Map<string,{
    top:number;
    following:boolean;
    groupAnchor?:{id:string;offset:number};
  }>());
  const inspectConversation = useCallback(() => {
    const box = conversationRef.current;
    if (box && conversationCanScroll(box)) pauseFollowing();
  }, [pauseFollowing]);
  const noticeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string) => {
    setNotice(message);
    if (noticeRef.current) clearTimeout(noticeRef.current);
    noticeRef.current = setTimeout(() => setNotice(""), 5500);
  }, []);
  useEffect(() => () => { if (noticeRef.current) clearTimeout(noticeRef.current); }, []);

  const presentAuth = useCallback(async (message?: string) => {
    snapshotCache.current.clear();
    setAuthRequired(true);
    setAuthMode(null);
    setAuthInput("");
    setAuthError(message ?? "");
    setBootstrap(null);
    setCatalog(null);
    setStreamState("disconnected");
    let mode: "token" | "password" = "token";
    try {
      mode = (await api.authStatus()).mode;
    } catch { /* fall back to the local access-token form */ }
    setAuthMode(mode);
  }, []);

  const handleFailure = useCallback((error: unknown) => {
    if (error instanceof ApiRequestError && error.status === 401) {
      void presentAuth("会话已失效，请重新登录。");
      return;
    }
    notify(readableError(error));
  }, [notify, presentAuth]);
  if (!inputQueue.current) inputQueue.current = new TerminalInputQueue(api.terminalInput, error => handleFailure(error));

  const loadApp = useCallback(async (token?: string) => {
    setBooting(true);
    setCatalogError("");
    setAuthError("");
    try {
      const info = await api.bootstrap(token);
      const data = await api.catalog();
      setBootstrap(info);
      setAuthMode(info.authMode ?? "token");
      setAuthRequired(false);
      setAuthInput("");
      setCatalog(data);
      const selection = initialWorkspaceSelection(data, initialRoute(), savedWorkspaceProject());
      setSidebarProjectId(selection.projectId);
      setRoute(selection.route);
    } catch (error) {
      setBootstrap(null);
      setCatalog(null);
      if (error instanceof ApiRequestError && error.status === 401) {
        if (token) {
          snapshotCache.current.clear();
          setAuthRequired(true);
          setAuthMode("token");
          setAuthError("访问令牌无效。请检查后重试。");
          setStreamState("disconnected");
        } else {
          await presentAuth();
        }
      } else {
        setCatalogError(readableError(error));
      }
    } finally {
      setBooting(false);
    }
  }, [presentAuth]);

  useEffect(() => { const token = new URLSearchParams(window.location.hash.slice(1)).get("token") || undefined;
    if (token) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    void loadApp(token); }, [loadApp]);
  const confirmSettingsNavigation=useCallback(() => routeRef.current.view==='settings'
    ? settingsNavigation.current?.confirmLeave() ?? true : true, []);
  const afterSettings=useCallback((action:()=>void) => {
    const permission=confirmSettingsNavigation();
    if(permission===true)action();
    else if(permission!==false)void permission.then(allowed=>{if(allowed)action();});
  },[confirmSettingsNavigation]);
  const {available: historyAvailable, push: pushHistory, replace: replaceHistory, step: stepHistory} = useWorkspaceHistory(projectId => {
    let next = initialRoute();
    if (catalog) {
      const saved = projectId ?? sidebarProjectId;
      if ((next.sessionId && !catalog.sessions.some(session => session.id === next.sessionId)) ||
          (next.resourceId && !catalog.resources.some(resource => resource.id === next.resourceId))) {
        const selection = initialWorkspaceSelection(catalog, next, saved);
        next = selection.route;
        setSidebarProjectId(selection.projectId);
        window.history.replaceState(window.history.state, "", workspaceURL(window.location.href, next));
      } else {
        setSidebarProjectId(initialSidebarProject(catalog, next, saved) ?? null);
      }
    }
    routeRef.current = next;
    setRoute(next);
    setMobileMenu(false);
  },confirmSettingsNavigation);
  const navigationContext = useRef({catalog, sidebarProjectId});
  navigationContext.current = {catalog, sidebarProjectId};
  const commitNavigation = useCallback((next: WorkspaceRoute, projectId?: string | null, replaceEntry = false) => {
    const current = routeRef.current;
    const {catalog, sidebarProjectId} = navigationContext.current;
    const fromProject = catalog ? initialSidebarProject(catalog, current, sidebarProjectId) ?? null : sidebarProjectId;
    const toProject = projectId === undefined
      ? catalog ? initialSidebarProject(catalog, next, fromProject) ?? null : fromProject
      : projectId;
    const href = window.location.href;
    const location = {url: workspaceURL(href, next), projectId: toProject};
    if (replaceEntry) replaceHistory(location);
    else pushHistory({url: workspaceURL(href, current), projectId: fromProject}, location);
    routeRef.current = next;
    setRoute(next);
    setMobileMenu(false);
  }, [pushHistory, replaceHistory]);
  const navigate=useCallback((next:WorkspaceRoute,projectId?:string|null)=>{
    if(routeRef.current.view==='settings')afterSettings(()=>commitNavigation(next,projectId));
    else commitNavigation(next,projectId);
  },[afterSettings,commitNavigation]);
  const openWorkbenchPage=useCallback((view:WorkspacePageView,tab:SettingsPage='models')=>{
    const current=routeRef.current;
    if(current.view===view){
      if(view==='settings'){
        if(tab==='specialists')afterSettings(()=>setSettingsTab(tab));
        else setSettingsTab(tab);
      }
      return;
    }
    afterSettings(()=>{
      setResourceTerminalMenu(null);setResourceConfigContext(null);
      setAgentOptionsOpen(false);setPermissionsOpen(false);setModelMenuOpen(false);setCodexConfiguration(null);
      if(view==='settings')setSettingsTab(tab);
      const returnView=current.view==='plans'?'plans':current.returnView;
      commitNavigation({...current,view,returnView},undefined,isWorkspacePageView(current.view));
    });
  },[afterSettings,commitNavigation]);
  const openSettings=useCallback((tab:SettingsPage='models')=>openWorkbenchPage('settings',tab),[openWorkbenchPage]);
  const selectConsolePage=(page:ConsolePage)=>{
    if(page==='workspace'||page==='updates')openWorkbenchPage(page);
    else openSettings(page);
  };
  const closeWorkbenchConsole=()=>{
    if(historyAvailable.back){stepHistory(-1);return;}
    afterSettings(()=>{
      const {sessionId,resourceId,returnView}=routeRef.current;
      commitNavigation({sessionId,resourceId,view:returnView},undefined,true);
    });
  };
  useEffect(()=>{
    const openUpdates=()=>openWorkbenchPage('updates');
    window.addEventListener('lake-open-updates',openUpdates);
    return ()=>window.removeEventListener('lake-open-updates',openUpdates);
  },[openWorkbenchPage]);
  const projectShortcutRef=useRef({
    disabled:false,
    overlayOpen:false,
    open:()=>{},
    close:()=>{},
  });
  projectShortcutRef.current={
    disabled:authRequired||booting||!catalog||firstRun,
    overlayOpen:Boolean(memoryProject||bulkConfirmation||navigationDelete||dialog),
    open:()=>openWorkbenchPage('workspace'),
    close:closeWorkbenchConsole,
  };
  useEffect(()=>{
    const shortcut=(event:KeyboardEvent)=>{
      if(event.altKey||event.shiftKey||event.isComposing||event.repeat)return;
      const command=/Mac/.test(navigator.platform)?event.metaKey&&!event.ctrlKey:event.ctrlKey&&!event.metaKey;
      if(!command||event.key.toLowerCase()!=='p')return;
      const current=projectShortcutRef.current;
      if(current.disabled)return;
      if(routeRef.current.view==='workspace'){
        if(current.overlayOpen)return;
        event.preventDefault();
        current.close();
        return;
      }
      if(document.querySelector('dialog[open],[role="dialog"]:not(dialog),.modal-scrim'))return;
      event.preventDefault();
      current.open();
    };
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  const isPlansPage=(route.view==='plans'||route.returnView==='plans')&&!route.resourceId&&!!route.sessionId&&!!catalog?.sessions.some(session=>session.id===route.sessionId&&(isUserWorkspaceSession(session)||session.workspaceRole==='group'));
  const openSessionPlans=useCallback((targetSession:string)=>{
    const box=conversationRef.current;
    if(box&&activeSession.current===targetSession){
      const following=conversationScroll.current.following;
      const top=box.getBoundingClientRect().top;
      const turn=!following&&box.closest('[data-instant-entrance]')
        ? [...box.querySelectorAll<HTMLElement>('.ai-turn')].find(item=>item.getBoundingClientRect().bottom>top)
        : undefined;
      const groupAnchor=turn?{id:turn.id,offset:turn.getBoundingClientRect().top-top}:undefined;
      conversationResume.current.set(targetSession,{top:box.scrollTop,following,groupAnchor});
    }
    pauseFollowing();
    setConversationMode("conversation");
    setAgentOptionsOpen(false);setPermissionsOpen(false);setModelMenuOpen(false);
    navigate({sessionId:targetSession,resourceId:null,view:'plans'});
  },[navigate,pauseFollowing]);
  const openPlans=useCallback(()=>{if(route.sessionId)openSessionPlans(route.sessionId);},[route.sessionId,openSessionPlans]);
  const returnToConversation=useCallback(()=>{
    setConversationMode("conversation");
    navigate({sessionId:route.sessionId,resourceId:null});
    requestAnimationFrame(()=>conversationRef.current?.focus({preventScroll:true}));
  },[navigate,route.sessionId]);
  const sessionId = route.sessionId;
  useEffect(() => { activeSession.current = sessionId; }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !bootstrap || !catalog) {
      setSnapshot(null);
      setStreamSessionId(null);
      return;
    }
    let disposed = false;
    let stream: EventSource | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let textFrame:number|null=null;
    let textEvents:SessionEvent[]=[];
    let requestedReplyRoot:string|undefined;
    let pilotRoutingCursor=0;
    let terminalRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let streamGraceTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const requests = new AbortController();
    const fetchSnapshot = () => api.snapshot(sessionId, AbortSignal.any([requests.signal, AbortSignal.timeout(12000)]));
    let syncing = false;
    let queued = false;
    let queuedRevision = false;
    let restoring = false;
    let everConnected = false;
    let pollingHealthy = false;
    setSnapshot(current => current?.session.id === sessionId ? current : snapshotCache.current.get(sessionId) ?? null);
    setStreamSessionId(sessionId);
    setSessionError("");
    setStreamState("connecting");
    setRestoringStream(false);
    streamCursor.current = 0;

    const refresh = async () => {
      if (syncing) { queued = true; return; }
      syncing = true;
      try {
        const fresh = await fetchSnapshot();
        if (disposed || activeSession.current !== sessionId) return;
        setSnapshot(current=>hydrateConversation(current,fresh));
        streamCursor.current = Math.max(streamCursor.current, fresh.cursor);
        setCatalog(current => current ? {
          ...current,
          sessions: current.sessions.some(session => session.id === fresh.session.id)
            ? current.sessions.map(session => session.id === fresh.session.id ? fresh.session : session)
            : [...current.sessions, fresh.session],
        } : current);
        setSessionError("");
        setRestoringStream(false);
        if (!stream || stream.readyState !== EventSource.OPEN) { pollingHealthy = true; setStreamState("polling"); }
        if (queuedRevision) {
          queuedRevision = false;
          setTerminalRevision(value => value + 1);
        }
      } catch (error) {
        if (!disposed) {
          pollingHealthy = false;
          if (error instanceof ApiRequestError && error.status === 401) handleFailure(error);
          else { setSessionError(readableError(error)); setRestoringStream(true); }
        }
      } finally {
        syncing = false;
        if (queued && !disposed) { queued = false; void refresh(); }
      }
    };
    const onEvent = (incoming: MessageEvent<string>) => {
      try {
        const event = JSON.parse(incoming.data) as SessionEvent;
        if (event.sessionId !== sessionId || typeof event.seq !== "number" || event.seq <= streamCursor.current) return;
        streamCursor.current = event.seq;
        // The workspace stream owns the queue/attendance view. Only an actual
        // reply should invalidate the Pilot transcript.
        const current=liveSnapshot.current;
        const role=current?.session.workspaceRole;
        if(event.type==='specialist'&&event.conversationProgress&&(role==='router'||role==='group'))return;
        if(event.pilotRoutingResult)pilotRoutingCursor=event.seq;
        if(event.conversationMode==='plan'||event.conversationMode==='default'){
          setSnapshot(current=>applyConversationMode(current,sessionId,{mode:event.conversationMode!,cursor:event.seq}));
          return;
        }
        const text=event.textUpdate;
        // A routing result can change which prose belongs in the transcript.
        // Only a full snapshot carries the receipt, even if local deltas advance the cursor.
        const awaitingRoutingResult=(current?.serverSnapshotCursor??0)<pilotRoutingCursor;
        if(text&&!awaitingRoutingResult&&applyLiveText(current,event)){
          textEvents.push(event);
          if(textFrame===null)textFrame=requestAnimationFrame(()=>{
            textFrame=null;
            const batch=textEvents;textEvents=[];
            if(disposed)return;
            setSnapshot(current=>batch.reduce((value,item)=>applyLiveText(value,item)??value,current));
          });
          return;
        }
        if(text?.target==='card'&&text.cardType==='message'&&text.rootTurnId&&text.rootTurnId!==requestedReplyRoot&&
          text.rootTurnId!==liveSnapshot.current?.ai?.rootTurnId&&typeof text.content==='string'&&text.content.trim()){
          // A fast first packet can arrive before the snapshot for its new root.
          // Resolve that binding now rather than waiting for the general poll.
          requestedReplyRoot=text.rootTurnId;
          if(refreshTimer)clearTimeout(refreshTimer);
          refreshTimer=null;
          void refresh();
          return;
        }
        if (event.type === "terminal" && !terminalRefreshTimer) terminalRefreshTimer = setTimeout(() => {
          terminalRefreshTimer = null;
          setTerminalRevision(value => value + 1);
        }, 32);
        // Bound snapshot traffic without postponing every update until a
        // continuous token stream finally goes quiet.
        const delay = event.type === "message" ? 16 : event.type === "terminal" ? 250 : 180;
        if (!refreshTimer) refreshTimer = setTimeout(() => {
          refreshTimer = null;
          void refresh();
        }, delay);
      } catch { /* Keep the current snapshot if an unrelated SSE frame arrives. */ }
    };
    const stopPolling = () => {
      clearTimeout(streamGraceTimer);
      streamGraceTimer = undefined;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    };
    const startPolling = () => {
      if (disposed || document.hidden || pollTimer) return;
      stopPolling();
      queuedRevision = true;
      void refresh();
      pollTimer = setInterval(() => { queuedRevision = true; void refresh(); }, 2000);
    };
    const connectStream = () => {
      if (disposed || document.hidden || stream) return;
      stream = new EventSource(api.eventsUrl(sessionId, streamCursor.current), { withCredentials: true });
      stream.onopen = () => {
        if (disposed) return;
        stopPolling();
        setStreamState("connected");
        if (everConnected || restoring) {
          restoring = false;
          queuedRevision = true;
          setRestoringStream(true);
          void refresh();
        } else setRestoringStream(false);
        everConnected = true;
      };
      stream.onerror = () => {
        if (disposed) return;
        restoring = true;
        if (!pollingHealthy) { setRestoringStream(true); setStreamState("disconnected"); }
        startPolling();
      };
      stream.onmessage = onEvent;
      for (const type of ["session", "message", "specialist", "evidence", "action", "terminal"]) stream.addEventListener(type, onEvent as EventListener);
    };
    let ready = false;
    const visibility = () => {
      if (!ready) return;
      if (document.hidden) {
        stream?.close(); stream = null; stopPolling(); pollingHealthy = false;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = null;
        if(textFrame!==null)cancelAnimationFrame(textFrame);
        textFrame=null;textEvents=[];
        // A hidden tab deliberately suspends its stream; it has not failed.
        setStreamState("connecting"); setRestoringStream(true);
      } else { setStreamState("connecting"); setSessionError(""); restoring = true; startPolling(); connectStream(); }
    };
    document.addEventListener("visibilitychange", visibility);
    (async () => {
      try {
        const first = await fetchSnapshot();
        if (disposed || activeSession.current !== sessionId) return;
        setSnapshot(current=>hydrateConversation(current,first));
        setSessionError("");
        streamCursor.current = first.cursor;
        setCatalog(current => current ? { ...current, sessions: current.sessions.map(session => session.id === first.session.id ? first.session : session) } : current);
        ready = true;
        if (!document.hidden) {
          // Let the stream catch up from the fresh snapshot before polling again.
          streamGraceTimer = setTimeout(startPolling, 2000);
          connectStream();
        }
      } catch (error) {
        if (disposed) return;
        setStreamState("disconnected");
        setRestoringStream(true);
        if (error instanceof ApiRequestError && error.status === 401) handleFailure(error);
        else setSessionError(readableError(error));
      }
    })();
    return () => {
      disposed = true;
      requests.abort();
      document.removeEventListener("visibilitychange", visibility);
      stopPolling();
      stream?.close();
      if (refreshTimer) clearTimeout(refreshTimer);
      if(textFrame!==null)cancelAnimationFrame(textFrame);
      if (terminalRefreshTimer) clearTimeout(terminalRefreshTimer);
    };
  }, [sessionId, sessionReload, Boolean(bootstrap), Boolean(catalog), handleFailure]);

  useEffect(() => {
    if (!activeTerminalContext.current) {
      setTerminalOpen(false);
      setTerminalOpeningResource(null);
      setTerminalOptionsOpen(false); setTerminalListOpen(false); setCommandEditorOpen(false);
      setTerminalId(null);
      setTerminalHistory(null);
      setTerminalError("");
      setCommandDraft("");
      setCommandError("");
      setConfirmedCommand(null);
      setDangerousAction(null);
      setDangerStage(false);
      setDangerText("");
    }
    setAgentOptionsOpen(false);
    setPermissionsOpen(false);
    setMention(null);
  }, [sessionId]);

  const refreshResourceTerminal = useCallback(async (signal?: AbortSignal) => {
    const context = activeTerminalContext.current;
    if (!context) return;
    const [fresh, live] = await Promise.all([api.snapshot(context.sessionId, signal), api.resourceTerminals(context.resourceId, signal)]);
    if (activeTerminalContext.current !== context) return;
    setResourceTerminalSnapshot(fresh);
    setResourceLiveTerminals(live.terminals);
    setResourceTerminalConnected(true);
    setTerminalRevision(value => value + 1);
    return fresh;
  }, []);
  useEffect(() => {
    if (!terminalContext || !terminalOpen || !bootstrap) return;
    let disposed = false;
    let syncing = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let terminalRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      if (disposed || syncing) return;
      syncing = true;
      try { await refreshResourceTerminal(); }
      catch (error) { if (!disposed) { setResourceTerminalConnected(false); setTerminalError(readableError(error)); } }
      finally { syncing = false; }
    };
    const stream = new EventSource(api.eventsUrl(terminalContext.sessionId, resourceTerminalSnapshot?.cursor ?? 0), {withCredentials: true});
    const update = (event?: Event) => {
      if (event?.type === "terminal" && !terminalRefreshTimer) terminalRefreshTimer = setTimeout(() => {
        terminalRefreshTimer = null;
        setTerminalRevision(value => value + 1);
      }, 32);
      if (!timer) timer = setTimeout(() => { timer = null; void refresh(); }, event?.type === "terminal" ? 250 : 80);
    };
    stream.onopen = update;
    stream.onerror = update;
    stream.onmessage = update;
    for (const type of ["terminal", "session", "action"]) stream.addEventListener(type, update);
    void refresh();
    const poll = setInterval(() => { if (!document.hidden) void refresh(); }, 2000);
    return () => { disposed = true; stream.close(); clearInterval(poll); if (timer) clearTimeout(timer); if (terminalRefreshTimer) clearTimeout(terminalRefreshTimer); };
  }, [terminalContext, terminalOpen, bootstrap, refreshResourceTerminal]);

  useEffect(() => {
    if (!terminalSessionId || !terminalId) { setTerminalHistory(null); refreshTerminalHistoryRef.current = () => {}; return; }
    if (!terminalOpen) return;
    let cancelled = false;
    let syncing = false;
    let queued = false;
    setTerminalError("");
    const refresh = async () => {
      if (cancelled) return;
      if (syncing) { queued = true; return; }
      syncing = true;
      try {
        const outputOnly = terminalHistoriesRef.current[terminalId]?.terminal.interactive === true;
        const history = await api.terminalHistory(terminalSessionId, terminalId, undefined, outputOnly);
        if (!cancelled) {
          const merged = outputOnly ? { ...history, entries: terminalHistoriesRef.current[terminalId]?.entries ?? [] } : history;
          setTerminalHistory(merged);
          setTerminalHistories(current => ({...current, [merged.terminal.id]: merged}));
        }
      } catch (error) {
        if (!cancelled) { setTerminalError(readableError(error)); handleFailure(error); }
      } finally {
        syncing = false;
        if (queued && !cancelled) { queued = false; void refresh(); }
      }
    };
    refreshTerminalHistoryRef.current = () => { void refresh(); };
    void refresh();
    return () => { cancelled = true; if (refreshTerminalHistoryRef.current) refreshTerminalHistoryRef.current = () => {}; };
  }, [terminalId, terminalOpen, terminalSessionId, terminalRefresh, handleFailure]);
  useEffect(() => {
    if (seenTerminalRevision.current === terminalRevision) return;
    seenTerminalRevision.current = terminalRevision;
    refreshTerminalHistoryRef.current();
  }, [terminalRevision]);

  const activeSnapshot = snapshot?.session.id === sessionId ? snapshot : sessionId && catalog?.sessions.some(session => session.id === sessionId) ? snapshotCache.current.get(sessionId) ?? null : null;
  const loadedMessageIds=useMemo(()=>new Set(activeSnapshot?.messages.map(message=>message.id)),[activeSnapshot?.messages]);
  const selectedSession = activeSnapshot?.session ?? catalog?.sessions.find(item => item.id === sessionId);
  const isSpecialistTasks=selectedSession?.workspaceRole==='role';
  const isSpecialistExecution=selectedSession?.workspaceRole==='worker'||selectedSession?.workspaceRole==='legacy'&&!!activeSnapshot?.superagent?.task;
  const isChatGroup=selectedSession?.workspaceRole==='group';
  const groupSessionId = isChatGroup ? sessionId : null;
  // Commit the selected row and header before rendering a cached group transcript.
  const deferredGroupSessionId = useDeferredValue(groupSessionId);
  const groupHistoryPending = groupSessionId !== null && groupSessionId !== deferredGroupSessionId;
  const isPilotConversation=isChatGroup||selectedSession?.workspaceRole==='router';
  const canCompose=!!selectedSession&&(isUserWorkspaceSession(selectedSession)||isChatGroup)&&selectedSession.workspaceRole!=='legacy';
  const currentSessionPresentation = selectedSession ? workGoalPresentation(activeSnapshot)??sreSessionPresentation(selectedSession,activeSnapshot?.sre?.tasks,activeSnapshot?.ai?.turnStartedAt) : {};
  const currentSessionStatus = currentSessionPresentation.status ?? selectedSession?.status;
  const selectedResource = catalog?.resources.find(item => item.id === route.resourceId);
  useEffect(()=>{inspector.reset();},[sessionId,route.resourceId,isPlansPage,conversationMode]);
  const [pilotReports,setPilotReports]=useState<{sessionId:string;ids:ReadonlySet<string>}|null>(null);
  const onPilotReportsPresented=useCallback((id:string,ids:readonly string[])=>{
    if(id!==sessionId)return;
    setPilotReports(previous=>{
      const seen=previous?.sessionId===id?previous.ids:undefined;
      return seen&&ids.every(messageId=>seen.has(messageId))?previous:{sessionId:id,ids:new Set([...(seen??[]),...ids])};
    });
  },[sessionId]);
  const [roleReplyActivity,setRoleReplyActivity]=useState<{sessionId:string;state:'running'|'waiting'|'idle'}|null>(null);
  const updateRoleReplyActivity=useCallback((id:string,state:'running'|'waiting'|'idle')=>setRoleReplyActivity(previous=>previous?.sessionId===id&&previous.state===state?previous:{sessionId:id,state}),[]);
  const [roleInspection,setRoleInspection]=useState<SessionSnapshot|null>(null);
  const roleInspectionView=useRef(roleInspection);roleInspectionView.current=roleInspection;
  const [roleTasks,setRoleTasks]=useState<{sessionId:string;workers:SuperWorker[];page:SpecialistChannelPage}|null>(null);
  const taskListVisits=useRef(new Map<string,SpecialistTaskFilters&{scrollTop:number;taskId?:string;sessionId?:string}>());
  const taskDetailFocus=useRef<string|undefined>(undefined);
  const updateRoleTasks=useCallback((id:string,workers:SuperWorker[],page:SpecialistChannelPage)=>setRoleTasks({sessionId:id,workers,page}),[]);
  const roleWorkers=roleTasks?.sessionId===sessionId?roleTasks.workers:[];
  const roleInspectionRequest=useRef(new InspectionRequestGuard());
  const pendingRoleInspection=useRef<{selection:typeof inspector.selection;current:()=>boolean}|undefined>(undefined);
  const inspectionSelection=useRef(inspector.selection);inspectionSelection.current=inspector.selection;
  useLayoutEffect(()=>{roleInspectionRequest.current.cancel();pendingRoleInspection.current=undefined;setRoleInspection(null);},[sessionId,activeSnapshot?.session.projectId,route.resourceId,isPlansPage]);
  useLayoutEffect(()=>{
    const pending=pendingRoleInspection.current;
    if(pending&&inspector.selection!==pending.selection){roleInspectionRequest.current.cancel();pendingRoleInspection.current=undefined;}
    if(roleInspection&&(!inspector.selection||inspector.selection.sessionId!==roleInspection.session.id||inspector.selection.canonicalGoalId!==roleInspection.superagent?.task.taskId)){
      roleInspectionRequest.current.cancel();
      if(!inspector.selection&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const timer=setTimeout(()=>setRoleInspection(null),inspectorExitMs);
        return()=>clearTimeout(timer);
      }
      setRoleInspection(null);
    }
  },[inspector.selection,roleInspection?.session.id,roleInspection?.superagent?.task.taskId]);
  const inspectedSnapshot=roleInspection??activeSnapshot;
  const inspectRoleTask=async(target:string,selectedWorker?:SuperWorker,requestedTab?:'plan'|'execution')=>{
    const expected=selectedWorker??roleWorkers.find(worker=>worker.sessionId===target);
    if(!expected||expected.sessionId!==target)return;
    const identity=workerInspectionTarget(expected,activeSnapshot?.session.projectId??'');
    if(!identity){handleFailure(new Error('任务不属于当前项目或执行身份已变化'));return;}
    const tab=requestedTab??(expected.task.summary&&!['running','queued','waiting_external','waiting_user'].includes(expected.task.state)?'plan':'execution');
    if(roleInspection?.session.id===target&&roleInspection.superagent?.task.taskId===expected.task.taskId&&inspector.selection?.sessionId===target&&inspector.selection.tab===tab)return;
    const request=roleInspectionRequest.current.begin(),selection=inspectionSelection.current;
    pendingRoleInspection.current={selection,current:request.current};
    try{const next=await api.snapshot(target,request.signal,expected.task.taskId);if(!request.current()||inspectionSelection.current!==selection)return;
      if(!matchesSpecialistInspection(next,identity))throw new Error('任务不属于当前项目或执行身份已变化');
      pendingRoleInspection.current=undefined;
      setRoleInspection(next);inspector.open({...latestInspectorSelection(next,tab),followLatest:false});
    }catch(error){if(request.current()&&inspectionSelection.current===selection)handleFailure(error);}
    finally{if(pendingRoleInspection.current?.current===request.current)pendingRoleInspection.current=undefined;}
  };
  const refreshRoleInspection=useCallback(async(signal?:AbortSignal,target?:SpecialistInspectionTarget)=>{
    const opened=roleInspectionView.current;
    if(!opened)return;
    const identity=target??snapshotInspectionTarget(opened),current=roleInspectionRequest.current.capture();
    const selected=()=>{const value=inspectionSelection.current;return value?.sessionId===identity?.sessionId&&value?.canonicalGoalId===identity?.taskId;};
    if(!identity||!matchesSpecialistInspection(opened,identity)||!selected())return;
    try{
      const timeout=AbortSignal.timeout(12000);
      const next=await api.snapshot(identity.sessionId,signal?AbortSignal.any([signal,timeout]):timeout,identity.taskId);
      if(signal?.aborted||!current()||!selected())return;
      if(!matchesSpecialistInspection(next,identity))throw new Error('任务不属于当前项目或执行身份已变化');
      setRoleInspection(previous=>{
        if(!previous||next.cursor<previous.cursor||!matchesSpecialistInspection(previous,identity))return previous;
        return reuseUnchanged(previous,next);
      });
    }catch(error){if(!signal?.aborted&&current()&&selected())handleFailure(error);}
  },[handleFailure]);
  useEffect(()=>{
    const opened=roleInspectionView.current;
    if(!opened)return;
    const target=snapshotInspectionTarget(opened);
    if(!target||inspector.selection?.sessionId!==target.sessionId||inspector.selection.canonicalGoalId!==target.taskId)return;
    let frame:number|undefined;
    let text:SessionEvent[]=[];
    const unsubscribe=watchSpecialistExecution(target.sessionId,opened.cursor,signal=>refreshRoleInspection(signal,target),event=>{
      const view=roleInspectionView.current;
      if(!view||!applySpecialistInspectionText(view,target,event))return false;
      text.push(event);
      if(frame===undefined)frame=requestAnimationFrame(()=>{
        frame=undefined;
        const batch=text;text=[];
        setRoleInspection(previous=>{
          const selection=inspectionSelection.current;
          if(selection?.sessionId!==target.sessionId||selection.canonicalGoalId!==target.taskId||
            !previous||!matchesSpecialistInspection(previous,target))return previous;
          return batch.reduce((view,item)=>applySpecialistInspectionText(view,target,item)??view,previous);
        });
      });
      return true;
    });
    return()=>{unsubscribe();if(frame!==undefined)cancelAnimationFrame(frame);};
  },[sessionId,roleInspection?.session.id,roleInspection?.superagent?.task.taskId,inspector.selection?.sessionId,inspector.selection?.canonicalGoalId,refreshRoleInspection]);
  const inspectorOpen=conversationMode!=='conversation'&&!!inspectedSnapshot&&inspector.selection?.sessionId===inspectedSnapshot.session.id&&!selectedResource&&!isPlansPage;
  const selectedProjectId = selectedResource?.projectId ?? selectedSession?.projectId;
  useEffect(() => {
    if (selectedProjectId) setSidebarProjectId(selectedProjectId);
  }, [selectedProjectId]);
  const savedProjectId = catalog?.projects.some(project => project.id === sidebarProjectId) ? sidebarProjectId : null;
  useEffect(() => { if (savedProjectId) saveWorkspaceProject(savedProjectId); }, [savedProjectId]);
  const resourceMap = new Map((catalog?.resources ?? []).map(resource => [resource.id, resource]));
  const sshParentName = sshParent ? (catalog?.resourceTree ?? []).find(node => node.id === sshParent)?.name ?? "" : "";
  const visibleSessionError = streamSessionId === sessionId ? sessionError : "";
  const connection = sessionConnection({ ready: !!bootstrap && !!catalog, sessionId, streamSessionId, streamState,
    snapshotReady: !!activeSnapshot, restoring: restoringStream, error: visibleSessionError });
  const connected = connection.connected;
  useEffect(() => {
    setWarningSessionId(null);
    if (!connection.warning) return;
    const timer = setTimeout(() => setWarningSessionId(sessionId), 800);
    return () => clearTimeout(timer);
  }, [connection.warning, sessionId]);
  const sessionConnected = connected && !!activeSnapshot && !!selectedSession;
  const modelConfigured = bootstrap?.modelConfigured === true;
  const persistentMode = bootstrap?.terminalMode === "pty";
  const terminalConnected = terminalContext ? !!bootstrap && !!catalog && resourceTerminalConnected : sessionConnected;
  const conversationTerminals = activeSnapshot?.terminals ?? [];
  const terminalList = panelTerminalSessions(catalog?.terminals ?? [], conversationTerminals, terminalContext ? resourceLiveTerminals : [], terminalContext?.resourceId);
  const terminalOptions = onlineTerminalOptions(terminalList, id => resourceLabel(resourceMap.get(id)));
  const resourceTerminals = uniqueTerminalRows([
    ...(catalog?.terminals ?? []).filter(t => t.interactive === true && t.sessionId !== activeSnapshot?.session.id),
    ...[...conversationTerminals, ...(terminalContext ? terminalList : [])].filter(t => t.interactive === true && t.status !== "disconnected").map(t => ({ ...t, sessionTitle: t.sessionId === activeSnapshot?.session.id ? activeSnapshot?.session.title : t.ownerTitle || catalog?.terminals?.find(row=>row.id===t.id)?.sessionTitle })),
  ]);
  const latestReadyTerminal = (resourceId: string) => [...conversationTerminals]
    .filter(terminal => terminal.resourceId === resourceId && terminal.status === "ready")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const activeTerminalOption=terminalOptions.find(option=>option.terminal.id===terminalId);
  const currentTerminal = terminalList.find(item => item.id === terminalId) ?? (terminalHistory?.terminal.id === terminalId ? terminalHistory.terminal : undefined);
  const terminalResource = resourceMap.get(currentTerminal?.resourceId ?? terminalOpeningResource ?? "");
  const pendingApproval = activeSnapshot?.actions.some(action => action.status === "pending") ?? false;
  const isLegacyHistory=selectedSession?.workspaceRole==='legacy';
  const canConfigurePlan=isPilotConversation;
  const roleBusy=activeSnapshot?.session.workspaceRole==='role'&&roleReplyActivity?.sessionId===sessionId&&roleReplyActivity.state!=='idle';
  const turnActive = !isLegacyHistory&&(!!roleBusy||conversationActive(activeSnapshot, selectedSession?.status));
  const historyDataReady=!!activeSnapshot&&!groupHistoryPending&&(activeSnapshot.session.workspaceRole!=='role'||roleContentReady===sessionId);
  const waitingForHistory=isChatGroup?!historyDataReady:historyVisibleId!==sessionId;
  const historyPending=groupHistoryPending||(waitingForHistory&&!visibleSessionError);
  const hasMessageDraft = !!(messageDraft.trim() || mentionRefs.length || imageDraft.length || fileDraft.length);
  const submittingHere=messageSubmission?.session===sessionId?messageSubmission:null;
  const sendFeedback=submittingHere?(submittingHere.accepted?"已发送，正在更新":"正在发送"):null;
  const groupSendFeedback=isChatGroup&&conversationMode==='conversation';
  const submittingMessageId=submittingHere?.messageId;
  const groupSubmissionLabel=groupSendFeedback&&submittingHere&&
    (!submittingMessageId||!activeSnapshot?.messages.some(message=>message.id===submittingMessageId))
    ? submittingHere.accepted?"等待处理":"正在发送"
    : undefined;
  const continuousPilot=continuousPilotInput(activeSnapshot,bootstrap?.backendRuntime);
  const queueMode = queuesComposerMessage(activeSnapshot,bootstrap?.backendRuntime,turnActive);
  const messageBlocked = selectedSession?.status === "investigating" || bootstrap?.aiRuntime === "go" && activeSnapshot?.ai?.status === "waiting_approval";
  useEffect(() => {
    if (currentTerminal?.status !== "disconnected") return;
    const next = terminalOptions[0]?.terminal;
    if (next) selectTerminalTab(next);
    else { setTerminalId(null); setTerminalHistory(null); }
  }, [currentTerminal?.status, terminalId, terminalOptions]);
  useEffect(() => {
    if (!terminalVisible || commandBusy || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready") return;
    const frame = requestAnimationFrame(() => terminalControlRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [terminalVisible, commandBusy, terminalId, currentTerminal?.holder, currentTerminal?.status, terminalHistory?.terminal.id]);

  useLayoutEffect(() => {
    const container = conversationBox;
    if (!container || !activeSnapshot || groupHistoryPending || route.resourceId || isPlansPage || isSpecialistTasks || isSpecialistExecution) {
      conversationScroll.current = { key: "", following: true };
      return;
    }
    const key = activeSnapshot.session.id;
    if (conversationScroll.current.key !== key) conversationScroll.current = { key, following: true };
    const resume=conversationResume.current.get(key);
    if(resume){
      conversationResume.current.delete(key);
      conversationScroll.current={key,following:resume.following};
    }
    const scroll=bindConversationFollow(container,conversationScroll.current,()=>!isChatGroup&&historyVisible.current!==key);
    conversationFollower.current=scroll;
    if(resume&&!resume.following){
      const turn=resume.groupAnchor&&document.getElementById(resume.groupAnchor.id);
      if(turn&&resume.groupAnchor&&container.contains(turn)){
        container.scrollTop+=turn.getBoundingClientRect().top-container.getBoundingClientRect().top-resume.groupAnchor.offset;
      }else container.scrollTop=resume.top;
    }else scroll.follower.jump();
    let resizeFrame=0;
    const beforeSidebarResize=()=>{
      const restore=retainConversation(container);
      cancelAnimationFrame(resizeFrame);
      resizeFrame=requestAnimationFrame(restore);
    };
    window.addEventListener('lake-workbench-sidebar-will-resize',beforeSidebarResize);
    return () => {
      window.removeEventListener('lake-workbench-sidebar-will-resize',beforeSidebarResize);
      cancelAnimationFrame(resizeFrame);
      scroll.dispose();
      conversationFollower.current=null;
    };
  }, [conversationBox,activeSnapshot?.session.id,groupHistoryPending,route.resourceId,isPlansPage,isChatGroup,isSpecialistTasks,isSpecialistExecution]);

  useLayoutEffect(()=>{
    // Group history is visible as soon as its layout effect has restored scroll.
    if(isChatGroup){
      if(historyVisible.current!==null)setHistoryVisibleId(null);
      return;
    }
    if(!conversationBox||!sessionId||!historyDataReady||route.resourceId||isPlansPage||historyVisible.current===sessionId)return;
    return prepareSessionEntrance(()=>conversationFollower.current?.follower.jump(),()=>setHistoryVisibleId(sessionId));
  },[conversationBox,sessionId,historyDataReady,isChatGroup,route.resourceId,isPlansPage]);

  useLayoutEffect(()=>{
    if(!conversationBox||!sessionId||historyPending||route.resourceId||isPlansPage)return;
    if(isSpecialistExecution){
      conversationBox.scrollTop=0;
      if(taskDetailFocus.current===sessionId){
        taskDetailFocus.current=undefined;
        conversationBox.querySelector<HTMLElement>('.specialist-task-detail')?.focus({preventScroll:true});
      }
    }else if(isSpecialistTasks){
      const visit=taskListVisits.current.get(sessionId);
      if(!visit)return;
      const row=visit.taskId&&visit.sessionId?conversationBox.querySelector<HTMLButtonElement>(`[data-task-id="${CSS.escape(visit.taskId)}"][data-session-id="${CSS.escape(visit.sessionId)}"] > .specialist-task-open`):null;
      conversationBox.scrollTop=visit.scrollTop;
      row?.focus({preventScroll:true});
    }
  },[conversationBox,sessionId,historyPending,route.resourceId,isPlansPage,isSpecialistTasks,isSpecialistExecution]);

  // Completion can add final text; continue the existing smooth follow without
  // jumping or opting a reader of earlier messages back into following.
  useLayoutEffect(() => { conversationFollower.current?.follower.request(); },
    [activeSnapshot?.replyTimings?.at(-1)?.finishedAt,activeSnapshot?.ai?.turnFinishedAt,activeSnapshot?.messages.at(-1)?.id]);

  const refreshCatalog = useCallback(async (signal?: AbortSignal) => {
    const data = await api.catalog(signal);
    setCatalog(data);
    return data;
  }, []);
  useEffect(()=>{
    if(!bootstrap?.authenticated || bootstrap.backendRuntime!=="typescript")return;
    const events=new EventSource("/api/jumpserver/events",{withCredentials:true});
    const update=()=>{void refreshCatalog().catch(()=>{});};
    events.addEventListener("catalog",update);
    return ()=>events.close();
  },[bootstrap?.authenticated,bootstrap?.backendRuntime,refreshCatalog]);
  const mountedJumpProjects=Array.from(new Set(catalog?.resourceTree?.filter(n=>n.bindingId).map(n=>n.projectId))).sort().join(",");
  useEffect(()=>{
    if(!mountedJumpProjects)return;
    const sync=()=>{if(document.visibilityState==="visible") for(const id of mountedJumpProjects.split(","))void api.syncJumpServer(id).catch(()=>{});};
    sync();window.addEventListener("focus",sync);document.addEventListener("visibilitychange",sync);
    return ()=>{window.removeEventListener("focus",sync);document.removeEventListener("visibilitychange",sync);};
  },[mountedJumpProjects]);
  const pilotProjectId=sidebarProjectId??selectedProjectId??catalog?.projects[0]?.id;
  const pilotWorkspace=usePilotWorkspace(pilotProjectId,!!bootstrap?.authenticated&&!!catalog,
    bootstrap?.backendRuntime==='typescript'&&!selectedResource?sessionId??undefined:undefined);
  const specialistSources=useMemo<SpecialistTaskSources|undefined>(()=>{
    const workspace=pilotWorkspace.workspace;
    if(!workspace?.active)return;
    return {projectId:workspace.project.projectId,lakeSessionId:workspace.project.routerSessionId,
      groups:workspace.chatGroups??[],specialistSessionIds:workspace.channels?.map(channel=>channel.sessionId)??[]};
  },[pilotWorkspace.workspace]);
  const selectedChatGroup=isChatGroup?pilotWorkspace.workspace?.chatGroups?.find(group=>group.sessionId===sessionId&&group.projectId===selectedSession.projectId):undefined;
  const openChatGroup=useCallback(({projectId,sessionId}:Pick<ChatGroup,'projectId'|'sessionId'>,fresh:Catalog)=>{
    setCatalog(fresh);
    setSidebarProjectId(projectId);
    setBulkMode(false);setBulkSelected([]);
    setNavigationSearchOpen(false);
    setTerminalOpen(false);setTerminalOptionsOpen(false);setTerminalListOpen(false);
    setAgentOptionsOpen(false);setPermissionsOpen(false);setModelMenuOpen(false);
    setConversationMode('conversation');
    commitNavigation({sessionId,resourceId:null},projectId,isWorkspacePageView(routeRef.current.view));
  },[commitNavigation,setModelMenuOpen]);
  const viewingChat=conversationMode==='conversation'&&!route.resourceId&&!route.view&&!isPlansPage&&
    !terminalOpen&&!mobileMenu&&!navigationSearchOpen&&!codexConfiguration&&!modelMenuOpen&&!permissionsOpen&&!agentOptionsOpen&&
    sessionConnected&&!historyPending&&!visibleSessionError&&pilotWorkspace.workspace?.active&&!pilotWorkspace.error;
  const pilotConversation=useMemo(()=>{
    const scoped=pilotWorkspace.conversation;
    const historical=isChatGroup?activeSnapshot?.chatGroupRounds:undefined;
    return scoped&&historical?.length?{...scoped,conversations:[...(scoped.conversations??[]),...historical]}:scoped;
  },[pilotWorkspace.conversation,isChatGroup,activeSnapshot?.chatGroupRounds]);
  const selectedSuperPilot=isPilotConversation||!!(pilotWorkspace.workspace?.active&&
    pilotWorkspace.workspace.project.projectId===selectedSession?.projectId&&pilotWorkspace.workspace.project.routerSessionId===selectedSession?.id);
  const headerHasInspector = !selectedResource && !isPlansPage && !(selectedSuperPilot && conversationMode === "conversation");
  const headerPilot = headerHasInspector ? pilotIslandModel(activeSnapshot) : null;
  const headerPilotMode: 'auto'|'manual'|undefined = headerHasInspector&&activeSnapshot?.sre?.pilot?.enabled&&(!activeSnapshot.ai?.profile||activeSnapshot.ai.profile==='core')?(activeSnapshot.sre.pilot.autoAdvance?'auto':'manual'):undefined;
  const inspectorAvailable=conversationMode!=='conversation'&&!isSpecialistExecution&&(activeSnapshot?.session.workspaceRole==='role'?roleWorkers.length>0:!!(activeSnapshot?.ai??inspectedSnapshot?.ai))&&headerHasInspector;
  const reopenInspector=()=>{
    if(activeSnapshot?.session.workspaceRole==='role'){
      const worker=preferredChannelTask(roleWorkers);if(worker)openSpecialistTask(worker);
      return;
    }
    if(!inspectedSnapshot||!inspectorAvailable)return;
    const tab=inspector.lastSelection?.sessionId===inspectedSnapshot.session.id?inspector.lastSelection.tab:headerPilot?'plan':'execution';
    const latest=latestInspectorSelection(activeSnapshot??inspectedSnapshot,tab);
    if(roleInspection?.session.id===sessionId){roleInspectionRequest.current.cancel();setRoleInspection(null);}
    inspector.open(latest);
  };
  const {attachView:attachInspectorView,waitingForWindow:inspectorWaitingForWindow,nativePresence:inspectorNativePresence}=useInspectorWindow(inspectorOpen);
  const pilotTaskContinuation=selectedSuperPilot&&bootstrap?.backendRuntime==='typescript'&&canCompose;
  const pilotTaskReference=pilotTaskContinuation&&sessionId?pilotTaskReferences.get(sessionId):undefined;
  const pilotTaskMembers=useMemo(()=>selectedSession&&pilotTaskReference?
    pilotTaskParticipants(pilotConversation,selectedSession,pilotTaskReference.taskId):[],
  [selectedSession,pilotTaskReference,pilotConversation]);
  const pilotWorkspaceConnected=sessionConnected&&!pilotWorkspace.error;
  const [pilotLiveSession,setPilotLiveSession]=useState<string|null>(null);
  useEffect(()=>{
    if(!selectedSuperPilot||!sessionId){setPilotLiveSession(null);return;}
    if(pilotWorkspaceConnected){setPilotLiveSession(sessionId);return;}
    // Let the workspace's next refresh recover before changing read-only activity.
    const timer=setTimeout(()=>setPilotLiveSession(null),3000);
    return()=>clearTimeout(timer);
  },[selectedSuperPilot,sessionId,pilotWorkspaceConnected]);
  const pilotActivityConnected=pilotWorkspaceConnected||!!sessionId&&pilotLiveSession===sessionId;
  const saveTaskListVisit=(filters?:SpecialistTaskFilters,worker?:SuperWorker)=>{
    if(isSpecialistTasks&&sessionId&&filters){
      taskListVisits.current.set(sessionId,{...filters,scrollTop:conversationBox?.scrollTop??0,taskId:worker?.task.taskId,sessionId:worker?.sessionId});
    }
  };
  const openSpecialistTaskSource=(sourceSessionId:string,filters?:SpecialistTaskFilters,worker?:SuperWorker)=>{
    const origin=catalog?.sessions.find(session=>session.id===sourceSessionId&&session.projectId===activeSnapshot?.session.projectId&&
      (session.workspaceRole==='router'||session.workspaceRole==='group'));
    if(!origin){handleFailure(new Error('任务的原对话已不可用'));return;}
    saveTaskListVisit(filters,worker);
    navigate({sessionId:origin.id,resourceId:null},origin.projectId);
  };
  const openSpecialistTask=(worker:SuperWorker,filters?:SpecialistTaskFilters)=>{
    const identity=workerInspectionTarget(worker,activeSnapshot?.session.projectId??'');
    const target=catalog?.sessions.find(session=>session.id===identity?.sessionId);
    if(!identity||identity.sessionId===pilotWorkspace.workspace?.project.routerSessionId||
      target&&(target.projectId!==identity.projectId||target.workspaceRole!=='worker'&&!(target.workspaceRole==='legacy'&&worker.assignmentState==='archived'))){
      handleFailure(new Error('任务不属于当前项目或执行身份已变化'));
      return;
    }
    saveTaskListVisit(filters,worker);
    inspector.reset();
    if(sessionId===identity.sessionId)return;
    taskDetailFocus.current=identity.sessionId;
    navigate({sessionId:identity.sessionId,resourceId:null},identity.projectId);
  };
  const openSpecialistTaskList=(channel:SpecialistChannelInfo)=>{
    if(channel.projectId!==pilotWorkspace.workspace?.project.projectId)return;
    roleInspectionRequest.current.cancel();
    pendingRoleInspection.current=undefined;
    setRoleInspection(null);
    inspector.reset();
    if(sessionId!==channel.sessionId||route.resourceId||route.view)navigate({sessionId:channel.sessionId,resourceId:null},channel.projectId);
    else setMobileMenu(false);
    void pilotWorkspace.readChannel(channel);
  };
  const selectedSuperChannel=bootstrap?.backendRuntime==='typescript'?pilotWorkspace.workspace?.channels?.find(channel=>channel.sessionId===selectedSession?.id):undefined;
  const dutyProject=bootstrap?.authenticated&&bootstrap.backendRuntime==='typescript'?selectedProjectId??pilotProjectId:undefined;
  const dutyList=useLocalDuties(dutyProject,connected,notify,pilotWorkspace.workspace?.channels);
  const dutyResources=useMemo(()=>(catalog?.resources??[]).filter(resource=>resource.projectId===dutyProject),[catalog?.resources,dutyProject]);
  const localDuties:DutyWorkspace|undefined=dutyProject?{...dutyList,projectId:dutyProject,connected,resources:dutyResources,
    channels:(pilotWorkspace.workspace?.channels??[]).filter(channel=>channel.projectId===dutyProject),
    groups:(pilotWorkspace.workspace?.chatGroups??[]).filter(group=>group.projectId===dutyProject),
    openGroup:(groupSessionId,task)=>{
      saveTaskListVisit({duty:true,source:'all',query:''});
      void openProjectPilot(dutyProject,task,groupSessionId);
    },
    openResource:resourceId=>navigate({sessionId,resourceId},dutyProject)}:undefined;
  const dutyRail=useDutyRail(localDuties,pilotWorkspace.workspace,activeSnapshot,sessionId);
  const {setTarget}=dutyRail;
  const openNotificationGroup=useCallback(({projectId,sessionId,noticeId}:NotificationGroup,fresh:Catalog)=>{
    openChatGroup({projectId,sessionId},fresh);
    setTarget(noticeId?{projectId,sessionId,noticeId}:undefined);
  },[openChatGroup,setTarget]);
  useGroupNotifications(typescriptBackend&&!!bootstrap?.authenticated&&!authRequired&&!booting&&!!catalog&&!catalogError,
    viewingChat?selectedChatGroup:undefined,{open:openNotificationGroup,confirmLeave:confirmSettingsNavigation,failed:handleFailure});
  const dutyWorkspace:DutyWorkspace|undefined=localDuties&&{...localDuties,railTarget:dutyRail.railTarget,
    onRailTargetHandled:dutyRail.onRailTargetHandled,onReportSeen:dutyRail.onReportSeen,unreadReports:dutyRail.unread,
    onRailTargetMissing:target=>{
      dutyRail.onRailTargetHandled(target);
      if('noticeId' in target)return;
      const row=dutyRail.entries.get(target.roleId)?.find(entry=>entry.duty.id===target.dutyId&&
        entry.item.id===target.caseId&&entry.group?.sessionId===target.sessionId&&entry.reportId===target.reportId);
      if(row&&routeRef.current.sessionId===target.sessionId)openSpecialistTask(row.worker,{duty:true,source:'all',query:''});
    }};
  const openDutyEntry=({worker,duty,item,group,reportId}:DutyRailEntry)=>afterSettings(()=>{
    if(!dutyWorkspace||dutyProject!==pilotWorkspace.workspace?.project.projectId)return;
    // A group reminder can arrive later than the investigation. Never open an
    // unrelated group or prime the follow-up composer when just reading a report.
    if(group&&item.notifiedAt&&catalog?.sessions.some(s=>s.id===group.sessionId&&s.projectId===dutyProject&&s.workspaceRole==='group')){
      dutyRail.setTarget({sessionId:group.sessionId,roleId:duty.roleId,dutyId:duty.id,caseId:item.id,reportId});
      openChatGroup(group,catalog);
    }else{
      openSpecialistTask(worker,{duty:true,source:'all',query:''});
    }
  });
  const dutyTitle=pilotTaskReference && pilotConversation?.workers.find(worker=>worker.localDuty&&
    worker.pilotSessionId===sessionId && worker.task.taskId===pilotTaskReference.taskId)?.roleName;
  const dutyChannel=roleTasks?.sessionId===sessionId?roleTasks.page.channel:selectedSuperChannel;
  const specialistDuty=dutyWorkspace&&dutyChannel&&dutyChannel.projectId===dutyProject?{
    pending:dutyList.duties.reduce((count,d)=>count+(d.enabled&&d.roleId===dutyChannel.roleId?d.cases.filter(dutyPending).length:0),0),
    view:<SpecialistDuty workspace={dutyWorkspace} channel={dutyChannel} workers={roleWorkers}
      onTask={worker=>openSpecialistTask(worker,{duty:true,source:'all',query:''})}/>
  }:undefined;
  const specialistComposer=bootstrap?.backendRuntime==='typescript'&&(!!selectedSuperChannel||selectedSession?.workspaceRole==='role');
  const codexSettingsProject=bootstrap?.backendRuntime==='typescript'&&(specialistComposer||isPilotConversation)?selectedSession?.projectId:undefined;
  const specialistModel=useSpecialistModel(selectedSuperChannel,!!codexConfiguration,modelMenuOpen,codexSettingsProject);
  useEffect(()=>{
    const selected=inspector.selection;if(!selected||selected.sessionId!==sessionId)return;
    if(!selected.canonicalGoalId||selected.followLatest){if(roleInspection?.session.id===sessionId){roleInspectionRequest.current.cancel();setRoleInspection(null);}return;}
    if(selected.canonicalGoalId===roleInspection?.superagent?.task.taskId)return;
    if(selected.canonicalGoalId===activeSnapshot?.superagent?.task.taskId){if(roleInspection){roleInspectionRequest.current.cancel();setRoleInspection(null);}return;}
    const target=selectedRoleInspection(selected,pilotWorkspace.workspace?.workers??[]);
    if(target)void inspectRoleTask(sessionId,target.worker,target.tab);
  },[sessionId,inspector.selection,pilotWorkspace.workspace?.workers,activeSnapshot?.superagent?.task.taskId]);
  const pilotWorkActive=bootstrap?.backendRuntime==='typescript'&&!!superPilotActivity(pilotConversation,selectedSession,sessionConnected);
  const codexAssignment=specialistModel.assignment();
  const currentAssignment=specialistComposer?{assignment:codexAssignment,checking:specialistModel.loading||!selectedSuperChannel?.roleRevision,
    blockedReason:codexAssignment?undefined:specialistModel.message??"正在读取专员配置"}:undefined;
  const composerModel = activeSnapshot?.model ?? bootstrap;
  const composerModelConfigured = composerModel?.modelConfigured === true;
  const savingModelHere = !!sessionId && modelSaving.has(sessionId);
  const composerNeedsModel=!composerModelConfigured && !currentAssignment;
  const hasModelChoices=hasComposerModelChoices(modelMenu);
  const modelActionLabel=hasModelChoices?"选择模型":"连接模型";
  const executionStoppable=turnActive||pilotWorkActive;
  const composerModelName=composerModel?.modelName??null;
  const composerModelSelection=composerModel?.modelSelection??undefined;
  const composerModelEntry=composerModelConfigured&&!specialistComposer
    ? currentComposerModel(modelMenu,composerModelName,composerModelSelection) : undefined;
  const composerPreviewBrand=specialistComposer ? executionAgentBrands[specialistModel.agentId]
    : composerModelConfigured&&composerModelName ? modelBrand(composerModelName,composerModelEntry?.displayName,composerModelEntry?.providerName) : undefined;
  const attachmentUploads=sessionId?attachmentBatches.get(sessionId):undefined;
  const canAttach=canCompose&&sessionConnected&&!selectedResource&&!isPlansPage&&!isWorkspacePage&&!isSpecialistTasks&&!pendingOperation&&!attachmentUploads;
  const {dragging:attachmentDragOver,dropEvents:attachmentDropEvents}=useComposerFileDrop(isWorkspacePage?null:sessionId,canAttach,files=>void attachFiles(files));
  const acceptsInlineImages=bootstrap?.backendRuntime!=='typescript'&&composerModel?.supportsImageInput===true;
  const composerPinnedOpen=!!(messageDraft||hasMessageDraft||attachmentUploads||pilotTaskReference||mention||executionStoppable||sendFeedback);
  const composerShowsSend=!executionStoppable||hasMessageDraft||!!sendFeedback;
  const composerSendGlyph=sendFeedback?"loader":composerNeedsModel&&!hasModelChoices?"plug":"up";
  const composerSendReady=!composerNeedsModel&&composerSendGlyph==="up"&&hasMessageDraft&&!attachmentUploads&&!currentAssignment?.blockedReason;
  const composerCompletion=sessionId&&completionEnabled&&!mention&&!queueMode&&!pendingApproval&&!attachmentUploads&&!imageDraft.length&&!fileDraft.length?{
    sessionId,
    modelId:composerModelConfigured&&!currentAssignment?(composerModel?.modelId??undefined):undefined,
    hasPreviousReply:!!activeSnapshot?.messages.some(message=>message.role==='assistant'&&message.text.trim()),
  }:undefined;
  const stopPresentation=stopControlPresentation(activeSnapshot?.session.workspaceRole,bootstrap?.backendRuntime==='typescript',!!activeSnapshot?.superagent?.task.collaboration);
  const openedPilotProjects=useRef(new Set<string>());
  useEffect(()=>{
    const domain=pilotWorkspace.workspace?.active?pilotWorkspace.workspace.project:null;
    const firstGroupId=bootstrap?.backendRuntime==='typescript'?pilotWorkspace.workspace?.chatGroups?.[0]?.sessionId:undefined;
    if(isWorkspacePage||!domain||openedPilotProjects.current.has(domain.projectId))return;
    openedPilotProjects.current.add(domain.projectId);
    const openingRoute=routeRef.current;
    void refreshCatalog().then(data=>{
      // A notification can switch projects while the startup selection is loading.
      if(routeRef.current!==openingRoute){openedPilotProjects.current.delete(domain.projectId);return;}
      const current=data.sessions.find(session=>session.id===openingRoute.sessionId);
      const continuous=current?.projectId===domain.projectId&&(['role','worker','group'].includes(current.workspaceRole??'')||
        (current.workspaceRole==='router'&&!firstGroupId)||
        current.workspaceRole==='legacy'&&pilotWorkspace.workspace?.workers.some(worker=>worker.sessionId===current.id));
      if(isWorkspacePageView(routeRef.current.view)){openedPilotProjects.current.delete(domain.projectId);return;}
      if(!routeRef.current.resourceId&&!continuous)navigate({sessionId:firstGroupId??domain.routerSessionId,resourceId:null});
    }).catch(handleFailure);
  },[pilotWorkspace.workspace?.project.routerSessionId,pilotWorkspace.workspace?.active,pilotWorkspace.workspace?.chatGroups?.[0]?.sessionId,bootstrap?.backendRuntime,isWorkspacePage,refreshCatalog,navigate]);
  async function moveSessionNavigation(session:WorkSession,pinned:boolean,beforeId:string|null) {
    if(sessionNavigationSaving.current) throw new Error("正在保存会话顺序，请稍后重试");
    sessionNavigationSaving.current=true;setSessionNavigationBusy(true);
    try {
      await api.moveSessionNavigation(session.projectId,{sessionId:session.id,pinned,beforeId,revision:session.navigationRevision??0});
      await refreshCatalog();
      requestAnimationFrame(()=>{
        const row=[...document.querySelectorAll<HTMLElement>('[data-session-nav-id]')].find(row=>row.dataset.sessionNavId===session.id);
        row?.querySelector<HTMLButtonElement>('.session-drag-handle')?.focus({preventScroll:true});
      });
    } catch(error) { await refreshCatalog().catch(()=>{}); throw error; }
    finally {sessionNavigationSaving.current=false;setSessionNavigationBusy(false);}
  }
  useEffect(() => {
    if (!bootstrap?.authenticated) return;
    let disposed=false, syncing=false;
    const sync = async () => {
      if(disposed || syncing || document.hidden)return;
      syncing=true;
      try { const data=await api.catalog();if(!disposed)setCatalog(current=>reuseUnchanged(current,data)); }
      catch {} finally {syncing=false;}
    };
    const timer=setInterval(() => void sync(),2000);
    window.addEventListener("focus",sync);
    return () => {disposed=true;clearInterval(timer);window.removeEventListener("focus",sync);};
  }, [bootstrap?.authenticated]);
  // Deliberately ignores arguments: it is used directly as a promise callback
  // (e.g. `.then(refresh)`), where the resolved value must not be mistaken for
  // an AbortSignal.
  const refreshCurrent = useCallback(async () => {
    if (!activeSession.current) return;
    const fresh = await api.snapshot(activeSession.current);
    if (activeSession.current !== fresh.session.id) return;
    setSnapshot(current=>hydrateConversation(current,fresh));
    streamCursor.current = Math.max(streamCursor.current, fresh.cursor);
    setCatalog(current => current ? { ...current, sessions: current.sessions.some(session => session.id === fresh.session.id)
      ? current.sessions.map(session => session.id === fresh.session.id ? fresh.session : session)
      : [...current.sessions, fresh.session] } : current);
    setTerminalRevision(value => value + 1);
  }, []);


  function toggleBulkTarget(target: BulkTarget) {
    if (target.kind === "resource" && catalog?.resources.some(resource => resource.id === target.id && resource.kind === "local")) return;
    setBulkSelected(current => current.some(item => bulkKey(item) === bulkKey(target)) ? current.filter(item => bulkKey(item) !== bulkKey(target)) : addBulkTargets(current, [target]));
  }
  function toggleBulkGroup(targets: BulkTarget[]) {
    const keys = new Set(targets.map(bulkKey));
    setBulkSelected(current => targets.every(target => current.some(item => bulkKey(item) === bulkKey(target))) ? current.filter(item => !keys.has(bulkKey(item))) : addBulkTargets(current, targets));
  }
  const bulkSelection: BulkSelection | undefined = bulkMode ? {has: target => bulkSelected.some(item => bulkKey(item) === bulkKey(target)), toggle: toggleBulkTarget, disabled: !connected || !!pendingOperation} : undefined;
  async function bulkProcessed(result: BulkDeleteResult) {
    snapshotCache.current.clear();
    setBulkSelected(result.failed.map(item => item.target));
    if (!result.failed.length) setBulkMode(false);
    const fresh = await refreshCatalog();
    setResourceTerminalMenu(null);
    const current = routeRef.current;
    if (current.view === 'workspace') {
      const projectRemoved = sidebarProjectId && !fresh.projects.some(project => project.id === sidebarProjectId);
      const sessionRemoved = current.sessionId && !fresh.sessions.some(session => session.id === current.sessionId);
      const resourceRemoved = current.resourceId && !fresh.resources.some(resource => resource.id === current.resourceId);
      if (projectRemoved || sessionRemoved || resourceRemoved) {
        const selection = initialWorkspaceSelection(fresh, current, sidebarProjectId);
        setSidebarProjectId(selection.projectId);
        commitNavigation(selection.route, selection.projectId, true);
      }
      return;
    }
    if (route.sessionId && !fresh.sessions.some(item => item.id === route.sessionId)) {
      const next = fresh.sessions.filter(item => item.projectId === selectedProjectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      navigate({sessionId: next?.id ?? null, resourceId: null});
    } else if (route.resourceId && !fresh.resources.some(item => item.id === route.resourceId)) navigate({sessionId: route.sessionId, resourceId: null});
    else await refreshCurrent();
  }

  async function openModelMenu() {
    if (modelMenuOpen) return;
    setModelMenuOpen(true);
    if (specialistComposer) return;
    setModelMenu(current=>({...current,loading:true,message:""}));
    try {
      const [available,current] = await Promise.all([api.availableModels(),api.bootstrap()]);
      setBootstrap(current);
      setModelMenu({ ...available, loading: false });
    } catch (error) {const message=readableError(error);setModelMenu(current=>({...current,loading:false,message}));notify(message);}
  }
  async function switchModel(model: string | AvailableModelEntry) {
    const targetSession = sessionId;
    const saving = modelSaveSessions.current;
    if (!targetSession || routeRef.current.sessionId !== targetSession || !sessionConnected || pendingOperation || reasoningSaving.has(targetSession) || saving.has(targetSession)) return;
    saving.add(targetSession);
    setModelSaving(new Set(saving));
    try {
      const saved = await api.selectSessionModel(targetSession, typeof model === 'string' ? {name: model} : {providerId: model.providerId, modelId: model.modelId});
      setSnapshot(current => applySessionModel(current, targetSession, saved));
      const cached = snapshotCache.current.get(targetSession);
      if (cached) snapshotCache.current.set(targetSession, applySessionModel(cached, targetSession, saved)!);
      if (routeRef.current.sessionId === targetSession) setModelMenuOpen(false);
    } catch (error) {
      if (routeRef.current.sessionId === targetSession) handleFailure(error);
    } finally {
      saving.delete(targetSession);
      setModelSaving(new Set(saving));
    }
  }
  async function refreshBootstrap() {
    try {
      setBootstrap(await api.bootstrap());
      await syncModels();
    } catch { /* Keep the last known model state during a temporary failure. */ }
  }
  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    if (!authInput.trim() || authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    try {
      if (authMode === "password") {
        await api.login(authInput);
        await loadApp();
      } else {
        await loadApp(authInput);
      }
    } catch (error) {
      setAuthError(error instanceof ApiRequestError && error.message ? error.message : readableError(error));
    } finally {
      setAuthBusy(false);
    }
  }
  async function logout() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      await api.logout();
      await presentAuth();
    } catch (error) {
      notify(readableError(error));
    } finally {
      setLogoutBusy(false);
    }
  }
  function openProjectDialog() {
    if (firstRun) {
      setFirstRunEditing(true);
      if (isWorkspacePage) navigate({sessionId:null, resourceId:null});
      return;
    }
    setDraftProject(""); setDialogError(""); setDialog({ kind: "project" });
  }
  async function submitFirstProject(input: FirstProjectInput) {
    setFirstRunSaving(true);
    try {
      const setup = await api.createFirstProject(input);
      await refreshCatalog();
      setFirstRunEditing(false);
      setFirstRunStarter({sessionId:setup.routerSessionId, roleId:setup.specialist?.roleId});
      setSidebarProjectId(setup.project.id);
      navigate({sessionId:setup.routerSessionId, resourceId:null}, setup.project.id);
    } finally {
      setFirstRunSaving(false);
    }
  }
  function updatePilotTaskReference(targetSession:string,task?:PilotTaskReference) {
    setPilotTaskReferences(current=>{
      const next=new Map(current);
      if(task)next.set(targetSession,{...task,sent:false});
      else next.delete(targetSession);
      return next;
    });
  }
  function selectPilotTask(task?:PilotTaskReference) {
    if(!pilotTaskContinuation||!sessionId)return;
    const input=messageInputRef.current;
    const start=input?.selectionStart,end=input?.selectionEnd;
    updatePilotTaskReference(sessionId,task);
    requestAnimationFrame(()=>{
      if(activeSession.current!==sessionId)return;
      const editor=messageInputRef.current;
      editor?.focus({preventScroll:true});
      if(start!==undefined&&end!==undefined)editor?.setSelectionRange(start,end);
    });
  }
  async function openProjectPilot(projectId:string, task?:PilotTaskReference, originSessionId?:string){
    try {
      const domain=await api.ensureSuperWorkspace(projectId);
      const fresh=await refreshCatalog();
      const group=fresh.sessions.find(session=>session.id===originSessionId&&session.projectId===projectId&&session.workspaceRole==='group');
      if(originSessionId&&!group)throw new Error('任务所属的群组已不可用');
      const destination=group?.id??domain.routerSessionId;
      if(task&&bootstrap?.backendRuntime==='typescript')updatePilotTaskReference(destination,{taskId:task.taskId,title:task.title});
      else if(task){
        const reference=`${task.title} (${task.taskId})`;
        setMessageDraftFor(destination,draft=>draft.includes(reference)?draft:draft?`${draft}\n\n${reference}`:`${reference}\n`);
      }
      navigate({sessionId:destination,resourceId:null},projectId);
    } catch(error){handleFailure(error);}
  }
  function openSessionDialog(projectId: string) {
    if(pilotWorkspace.workspace?.active&&pilotWorkspace.workspace.project.projectId===projectId){navigate({sessionId:pilotWorkspace.workspace.project.routerSessionId,resourceId:null});return;}
    setDialogError(""); setDialog({ kind: "session", projectId });
  }
  async function openCreatedChatGroup(group:ChatGroup) {
    const updated=await refreshCatalog();
    if(!updated.sessions.some(session=>session.id===group.sessionId&&session.projectId===group.projectId))
      throw new Error('群组已创建，列表暂未同步。请重试。');
    void pilotWorkspace.refresh();
    commitNavigation({sessionId:group.sessionId,resourceId:null},group.projectId);
  }

  async function submitDialog(event: FormEvent) {
    event.preventDefault();
    if (!dialog || dialogBusy || !connected) return;
    setDialogBusy(true); setDialogError("");
    try {
      if (dialog.kind === "project") {
        const name = draftProject.trim();
        if (!name) return;
        const project = await api.createProject(name);
        await refreshCatalog();
        if(routeRef.current.view==='workspace'){setBulkMode(false);setBulkSelected([]);}
        else setSidebarProjectId(project.id);
        notify(`已创建项目「${project.name}」`);
      } else {
        const session = await api.createSession(dialog.projectId);
        await refreshCatalog();
        setSidebarProjectId(dialog.projectId);
        navigate({ sessionId: session.id, resourceId: null });
        notify(`已创建会话「${session.title}」`);
      }
      setDialog(null);
    } catch (error) {
      setDialogError(readableError(error));
      if (error instanceof ApiRequestError && error.status === 401) handleFailure(error);
    } finally { setDialogBusy(false); }
  }
  async function confirmDeleteSession() {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true); setDeleteError("");
    const removed = deleteTarget;
    try {
      await api.deleteSession(removed.id);
      snapshotCache.current.delete(removed.id);
      const data = await refreshCatalog();
      // Leave no dead route behind: pick the next newest session of the same project.
      if (route.sessionId === removed.id) {
        const next = data.sessions.filter(session => session.projectId === removed.projectId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        navigate({ sessionId: next?.id ?? null, resourceId: null });
      }
      setDeleteTarget(null);
      notify(`已删除会话「${removed.title}」`);
    } catch (error) {
      setDeleteError(readableError(error));
      if (error instanceof ApiRequestError && error.status === 401) { setDeleteTarget(null); handleFailure(error); }
    } finally { setDeleteBusy(false); }
  }
  function terminalResourceSaved(saved: Resource) {
    setCatalog(current => current ? {...current, resources: current.resources.map(resource => resource.id === saved.id ? saved : resource)} : current);
    for (const [id, cached] of snapshotCache.current) snapshotCache.current.set(id, {...cached, resources: cached.resources.map(resource => resource.id === saved.id ? saved : resource)});
    setSnapshot(current => current ? {...current, resources: current.resources.map(resource => resource.id === saved.id ? saved : resource)} : current);
    notify(serviceResourceType(saved)?"资源配置已保存":"终端配置已保存");
    void refreshCatalog().catch(handleFailure);
  }
  function sessionRenamed(saved: WorkSession) {
    setCatalog(current => current ? {...current, sessions: current.sessions.map(session => session.id === saved.id ? {...session, title: saved.title, updatedAt: saved.updatedAt} : session), terminals: current.terminals?.map(terminal => terminal.sessionId === saved.id ? {...terminal, sessionTitle: saved.title} : terminal)} : current);
    const cached = snapshotCache.current.get(saved.id);
    if (cached) snapshotCache.current.set(saved.id, {...cached, session: {...cached.session, title: saved.title, updatedAt: saved.updatedAt}});
    setSnapshot(current => current?.session.id === saved.id ? {...current, session: {...current.session, title: saved.title, updatedAt: saved.updatedAt}} : current);
    notify("会话名称已更新");
  }
  const mentionProjectId = sessionId ? selectedSession?.projectId : undefined;
  const catalogResources = catalog?.resources;
  const catalogResourceTree = catalog?.resourceTree;
  const mentionable = useMemo(() => mentionProjectId
    ? catalogResources?.filter(resource => resource.projectId === mentionProjectId) ?? []
    : [], [catalogResources, mentionProjectId]);
  const mentionOpen = !!mention;
  const mentionTree = useMemo(() => mentionOpen && mentionProjectId
    ? projectResourceTree(mentionProjectId, catalogResourceTree ?? [], mentionable)
    : [], [mentionOpen, mentionProjectId, catalogResourceTree, mentionable]);
  const mentionExtensions=useMentionExtensions(mentionOpen,sessionId);
  const mentionWorkspace=isChatGroup?pilotConversation:pilotWorkspace.workspace;
  const mentionSpecialists=mentionWorkspace?.project.projectId===selectedSession?.projectId?mentionWorkspace?.channels:undefined;
  const {skills: mentionSkills, servers: mentionServers} = mentionExtensions;
  const mentionSre = !isChatGroup && !!activeSnapshot?.sre?.enabled;
  const allMentionOptions = useMemo(() => mentionOptions(mentionable, mentionSkills, mentionServers, mentionSre, mentionSpecialists),
    [mentionable, mentionSkills, mentionServers, mentionSre, mentionSpecialists]);
  const canMentionFromGroupStart=canCompose&&sessionConnected&&!historyPending&&!pendingOperation;
  const mentionQuery = mention?.query;
  const mentionRows = useMemo(() => mentionQuery === undefined ? [] : composerMentionRows(allMentionOptions, mentionTree, expandedMentionFolders, mentionQuery, mentionCategory),
    [allMentionOptions, mentionTree, expandedMentionFolders, mentionQuery, mentionCategory]);
  const mentionTreeView = mentionQuery === "" && (mentionCategory === "all" || mentionCategory === "resource" || mentionCategory === "jumpserver");
  const mentionIndex = Math.max(0, mentionRows.findIndex(row => row.key === mention?.activeKey));
  const activeMentionRow = mentionRows[mentionIndex];
  const activeMentionKey = activeMentionRow?.key;
  const setActiveMention = useCallback((key: string) => {
    setMention(current => current && current.activeKey !== key ? {...current, activeKey: key} : current);
  }, []);
  useLayoutEffect(() => {
    if (activeMentionKey && mention?.activeKey !== activeMentionKey) setActiveMention(activeMentionKey);
  }, [activeMentionKey, mention?.activeKey, setActiveMention]);
  const closeComposerMention=useCallback(()=>setMention(null),[]);
  const focusMessageInput=useCallback(()=>messageInputRef.current?.focus({preventScroll:true}),[]);
  function changeMentionCategory(category: MentionCategory) {
    setMentionCategory(category);
    setMention(current => current && {...current, activeKey: undefined});
  }
  function syncMention(value: string, caret: number) {
    const query=composerMentionQuery(value,caret);
    if (query && query.start !== mention?.start) {
      setMentionCategory("all");
      setExpandedMentionFolders(mentionProjectId ? readExpandedResourceFolders(mentionProjectId) : []);
    }
    setMention(query);
  }
  function moveMentionCaret(start:number,end:number) {
    if(!mention)return;
    const query=composerMentionQuery(messageDraft,start,end);
    if(!query||query.start!==mention.start)setMention(null);
    else if(query.query!==mention.query)setMention(query);
  }
  function insertMention(option: MentionOption) {
    const input=messageInputRef.current;
    setMention(null);
    if(!input||!mention||input.selectionStart!==input.selectionEnd)return;
    const {next,position,references}=selectComposerMention(messageDraft,input.selectionStart,mentionRefs,option,mention);
    setMentionRefs(references);
    setMessageDraft(next);
    requestAnimationFrame(()=>{input.focus({preventScroll:true});input.setSelectionRange(position,position);});
  }
  function selectMentionRow(row: MentionRow) {
    if (row.kind === "option") {
      insertMention(row.option);
      return;
    }
    setActiveMention(row.key);
    setExpandedMentionFolders(current => current.includes(row.folderId)
      ? current.filter(id => id !== row.folderId)
      : [...current, row.folderId]);
    focusMessageInput();
  }
  function mentionGroupMember(roleId:string,origin:DOMRectReadOnly) {
    if(!canMentionFromGroupStart||!selectedChatGroup?.members.some(member=>member.roleId===roleId&&!member.unavailable))return;
    const input=messageInputRef.current;
    const option=allMentionOptions.find(item=>item.kind==='role'&&item.id===roleId);
    if(!input||!option)return;
    const caret=input.selectionEnd;
    const query=mention&&composerMentionQuery(messageDraft,input.selectionStart,caret);
    const {next,references,position}=query
      ?selectComposerMention(messageDraft,caret,mentionRefs,option,query)
      :appendComposerMention(messageDraft,mentionRefs,option,caret);
    const added=references.length>mentionRefs.length?references.find(ref=>ref.kind==='role'&&ref.resourceId===roleId):undefined;
    setMention(null);
    setMessageDraft(next);
    setMentionRefs(references);
    requestAnimationFrame(()=>{
      if(activeSession.current!==sessionId||messageInputRef.current!==input)return;
      input.focus({preventScroll:true});
      input.setSelectionRange(position,position);
      if(added)input.animateReferenceFrom(added,origin);
    });
  }
  function addResourceToConversation(resource: Resource) {
    if (isSpecialistTasks || !sessionConnected || pendingOperation || bulkMode || !sessionId || selectedSession?.projectId !== resource.projectId || !mentionable.some(item=>item.id===resource.id)) return;
    const result=appendResourceMention(messageDraft,mentionRefs,resource,messageInputRef.current?.selectionStart??messageDraft.length,messageInputRef.current?.selectionEnd??messageDraft.length);
    setMessageDraft(result.next);setMentionRefs(result.references);setMention(null);
    setResourceTerminalMenu(null);
    if (route.resourceId) navigate({sessionId,resourceId:null});
    requestAnimationFrame(()=>{const input=messageInputRef.current;input?.focus({preventScroll:true});input?.setSelectionRange(result.position,result.position);});
  }
  /** Selected reference tokens remain until explicitly removed or the message is sent. */
  function mentionedResourceIds(_text: string) {
    return composerResourceIds(mentionRefs, mentionable.map(resource => resource.id));
  }
  async function stopCurrentTurn(button?: HTMLButtonElement) {
    if (!sessionId || !executionStoppable || stoppingTurn || !sessionConnected) return;
    const targetSession=sessionId;
    setStoppingTurn(true);
    try {
      if(isPilotConversation&&selectedSession&&bootstrap?.backendRuntime==='typescript')await api.stopSuperWorkspace(selectedSession.projectId,sessionId);
      else if(activeSnapshot?.session.workspaceRole==='role')await api.stopSpecialistChannel(sessionId);
      else if(activeSnapshot?.superagent){const task=activeSnapshot.superagent.task;await api.aiOperation(sessionId,'workControl',{goalId:task.taskId,command:'cancel',revision:task.revision});}
      else await api.aiOperation(sessionId, "abort");
      await refreshCurrent();
      if(button&&activeSession.current===targetSession&&(document.activeElement===button||document.activeElement===document.body))messageInputRef.current?.focus();
    }
    catch (error) { handleFailure(error); }
    finally { setStoppingTurn(false); }
  }
  async function attachFiles(files: File[]) {
    if(!files.length||!sessionId||!canAttach||attachmentReading.current.has(sessionId))return;
    const targetSession=sessionId;
    attachmentReading.current.add(targetSession);
    const updateBatch=(pending:readonly PendingAttachment[]|null)=>setAttachmentBatches(current=>{
      const next=new Map(current);
      if(pending)next.set(targetSession,pending);else next.delete(targetSession);
      return next;
    });
    try {
      const {images:imageFiles,files:otherFiles}=partitionAttachments(files,imageDraft,acceptsInlineImages);
      if(fileDraft.length+otherFiles.length>attachmentCountLimit)throw Error(`每条消息最多附加 ${attachmentCountLimit} 个文件。`);
      let remaining=[...imageFiles,...otherFiles].map(file=>({id:crypto.randomUUID(),name:file.name||'剪贴板图片',mimeType:file.type,sizeBytes:file.size}));
      updateBatch(remaining);
      requestAnimationFrame(()=>{
        const route=routeRef.current;
        if(route.sessionId===targetSession&&!route.resourceId&&!route.view)messageInputRef.current?.focus({preventScroll:true});
      });
      const failures:string[]=[];
      if(imageFiles.length){
        try { const images=await readImageSelection(imageDraft,imageFiles);setImageDraft(current=>[...current,...images]); }
        catch (error) { failures.push(readableError(error)); }
        remaining=remaining.slice(imageFiles.length);
        updateBatch(remaining);
      }
      for(const file of otherFiles) {
        try { const uploaded=await api.uploadAttachment(targetSession,file);setFileDraft(current=>[...current,uploaded]); }
        catch(error) {
          if(error instanceof ApiRequestError&&error.status===401)throw error;
          failures.push(`${file.name} 上传失败。${readableError(error)}`);
        }
        remaining=remaining.slice(1);
        updateBatch(remaining);
      }
      if(failures.length)throw Error(failures.join('\n'));
    } catch (error) { handleFailure(error); }
    finally {
      attachmentReading.current.delete(targetSession);
      updateBatch(null);
    }
  }
  async function changeConversationMode(mode: 'default' | 'plan') {
    if(!canConfigurePlan)throw new Error('请在 Pilot 会话中切换 Plan 模式。');
    if (!sessionId || !sessionConnected || pendingOperation || reasoningSaving.has(sessionId)) return;
    const targetSession = sessionId;
    if (modeSaveSessions.current.has(targetSession)) throw new Error("正在切换模式，请稍候。");
    modeSaveSessions.current.add(targetSession);
    setModeSaving(current=>new Set([...current,targetSession]));
    try {
      const saved = await api.setConversationMode(targetSession, mode);
      setSnapshot(current=>applyConversationMode(current,targetSession,saved));
      const cached=snapshotCache.current.get(targetSession);
      if(cached) snapshotCache.current.set(targetSession,applyConversationMode(cached,targetSession,saved)!);
    } finally {
      modeSaveSessions.current.delete(targetSession);
      setModeSaving(current=>{const next=new Set(current);next.delete(targetSession);return next;});
    }
  }
  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const {command:planCommand,text:messageBody,references:messageReferences}=planComposerDraft(messageDraft,mentionRefs);
    const payload=composerMessage(messageBody.trim() ? messageBody : (fileDraft.length ? "请查看附件信息，并说明可以如何处理；执行或部署前先确认目标和需求。" : ""),messageReferences,mentionable.map(resource=>resource.id));
    const text=payload.text;
    if (!canCompose || !composerShowsSend || !sessionId || !sessionConnected || stoppingTurn || pendingOperation || attachmentReading.current.has(sessionId) || messageSending.current || reasoningSaving.has(sessionId) || modelSaveSessions.current.has(sessionId) || modeSaveSessions.current.has(sessionId)) return;
    if(planCommand){
      if(imageDraft.length||fileDraft.length){handleFailure(new Error("请先单独切换 Plan 模式，再发送附件。"));return;}
      try{await changeConversationMode(planCommand.prompt?'plan':activeSnapshot?.conversationMode==='plan'?'default':'plan');if(!planCommand.prompt){clearSubmitted(sessionId,composerDraft);setMention(null);return;}}
      catch(error){handleFailure(error);return;}
    }
    if (composerNeedsModel) {
      setMention(null);
      if (hasModelChoices) void openModelMenu();
      else openSettings();
      return;
    }
    if(currentAssignment?.checking)return;
    if(currentAssignment?.blockedReason){openCodexConfiguration(codexSettingsProject,undefined,selectedSuperChannel);return;}
    if (!text && !imageDraft.length) return;
    if (imageDraft.length && !acceptsInlineImages) { handleFailure(new Error("当前模型未启用图片输入，请切换到支持图片的模型后发送。")); return; }
    const targetSession=sessionId;
    messageSending.current=true;
    setMessageSubmission({session:targetSession,accepted:false});
    setMention(null);
    setPendingOperation("message");
    conversationScroll.current.following = true;
    conversationFollower.current?.setFollowing(true);
    try {
      const accepted=await api.sendMessage(targetSession, text, payload.resourceIds, imageDraft, payload.references, undefined, fileDraft, currentAssignment?false:queueMode, ignoreProjectMemory, payload.mentions,currentAssignment?.assignment,pilotTaskReference?.taskId);
      clearSubmitted(targetSession, composerDraft);
      if(pilotTaskReference&&!pilotTaskReference.sent){
        // A late acknowledgement applies only to the selection used to send.
        setPilotTaskReferences(current=>current.get(targetSession)===pilotTaskReference?
          new Map(current).set(targetSession,{...pilotTaskReference,sent:true}):current);
      }
      if(currentAssignment)specialistModel.accepted();
      if (activeSession.current !== targetSession) return;
      const destination = accepted.pilotSessionId;
      const receipt=accepted.messageReceipt;
      if ((!destination||destination===targetSession)&&receipt?.message.sessionId===targetSession) {
        setSnapshot(current=>applyMessageReceipt(current,receipt));
        return;
      }
      setMessageSubmission({session:targetSession,accepted:true,messageId:accepted.id});
      if (destination && destination !== targetSession) {
        await refreshCatalog();
        if (activeSession.current === targetSession&&!isWorkspacePageView(routeRef.current.view)) navigate({sessionId:destination,resourceId:null});
      } else {
        await refreshCurrent();
      }
    } catch (error) { handleFailure(error); }
    finally { messageSending.current=false;setMessageSubmission(null);setPendingOperation(""); }
  }
  async function decide(actionId: string, decision: "approve" | "reject", confirmation?: string) {
    if (!sessionConnected || pendingOperation || !activeSnapshot?.actions.some(action => action.id === actionId && action.status === "pending")) return;
    const action = activeSnapshot.actions.find(action => action.id === actionId)!;
    if (decision === "approve" && action.risk === "dangerous" && confirmation === undefined) {
      setDangerText(""); setDangerousAction(action); return;
    }
    setPendingOperation(actionId);
    try {
      await api.decide(actionId, decision, confirmation);
      setDangerousAction(null);
      await refreshCurrent();
      notify(decision === "approve" ? "已确认本次操作" : "已拒绝本次操作");
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function handoffAction(action: Action) {
    if (!sessionId || !sessionConnected || pendingOperation || !persistentMode || action.sessionId !== sessionId) return;
    setPendingOperation(`handoff:${action.id}`);
    try {
      const existing = action.terminalId ? conversationTerminals.find(item => item.id === action.terminalId && item.status === "ready") : latestReadyTerminal(action.resourceId);
      if (action.terminalId && !existing) throw new Error("审批绑定的终端已断开或正在使用，请拒绝此操作后重新调查。");
      const terminal = existing ?? await api.createTerminal(sessionId, action.resourceId);
      if (terminal.holder !== "agent") await api.terminalControl(sessionId, terminal.id, "agent");
      await refreshCurrent();
      notify(action.risk === "readonly" ? "终端已交接，只读检查自动执行。" : "终端已交接，请核对变更影响后确认本次操作。");
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function openTerminalFromSidebar(resourceId: string) {
    await openTerminalFor(resourceId);
  }
  function closeTerminalPanel() {
    setTerminalOpen(false);
    setTerminalOptionsOpen(false); setTerminalListOpen(false); setCommandEditorOpen(false);
    const trigger = terminalResource && document.querySelector<HTMLElement>(`[data-terminal-trigger="${CSS.escape(terminalResource.id)}"]`);
    if (trigger) trigger.focus({preventScroll: true}); else messageInputRef.current?.focus({preventScroll: true});
  }
  async function openTerminalFor(resourceId: string, forceNew = false) {
    const resource = resourceMap.get(resourceId);
    if (!resource || !bootstrap || !catalog || pendingOperation || !persistentMode) return;
    setResourceTerminalMenu(null);
    setTerminalOpeningResource(resourceId);
    setTerminalError(""); setCommandDraft(""); setCommandError(""); setConfirmedCommand(null);
    setTerminalId(null); setTerminalHistory(null);
    setTerminalOpen(true);
    const connections = terminalConnections.current;
    const { attempt, started } = connections.begin(resourceId);
    setConnectingResources(connections.resourceIds());
    activeTerminalContext.current = attempt.context ?? null;
    setTerminalContext(attempt.context ?? null);
    setResourceTerminalSnapshot(null); setResourceLiveTerminals([]); setResourceTerminalConnected(false);
    // Revisit a pending host without issuing a second connection request.
    if (!started) return;
    try {
      const scope = await api.resourceTerminalContext(resourceId);
      const context = {...scope, resourceId};
      attempt.context = context;
      if (connections.isSelected(attempt)) { activeTerminalContext.current = context; setTerminalContext(context); }
      const [fresh, live] = await Promise.all([api.snapshot(context.sessionId), api.resourceTerminals(resourceId)]);
      if (connections.isSelected(attempt)) {
        setResourceTerminalSnapshot(fresh); setResourceLiveTerminals(live.terminals); setResourceTerminalConnected(true);
      }
      const existing = forceNew ? undefined : reusableResourceTerminal(fresh.terminals, resourceId, true);
      const terminal = existing ?? await api.createTerminal(context.sessionId, resourceId, resource.kind === "local" ? localShell : undefined, true);
      if (existing?.status === "ready" && existing.holder !== "user" && existing.holder !== "agent") await api.terminalControl(context.sessionId, existing.id, "user");
      if (connections.isSelected(attempt)) {
        activeTerminalContext.current = context; setTerminalContext(context);
        setTerminalId(terminal.id);
        await refreshResourceTerminal();
      }
    } catch (error) {
      if (connections.isSelected(attempt)) setTerminalError(readableError(error));
      handleFailure(error);
    } finally {
      connections.finish(attempt);
      setConnectingResources(connections.resourceIds());
      void refreshCatalog().catch(handleFailure);
    }
  }
  function selectTerminalTab(item: TerminalSession) {
    terminalConnections.current.selectTerminal();
    if (item.id === terminalId) { setTerminalListOpen(false); terminalControlRef.current?.focus(); return; }
    if (terminalContext || item.sessionId !== terminalSessionId) {
      const context = {sessionId: item.sessionId, resourceId: item.resourceId};
      activeTerminalContext.current = context; setTerminalContext(context);
      setResourceTerminalSnapshot(null); setResourceTerminalConnected(false);
      setResourceLiveTerminals(terminalList.filter(terminal => terminal.resourceId === item.resourceId));
    }
    setTerminalId(item.id); setTerminalHistory(terminalHistories[item.id] ?? null); setTerminalError("");
    setTerminalListOpen(false); setCommandDraft(""); setCommandError(""); setCommandEditorOpen(false); setConfirmedCommand(null);
  }
  async function refreshTerminal() {
    if (activeTerminalContext.current) await refreshResourceTerminal();
    else await refreshCurrent();
  }
  async function changeHolder(holder: "user" | "agent" | null) {
    if (!terminalSessionId || !terminalId || !terminalConnected || pendingOperation || !persistentMode) return;
    setPendingOperation(`terminal:${terminalId}`);
    try {
      await api.terminalControl(terminalSessionId, terminalId, holder);
      await refreshTerminal();
      notify(holder === "user" ? "已接管终端，专员停止后续输入" : holder === "agent" ? "已交给终端专员；只读自动执行，变更先确认，危险操作再次确认目标" : "已释放终端输入");
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function createSsh(event: FormEvent) {
    event.preventDefault();
    if (!sshProject || sshBusy) return;
    if (resourceKind === "ssh" && sshDraft.authMethod !== "password" && !sshDraft.privateKey) { setSshError("请选择本地私钥文件"); return; }
    setSshBusy(true); setSshError("");
    try {
      const input = resourceKind === "ssh" ? null : serviceResourceInput(resourceKind, serviceSettings, bootstrap?.backendRuntime==='typescript');
      const resource = input
        ? await api.createServiceResource(sshProject, sshName.trim(), input.kind, input.settings, sshParent)
        : await api.createSshResource(sshProject, sshName.trim(), sshDraft, sshParent);
      await refreshCatalog();
      setSshProject(null); setSshParent(null); setSshDraft(emptySSH()); setServiceSettings(emptyServiceDraft());
      navigate({ sessionId, resourceId: resource.id });
      notify(resource.kind === "grafana" ? "Grafana 资源已添加" : "资源已添加，可在项目会话中引用");
    } catch (error) { setSshError(readableError(error)); }
    finally { setSshBusy(false); }
  }
  function terminalInput(data: string) {
    if (!terminalSessionId || !terminalId || !terminalConnected || currentTerminal?.holder !== "user" || !["ready", "busy"].includes(currentTerminal.status) || !currentTerminal.interactive && currentTerminal.status !== "busy") return;
    const session = terminalSessionId; const terminal = terminalId;
    inputQueue.current?.enqueue(session, terminal, data);
  }
  function terminalResize(cols: number, rows: number) {
    if (!terminalSessionId || !terminalId || !terminalConnected || currentTerminal?.status === "disconnected") return;
    void api.terminalResize(terminalSessionId, terminalId, cols, rows).catch(() => {});
  }
  async function disconnectTerminal() {
    if (!terminalSessionId || !terminalId || !terminalConnected || pendingOperation) return;
    setPendingOperation(`terminal:${terminalId}`);
    try { await api.terminalDisconnect(terminalSessionId, terminalId); await refreshTerminal(); }
    catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function closeTerminalTab(item: TerminalSession) {
    if (!connected || pendingOperation) return;
    setPendingOperation(`terminal:${item.id}`);
    try {
      await api.closeResourceTerminal(item.resourceId, item.id);
      setTerminalHistories(current => { const next = {...current}; delete next[item.id]; return next; });
      await refreshTerminal(); await refreshCatalog();
      if (terminalId === item.id) {
        const next = terminalOptions.find(option => option.terminal.id !== item.id)?.terminal;
        if (next) selectTerminalTab(next);
        else { setTerminalId(null); closeTerminalPanel(); }
      }
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }

  async function closeResourceTerminal(resourceId: string, terminalId?: string) {
    if (!connected || pendingOperation) return;
    setPendingOperation(`resource-terminal:${resourceId}`);
    try {
      await api.closeResourceTerminal(resourceId, terminalId);
      await refreshCatalog();
      await refreshTerminal();
      notify(terminalId ? "终端已关闭，会话记录仍保留" : "该资源的终端已关闭，会话记录仍保留");
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function interruptTerminal() {
    if (!terminalSessionId || !terminalId || !terminalConnected || !persistentMode || currentTerminal?.status !== "busy" || pendingOperation) return;
    setPendingOperation(`terminal:${terminalId}`);
    try {
      await api.terminalInterrupt(terminalSessionId, terminalId);
      await refreshTerminal();
      notify("已请求中断命令；执行结果需核查。请勿直接重复提交。");
    } catch (error) { handleFailure(error); }
    finally { setPendingOperation(""); }
  }
  async function reviewCommand(event: FormEvent) {
    event.preventDefault();
    if (!commandDraft.trim() || !terminalConnected || !persistentMode || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready" || commandBusy) return;
    if (commandDraft.length > 2000 || /[\r\n\0\x01-\x08\x0b-\x1f\x7f]/.test(commandDraft)) {setCommandError("只支持一条完整的单行命令（最多 2000 个字符）。"); return;}
    const target = commandTargetRef.current; const command = commandDraft;
    setCommandBusy(true); setCommandError(""); setDangerText(""); setDangerStage(false);
    try {
      const policy = await api.commandPolicy(command);
      if (commandTargetRef.current.session !== target.session || commandTargetRef.current.terminal !== target.terminal) return;
      setConfirmedPolicy(policy);
      if (policy.risk === "readonly") {
        await api.terminalCommand(target.session!, target.terminal!, command, false);
        setCommandDraft(""); await refreshTerminal(); notify("命令已提交，结果将显示在命令记录中");
      } else setConfirmedCommand(command);
      setCommandEditorOpen(false);
    } catch (error) {setCommandError(readableError(error));}
    finally {setCommandBusy(false);}
  }
  async function runCommand(command = confirmedCommand, confirmation?: string) {
    if (!terminalSessionId || !terminalId || !command || !terminalConnected || !persistentMode || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready" || commandBusy) return;
    const target = commandTargetRef.current;
    setCommandBusy(true);
    try {
      const policy = await api.commandPolicy(command);
      if (commandTargetRef.current.session !== target.session || commandTargetRef.current.terminal !== target.terminal) return;
      setConfirmedPolicy(policy);
      if (policy.risk === "dangerous" && !dangerStage) {setDangerStage(true); return;}
      await api.terminalCommand(target.session!, target.terminal!, command, policy.risk !== "readonly", confirmation);
      setConfirmedCommand(null); setCommandDraft(""); await refreshTerminal(); notify("命令已提交，结果将显示在命令记录中");
    } catch (error) {handleFailure(error);}
    finally {setCommandBusy(false);}
  }

  useEffect(() => {
    if (!sessionConnected || pendingOperation || !activeSnapshot || messageBlocked) return;
    const action = activeSnapshot.actions.find(action => action.status === "pending" && action.risk === "readonly" && !readonlyAttempts.current.has(action.id) && conversationTerminals.some(terminal => terminal.resourceId === action.resourceId && (!action.terminalId || terminal.id === action.terminalId) && terminal.holder === "agent" && terminal.status === "ready"));
    if (!action) return;
    readonlyAttempts.current.add(action.id);
    // Existing pending read-only proposals also follow the new policy without another question.
    void api.decide(action.id, "approve").then(() => refreshCurrent()).catch(error => {
      if (!(error instanceof ApiRequestError && error.status === 409)) handleFailure(error);
      void refreshCurrent();
    });
  }, [activeSnapshot, conversationTerminals, sessionConnected, pendingOperation, messageBlocked]);

  if (authRequired && !authMode) return <div className="gate-shell startup-loading" aria-busy="true"><span role="status">正在检查登录方式…</span></div>;

  if (authRequired) return <div className="gate-shell"><div className="gate-card">
    <Brand large />
    <div className="gate-rule" />
    <div className="gate-icon"><Glyph name="lock" size={24} /></div>
    <h1>{authMode === "password" ? "登录 Lake Web" : "连接你的 Lake 工作台"}</h1>
    <p>{authMode === "password" ? "请输入管理员密码。验证后会建立仅供本次浏览器会话使用的安全 Cookie。" : "此服务需要访问令牌。验证后会建立仅供本次浏览器会话使用的安全 Cookie。"}</p>
    <form onSubmit={submitAuth} className="gate-form">
      <label htmlFor="auth-token">{authMode === "password" ? "管理员密码" : "访问令牌"}</label>
      <input id="auth-token" type="password" autoComplete={authMode === "password" ? "current-password" : "off"} autoFocus placeholder={authMode === "password" ? "输入管理员密码" : "输入访问令牌"} value={authInput} onChange={event => setAuthInput(event.target.value)} />
      {authError && <p className="form-error" role="alert">{authError}</p>}
      <button className="button primary" type="submit" disabled={!authInput.trim() || authBusy}>{authBusy ? "正在验证…" : authMode === "password" ? "登录" : "连接工作台"}<Glyph name="arrow" size={16}/></button>
    </form>
  </div></div>;

  if (booting || (!catalog && !catalogError)) return <div className="gate-shell startup-loading" aria-busy="true">{bootLoadingVisible && <span role="status">正在加载工作台…</span>}</div>;

  if (catalogError || !catalog) return <div className="gate-shell"><div className="gate-card"><Brand large/><div className="gate-rule"/><div className="gate-icon warning"><Glyph name="alert" size={24}/></div><h1>工作台暂时无法连接</h1><p>{catalogError || "无法获取项目目录。"}</p><button className="button primary" onClick={() => void loadApp()}><Glyph name="refresh" size={16}/>重新连接</button></div></div>;

  const projectList = [...catalog.projects].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const sidebarProject = projectList.find(project => project.id === (sidebarProjectId ?? selectedProjectId)) ?? projectList[0];
  const sessionSelected=!!selectedSession&&!selectedResource&&!isPlansPage;
  const specialistTaskPage=sessionSelected&&(isSpecialistTasks||isSpecialistExecution);
  const sessionHeader=sessionSelected&&!specialistTaskPage&&(!isLegacyHistory||!!activeSnapshot);
  const selectedSuperWorker=pilotWorkspace.workspace?.active&&isSpecialistExecution?inspectorWorker(pilotWorkspace.workspace.workers,activeSnapshot)??
    pilotWorkspace.workspace.workers.find(worker=>worker.sessionId===selectedSession?.id):undefined;
  const presentedReports=conversationMode==='conversation'&&pilotReports?.sessionId===sessionId?pilotReports?.ids:
    conversationMode==='conversation'?undefined:loadedMessageIds;
  const latestPilotSource=activeSnapshot?.messages.filter(message=>message.role==='user'&&message.sessionId===sessionId).at(-1)?.id;
  const reportPresentation={loadedMessageIds,presentedReportIds:presentedReports??new Set<string>()};
  const pilotHeaderActivity=selectedSuperPilot?superPilotActivity(pilotConversation,selectedSession,pilotActivityConnected,reportPresentation,latestPilotSource):null;
  const groupParticipants=selectedChatGroup?.members.map(member=>{
    const active=pilotHeaderActivity?.participants.find(person=>person.roleId===member.roleId);
    return {key:member.roleId,roleId:member.roleId,name:member.roleName,avatarId:member.avatarId,
      phase:member.unavailable?undefined:active?.phase,approvalWorkerId:member.unavailable?undefined:active?.approvalWorkerId,
      detail:member.unavailable?'已移除':active?.detail||member.duties||'',moving:!!active?.moving};
  });
  const openIslandApproval=(workerId:string)=>{
    const worker=pilotConversation?.workers.find(row=>row.id===workerId&&row.activity?.phase==='waiting_approval');
    if(!worker||pilotConversation?.project.routerSessionId!==sessionId)return;
    const buttons=conversationRef.current?.querySelectorAll<HTMLButtonElement>('[data-specialist-process][data-specialist-session]');
    const trigger=[...buttons??[]].filter(button=>button.dataset.specialistSession===worker.sessionId&&
      button.dataset.specialistProcess===worker.task.taskId&&!button.closest('[inert],[aria-hidden="true"]')).at(-1);
    if(!trigger){openSpecialistTask(worker);return;}
    inspectConversation();
    trigger.focus({preventScroll:true});
    if(trigger.getAttribute('aria-expanded')!=='true')trigger.click();
    trigger.scrollIntoView({block:'nearest'});
  };
  const pilotParticipants=sessionHeader&&selectedSuperPilot?(groupParticipants??pilotHeaderActivity?.participants??[]):undefined;
  const islandChannels=selectedSuperPilot&&pilotWorkspace.workspace?.project.projectId===selectedSession?.projectId
    ? pilotWorkspace.workspace?.channels?.filter(channel=>!isChatGroup||
      selectedChatGroup?.members.some(member=>member.roleId===channel.roleId&&!member.unavailable))
    : undefined;
  const showPilotParticipants=isChatGroup||pilotHeaderActivity?.phase!=='summarizing';
  const roleRunningCount=specialistTaskActivity(roleWorkers).runningCount;
  const superHeaderPresentation=pilotHeaderActivity??(selectedSuperChannel&&roleReplyActivity?.sessionId===sessionId&&roleReplyActivity.state!=='idle'
    ?{status:roleReplyActivity.state==='running'?'investigating' as const:'waiting_approval' as const,label:roleReplyActivity.state==='running'?(roleRunningCount>1?`${roleRunningCount} 项执行中`:'处理中'):'需要处理'}
    :superTaskHeaderPresentation(activeSnapshot?.superagent?.task??selectedSuperWorker?.task,activeSnapshot)
      ??pendingPilotWorkPresentation(activeSnapshot,pilotConversation)??currentSessionPresentation);
  const selectedRoleName=selectedSuperChannel?.roleName??selectedSuperWorker?.roleName??pilotWorkspace.workspace?.channels?.find(channel=>channel.roleId===activeSnapshot?.superagent?.roleId)?.roleName;
  const selectedRoleId=selectedSuperChannel?.roleId??selectedSuperWorker?.roleId??activeSnapshot?.superagent?.roleId;
  const taskOwner=isSpecialistExecution?pilotWorkspace.workspace?.channels?.find(channel=>channel.projectId===selectedSession?.projectId&&channel.roleId===selectedRoleId):undefined;
  const selectedAgentBackend=selectedSuperChannel?.execution??selectedSuperWorker?.execution?.backend??activeSnapshot?.superagent?.execution?.backend;
  const avatarActivity=activeSnapshot?{sessionId:activeSnapshot.session.id,state:selectedSuperChannel&&roleReplyActivity?.sessionId===activeSnapshot.session.id?roleReplyActivity.state:conversationActivity(activeSnapshot.ai,selectedSession?.status)}:undefined;
  const superHeaderIdentity=sessionHeader&&(selectedRoleName||selectedSuperPilot);
  const headerTitle=sessionHeader&&selectedSuperPilot&&!isChatGroup?pilotIdentity.name:selectedResource?.name??selectedChatGroup?.title??selectedSession?.title??'概览';
  const inspectedWorker=isSpecialistTasks?roleWorkers.find(worker=>worker.sessionId===inspectedSnapshot?.session.id):inspectorWorker(pilotWorkspace.workspace?.workers??[],inspectedSnapshot);
  const latestRoleReply=roleTasks?.sessionId===sessionId?roleTasks.page.entries.filter(entry=>entry.message?.role==='assistant'&&!entry.message.dispatch).at(-1):undefined;
  const roleResultRead=!!latestRoleReply&&latestRoleReply.sourceSessionId===inspectedSnapshot?.session.id&&latestRoleReply?.taskId===inspectedSnapshot?.superagent?.task.taskId&&!!inspectedSnapshot?.superagent?.task.summary&&latestRoleReply.message?.text.trim()===inspectedSnapshot.superagent.task.summary.trim();
  const detailDutyReport=selectedSuperWorker?.localDuty&&dutyRail.entries.get(selectedSuperWorker.roleId)?.find(
    entry=>entry.worker.id===selectedSuperWorker.id&&entry.worker.sessionId===sessionId&&
      entry.worker.task.taskId===activeSnapshot?.superagent?.task.taskId&&
      entry.worker.task.revision===activeSnapshot.superagent.task.revision)?.reportId;
  const detailChannelRead=taskOwner&&roleTasks?.page.channel.id===taskOwner.id?roleTasks.page:undefined;
  const detailLatestReply=detailChannelRead?.entries.filter(entry=>entry.message?.role==='assistant'&&!entry.message.dispatch).at(-1);
  const detailResultRead=!!detailLatestReply&&detailLatestReply.sourceSessionId===sessionId&&detailLatestReply.taskId===activeSnapshot?.superagent?.task.taskId&&
    !!activeSnapshot?.superagent?.task.summary&&detailLatestReply.message?.text.trim()===activeSnapshot.superagent.task.summary.trim();
  const sidebarSessionsExpanded=!closedSessionGroups.includes(sidebarProject?.id??"");
  const navigationProjects = projectList.filter(project => project.id === sidebarProject?.id);
  const itemList = activeSnapshot ? timelineItems(activeSnapshot) : [];
  const hasConversationItems=!!(itemList.length||activeSnapshot?.ai?.cards.length||activeSnapshot?.superagent||activeSnapshot?.sre?.tasks.length||activeSnapshot?.ai?.operationOutcomes?.length);
  const showAssistantHome=!!activeSnapshot&&canCompose&&conversationMode==='conversation'&&!historyPending&&
    !hasConversationItems&&!turnActive&&!pilotTaskReference&&!activeSnapshot.messageQueue?.items.length&&
    activeSnapshot.conversationMode!=='plan';
  const groupStartMembers=activeSnapshot&&!hasConversationItems&&!historyPending?(selectedChatGroup?.members??[]).flatMap(member=>{
    const channel=mentionSpecialists?.find(item=>item.roleId===member.roleId);
    return channel&&!member.unavailable?[{roleId:member.roleId,roleName:channel.roleName,avatarId:channel.avatarId??member.avatarId,
      selected:mentionRefs.some(ref=>ref.kind==='role'&&ref.resourceId===member.roleId)}]:[];
  }):[];
  const starter = firstRunStarter?.sessionId === sessionId ? firstRunStarter : null;
  const starterRole = starter?.roleId ? allMentionOptions.find(option => option.kind === 'role' && option.id === starter.roleId) : undefined;
  const starterExample = '帮我列一份发布前的检查清单。';
  const canUseStarter = sessionConnected && !hasMessageDraft && !pendingOperation;
  function draftHomePrompt(prompt:string,role?:typeof starterRole) {
    if (!canUseStarter) return;
    const draft = role
      ? selectComposerMention(`@ ${prompt}`, 1, [], role)
      : {next:prompt, references:[]};
    setMention(null);
    setMessageDraft(draft.next);
    setMentionRefs(draft.references);
    requestAnimationFrame(() => {
      if (activeSession.current !== sessionId) return;
      const input = messageInputRef.current;
      input?.focus({preventScroll:true});
      input?.setSelectionRange(draft.next.length, draft.next.length);
    });
  }
  const groupStart=groupStartMembers.length>0&&
    <ChatGroupStart key={sessionId} members={groupStartMembers} disabled={!canMentionFromGroupStart} inert={!!mention} onMention={mentionGroupMember}/>;
  const assistantHome=showAssistantHome?{
    title:isChatGroup?'让专员一起处理什么？':'今天想让 Lake 帮你做什么？',
    actions:[
      {label:starterRole?`请 ${starterRole.name} 整理检查清单`:'整理检查清单',
        icon:<Glyph name="check" size={15}/>,disabled:!canUseStarter,onSelect:()=>draftHomePrompt(starterExample,starterRole)},
      {label:'梳理排查步骤',icon:<Glyph name="search" size={15}/>,disabled:!canUseStarter,onSelect:()=>draftHomePrompt('帮我梳理问题的排查步骤，先列出需要确认的信息。')},
      {label:'整理已有材料',icon:<Glyph name="book" size={15}/>,disabled:!canUseStarter,onSelect:()=>draftHomePrompt('把我提供的材料整理成摘要、待确认问题和下一步。')},
    ],
    below:groupStart,
  }:undefined;
  const emptyConversation=isChatGroup||showAssistantHome?null:<div className={selectedSuperPilot?"timeline-empty is-pilot":"timeline-empty"}>
    {selectedSuperPilot?<div className="pilot-empty-shore" aria-hidden="true">
      <SuperRoleAvatar avatarId="kingfisher" size={58} motion="still"/>
    </div>:<div className="empty-icon"><Glyph name="chat" size={25}/></div>}
    <h2>从一个问题开始</h2>
    {!selectedSuperPilot&&<p>描述你看到的故障或想核实的现象。Lake 会把调查过程、证据和需要确认的操作留在这里。</p>}
    {starterRole && <p className="first-run-created"><Glyph name="check" size={15}/>已创建专员「{starterRole.name}」</p>}
    {starter && (!starter.roleId || starterRole) &&
      <button type="button" className="first-run-example" disabled={!canUseStarter} onClick={()=>draftHomePrompt(starterExample,starterRole)}>
        <Glyph name="return" size={16}/>
        <span>{starterRole && <strong>@{starterRole.name}</strong>}{starterExample}</span>
      </button>}
  </div>;
  // An empty AI view is normal before the first reply. Do not replace the
  // already mounted message tree when the engine starts publishing cards.
  const useConversationTranscript = !!activeSnapshot && (!!activeSnapshot.ai ||
    (!isLegacyHistory && !activeSnapshot.specialists?.length));
  const detachedConversation=sessionHeader&&!compactNavigation;
  const sharedIsland=detachedConversation&&wideWorkbench;
  const dockedConversation=detachedConversation&&!terminalVisible;
  const hasProjectSpecialists=!!((selectedChatGroup?.members?.length??0)>0||(pilotWorkspace.workspace?.channels?.length??0)>0);
  const fallbackAvatarMotion=pilotHeaderActivity?.motion??conversationAvatarMotion(avatarActivity?.state??'idle',activeSnapshot?.superagent?.task?.state??selectedSuperWorker?.task.state);
  const activeIslandQuestion=resolveIslandQuestionTarget({
    selectedSuperPilot:!!selectedSuperPilot,
    specialistQuestions:pilotConversation?.questions,
    sessionId:activeSnapshot?.session.id,
    sessionQuestion:activeSnapshot?.ai?.question,
  });
  const lakeIsland=deriveLakeIslandPresentation({
    selectedSuperPilot:!!selectedSuperPilot,
    pilotHeaderActivity,
    avatarState:avatarActivity?.state,
    fallbackMotion:fallbackAvatarMotion,
    sessionStatus:superHeaderPresentation?.status??selectedSession?.status,
    participants:pilotParticipants??[],
    hasSpecialists:hasProjectSpecialists,
    hasPendingQuestion:!!activeIslandQuestion,
    questionAuthorName:activeIslandQuestion?.author?.name,
  });
  const activeCompactStage=lakeIsland.stage!=='idle'?lakeIsland.stage:undefined;
  const islandRunning=!!(sessionHeader&&(pilotHeaderActivity?.animated??(avatarActivity?.state==='running')));
  const islandSweepActive=selectedSuperPilot
    ?(lakeIsland.stage==='intake'||lakeIsland.stage==='working'||lakeIsland.stage==='summarizing')
    :(pilotHeaderActivity?.animated??(avatarActivity?.state==='running'));
  const headerSweep=sessionHeader&&!isChatGroup&&<HeaderSweep key={`sweep-${selectedSession.id}`} active={islandSweepActive}/>;
  const lakeIslandStageTone=lakeIsland.stage==='waiting'?'attention':lakeIsland.stage==='idle'?undefined:'active';
  const pilotTone=sessionHeader&&selectedSuperPilot&&!headerPilot&&!headerPilotMode?
    (lakeIslandStageTone??sessionBadgeState(superHeaderPresentation?.status??selectedSession.status,superHeaderPresentation?.label).tone):undefined;
  const islandCompactNormal=detachedConversation&&selectedSuperPilot&&activeCompactStage&&!headerPilot&&!headerPilotMode
    ?<LakeIslandCompactLive active={activeCompactStage==='intake'||activeCompactStage==='working'||activeCompactStage==='summarizing'} resetKey={selectedSession?.id} label={superHeaderPresentation?.label??lakeIsland.compactSummary??'处理中'} stage={activeCompactStage} summary={lakeIsland.compactSummary}/>
    :(selectedSession?<SessionStateBadge session={selectedSession} {...superHeaderPresentation} iconOnly={selectedSuperPilot}/>:null);
  const mobileNavigation=<button className="icon-button mobile-only" aria-label="打开项目导航" onClick={()=>setMobileMenu(true)}><Glyph name="menu" size={21}/></button>;
  const workspaceHeading=(controls?:WorkbenchIslandHeaderControls)=>selectedResource?.kind==='grafana'
    ?<header className="workspace-header">{mobileNavigation}<div className="breadcrumbs">
      <Glyph name="panel" size={17}/>
      <button type="button" className="crumb-project grafana-project-crumb" title="返回工作台"
        onClick={()=>navigate({sessionId,resourceId:null})}>{projectList.find(project=>project.id===selectedResource.projectId)?.name??"项目"}</button>
    </div></header>
    :<ConversationHeader controls={controls} sessionId={sessionId??undefined} chatGroup={isChatGroup} tone={pilotTone} stage={activeCompactStage} navigation={mobileNavigation}
      glass={sessionHeader&&!detachedConversation} activity={!detachedConversation&&headerSweep}
      title={superHeaderIdentity&&!selectedSuperPilot?selectedRoleName:headerTitle} titleHint={headerTitle}
      projectCrumb={!sessionHeader&&<><Glyph name="panel" size={17}/><span className="crumb-project">{projectList.find(project=>project.id===(selectedResource?.projectId??selectedSession?.projectId))?.name??"项目"}</span><span className="crumb-slash">/</span></>}
      avatar={isChatGroup?null:superHeaderIdentity
        ?<SuperRoleAvatar name={selectedRoleName} roleId={selectedRoleId} pilot={!!selectedSuperPilot} size={20} motion={selectedSuperPilot?lakeIsland.dropletMotion:fallbackAvatarMotion}/>
        :<Glyph name={selectedResource?selectedResource.kind==='ssh'?'server':selectedResource.kind:selectedSession?selectedSession.icon??'chat':'document'} size={15}/>}
      identityDetail={superHeaderIdentity&&!selectedSuperPilot&&<AgentBackendLogo backend={selectedAgentBackend}/>}
      roster={pilotParticipants?{participants:pilotParticipants,visible:showPilotParticipants,fixedRoster:isChatGroup,rosterMode:lakeIsland.rosterMode}:undefined}
      state={sessionHeader?{model:headerPilot,mode:headerPilotMode,status:headerPilot?.status==='paused'?'idle':currentSessionStatus,normal:islandCompactNormal,
        details:!(detachedConversation&&selectedSuperPilot&&(islandRunning||!!activeCompactStage))?{available:!!inspectorAvailable,open:inspectorOpen,toggle:()=>inspectorOpen?inspector.close():reopenInspector()}:undefined,
        inlineExecution:conversationMode==='conversation',
        onInspect:targetId=>{
          if(!activeSnapshot||!headerPilot)return;
          if(conversationMode==='conversation'){
            const entry=document.getElementById(targetId);
            if(entry&&conversationRef.current?.contains(entry)){
              inspectConversation();
              entry.focus({preventScroll:true});
              entry.scrollIntoView({block:'nearest'});
            }else if(targetId===`sre-plan-${headerPilot.taskId}`)openSessionPlans(activeSnapshot.session.id);
            return;
          }
          const task=activeSnapshot.sre?.tasks.find(t=>t.id===headerPilot.taskId);
          const entry=task?.messages?.find(m=>`sre-message-${m.id}`===targetId);
          inspector.open(entry?{sessionId:activeSnapshot.session.id,taskId:headerPilot.taskId,task,attemptId:entry.attemptId,tab:'execution'}:latestInspectorSelection(activeSnapshot,'plan'));
        }}:undefined}/>;
  const terminalListMenu=(terminalListOpen||retainTerminalList) && <div className="terminal-list-menu" ref={terminalListPopup.menu} id="terminal-switcher" role="group" aria-label="已打开的终端" data-menu-motion="true" inert={!terminalListOpen} aria-hidden={!terminalListOpen||undefined} style={{transformOrigin:"top left"}}>
    {terminalOptions.map(({terminal: item, label, shortLabel}) => <button type="button" className="terminal-picker-item" key={item.id} aria-label={label} title={label} aria-current={terminalId===item.id} onContextMenu={event=>{event.preventDefault();setTerminalTabContext({terminal:item,x:event.clientX,y:event.clientY});}} onClick={() => selectTerminalTab(item)}><Glyph name="terminal" size={14}/><span className="terminal-picker-copy"><span className="terminal-picker-name">{resourceLabel(resourceMap.get(item.resourceId))}</span><span className="terminal-picker-meta"><span>{shortLabel}</span><small>{terminalLabels[item.status]}</small></span></span></button>)}
    {!terminalOptions.length && <span>暂无在线终端</span>}
    {terminalResource && <button type="button" disabled={!!pendingOperation || !terminalConnected || connectingResources.includes(terminalResource.id)} onClick={() => { setTerminalListOpen(false); void openTerminalFor(terminalResource.id, true); }}><Glyph name="plus" size={14}/><span>新建终端</span></button>}
    {sharedIsland && <div className="terminal-list-settings">
      <label>本地 Shell<AppSelect value={localShell} onChange={event => setLocalShell(event.target.value)}>{["bash","zsh","sh","fish"].map(shell => <option key={shell}>{shell}</option>)}</AppSelect></label>
      <button type="button" onClick={() => {terminalControlRef.current?.clear();setTerminalListOpen(false);}}><Glyph name="refresh" size={14}/><span>清屏</span></button>
      <button type="button" disabled={!currentTerminal || !!currentTerminal.jumpServerAudit || currentTerminal.status !== "ready" || currentTerminal.holder !== "user"} onClick={() => {setTerminalListOpen(false);setCommandEditorOpen(true);}}><Glyph name="terminal" size={14}/><span>运行完整命令…</span></button>
      {!terminalContext && !currentTerminal?.jumpServerAudit && currentTerminal?.holder === "user" && currentTerminal.status === "ready" && <button type="button" onClick={() => {setTerminalListOpen(false);void changeHolder("agent");}}><Glyph name="lakePilot" size={14}/><span>交给终端专员</span></button>}
      {currentTerminal?.status === "busy" && <button type="button" onClick={() => {setTerminalListOpen(false);void interruptTerminal();}}><Glyph name="stop" size={14}/><span>中断命令</span></button>}
      {currentTerminal?.status !== "disconnected" && terminalId && <button type="button" onClick={() => {setTerminalListOpen(false);void disconnectTerminal();}}><Glyph name="plug" size={14}/><span>断开连接</span></button>}
      <button type="button" title="退出终端面板，保留连接" onClick={() => {setTerminalListOpen(false);closeTerminalPanel();}}><Glyph name="close" size={14}/><span>退出终端</span></button>
    </div>}
  </div>;
  const terminalHeading=<div className="terminal-panel-header">
      <button ref={terminalListPopup.trigger} type="button" className="terminal-island-switcher" aria-label={`切换终端，当前 ${activeTerminalOption?.label??terminalResource?.name??"终端"}，共 ${terminalOptions.length} 个终端${currentTerminal?`，${terminalLabels[currentTerminal.status]}`:""}`} aria-expanded={terminalListOpen} aria-controls={terminalListOpen?"terminal-switcher":undefined} onClick={()=>{setTerminalOptionsOpen(false);setTerminalListOpen(value=>!value);}}><Glyph name="lakeTerminal" size={18}/><span className="terminal-island-title" title={activeTerminalOption?.label??terminalResource?.name}><span className="terminal-island-title-full">{terminalResource?.name??"终端"}</span><span className="terminal-island-title-short">{terminalResource?.kind==="local"?"本机":terminalResource?.kind==="ssh"?"SSH":"终端"}</span></span>{terminalOptions.length>1&&<small className="terminal-island-number">{activeTerminalOption?.shortLabel}</small>}{currentTerminal&&<span className={`terminal-tab-dot ${currentTerminal.status}`} aria-label={terminalLabels[currentTerminal.status]}/>}{terminalOptions.length>1&&<small className="terminal-island-count" title={`${terminalOptions.length} 个终端`}>{terminalOptions.length}</small>}<Glyph name={sharedIsland?"next":"chevron"} size={12} className={!sharedIsland&&terminalListOpen?"is-open":""}/></button>
      {!sharedIsland && <div className="terminal-header-actions">
        <button type="button" className="icon-button" aria-label="清屏" title="清屏" onClick={() => terminalControlRef.current?.clear()}><Glyph name="refresh" size={16}/></button>
        <button type="button" className="icon-button" aria-label="新建终端" title="新建终端" disabled={!terminalResource || !!pendingOperation || connectingResources.includes(terminalResource.id)} onClick={() => terminalResource && void openTerminalFor(terminalResource.id, true)}><Glyph name="plus" size={17}/></button>
        <button type="button" className="icon-button" ref={terminalOptionsPopup.trigger} aria-label="终端选项" title="终端选项" aria-expanded={terminalOptionsOpen} onClick={() => {setTerminalListOpen(false);setTerminalOptionsOpen(value => !value);}}>⋮</button>
        <button type="button" className="icon-button" aria-label="收起终端" title="收起终端，保留连接" onClick={closeTerminalPanel}><Glyph name="close" size={17}/></button>
      </div>}
      {!sharedIsland && (terminalOptionsOpen || retainTerminalOptions) && <div className="terminal-action-menu" ref={terminalOptionsPopup.menu} role="group" aria-label="终端选项菜单" data-menu-motion="true" inert={!terminalOptionsOpen} aria-hidden={!terminalOptionsOpen || undefined} style={{transformOrigin:"top right"}}>
        <label>本地 Shell<AppSelect value={localShell} onChange={event => setLocalShell(event.target.value)}>{["bash","zsh","sh","fish"].map(shell => <option key={shell}>{shell}</option>)}</AppSelect></label>
        <button type="button" disabled={!currentTerminal || !!currentTerminal.jumpServerAudit || currentTerminal.status !== "ready" || currentTerminal.holder !== "user"} onClick={() => { setTerminalOptionsOpen(false); setCommandEditorOpen(true); }}>运行完整命令…</button>
        {!terminalContext && !currentTerminal?.jumpServerAudit && currentTerminal?.holder === "user" && currentTerminal.status === "ready" && <button type="button" onClick={() => { setTerminalOptionsOpen(false); void changeHolder("agent"); }}>交给终端专员</button>}
        {currentTerminal?.status === "busy" && <button type="button" onClick={() => { setTerminalOptionsOpen(false); void interruptTerminal(); }}>中断命令</button>}
        {currentTerminal?.status !== "disconnected" && terminalId && <button type="button" onClick={() => { setTerminalOptionsOpen(false); void disconnectTerminal(); }}>断开连接</button>}
      </div>}
      {terminalListMenu}
    </div>;
  const terminalDrawer = <section className="terminal-panel-content" aria-label="会话持续终端">
    {!sharedIsland&&terminalHeading}
    <div className="drawer-body">
      {!terminalId && (terminalError ? <div className="terminal-load-error" role="alert">{terminalError}{terminalOpeningResource && <button type="button" disabled={!!pendingOperation} onClick={() => void openTerminalFor(terminalOpeningResource)}>重新连接</button>}</div> : <div className="terminal-placeholder" role="status">{terminalOpeningResource && connectingResources.includes(terminalOpeningResource) ? `正在连接 ${terminalResource?.name || "终端"}…` : sharedIsland ? "暂无在线终端，从上方终端菜单新建" : "暂无在线终端，点击上方 + 新建终端"}</div>)}
      <div className="terminal-session">
        {terminalId && terminalError && <div className="terminal-load-error" role="alert">{terminalError}<button type="button" onClick={() => setTerminalRefresh(value => value + 1)}>重新读取</button></div>}
        {Object.values(terminalHistories).map(history => {
          const active = history.terminal.id === terminalId && terminalVisible && !terminalError;
          const item = terminalList.find(item => item.id === history.terminal.id) ?? history.terminal;
          return <div key={item.id} className="terminal-screen-slot" hidden={!active}><TerminalPane active={active} showCommandEntries={item.interactive !== true} controlRef={terminalControlRef} entries={history.entries} output={history.output} interactive={active && terminalConnected && item.holder === "user" && ["ready", "busy"].includes(item.status) && (item.interactive === true || item.status === "busy")} onInput={terminalInput} onResize={terminalResize}/></div>;
        })}
        {terminalId && !terminalError && !terminalHistories[terminalId] && <div className="terminal-placeholder">正在读取终端…</div>}
        {currentTerminal && (currentTerminal.status === "disconnected" || currentTerminal.status === "unknown" || !currentTerminal.interactive || currentTerminal.holder !== "user") && <div className="terminal-status-line"><span>{currentTerminal.status === "disconnected" ? "连接已断开 · 历史输出" : currentTerminal.holder === "agent" ? currentTerminal.interactive ? "Lake 正在使用终端 · 执行完成后恢复输入" : "终端专员正在持有输入" : currentTerminal.status === "unknown" ? "终端状态待核查" : "命令记录终端"}</span>{currentTerminal.holder !== "user" && currentTerminal.status === "ready" ? <button type="button" onClick={() => void changeHolder("user")}>接管输入</button> : currentTerminal.status !== "busy" && <button type="button" onClick={() => terminalResource && void openTerminalFor(terminalResource.id, true)}>打开交互终端</button>}</div>}
      </div>
    </div>
  </section>;

  const workspaceConnected = connected && !pendingOperation;
  const switchProject = (projectId: string) => {
    if (projectId === sidebarProject?.id) {
      if (routeRef.current.view === 'workspace') closeWorkbenchConsole();
      return;
    }
    afterSettings(() => {
      const sessionId = defaultGroupOrWorkspaceSession(catalog.sessions, projectId, groupsEnabled)?.id ?? null;
      setSidebarProjectId(projectId);
      setBulkMode(false);
      setBulkSelected([]);
      commitNavigation({sessionId, resourceId: null}, projectId, isWorkspacePageView(routeRef.current.view));
    });
  };
  const navigationSearchTrigger = <button type="button" className="icon-button sidebar-search-trigger"
    aria-label="搜索会话和资源" aria-haspopup="dialog" aria-expanded={navigationSearchOpen} aria-controls={navigationSearchOpen ? "workspace-search-dialog" : undefined}
    aria-keyshortcuts="Meta+K Control+K" title={`搜索（${/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}）`} onClick={() => setNavigationSearchOpen(true)}>
    <Glyph name="search" size={18}/>
  </button>;
  const closeNavigation = <button type="button" className="icon-button mobile-only" title="关闭导航" aria-label="关闭导航" onClick={() => setMobileMenu(false)}><Glyph name="close"/></button>;
  const inspectorConnected=sessionConnected&&!modeSaving.has(inspectedSnapshot?.session.id??'');
  const inspectorShowsWorkerControls=isSpecialistTasks||!!roleInspection&&selectedSuperPilot&&roleInspection.superagent?.pilotSessionId===sessionId;
  const inspectorView=conversationMode!=='conversation'&&inspectedSnapshot&&activeSnapshot&&<SessionInspector key={inspectedSnapshot.session.id}
    snapshot={inspectedSnapshot} waitingForWindow={inspectorWaitingForWindow} nativePresence={inspectorNativePresence} taskPage={isSpecialistTasks||isSpecialistExecution}
    worker={inspectedWorker}
    taskMetadata={isSpecialistTasks||isSpecialistExecution?<SpecialistTaskMetadata snapshot={inspectedSnapshot} worker={inspectedWorker}/>:undefined}
    taskControls={inspectorShowsWorkerControls?<SpecialistTaskControls snapshot={inspectedSnapshot}
      connected={inspectorConnected&&!isLegacyHistory} onUpdated={roleInspection?refreshRoleInspection:undefined}/>:undefined}
    resultsFooter={sessionId&&isSpecialistTasks&&roleResultRead?<ConversationReadMarker session={sessionId} state={roleTasks?.page.channel.messageRead} enabled={sessionConnected}/>:undefined}
    readOnly={isLegacyHistory} connected={inspectorConnected}
    onUpdated={()=>{if(roleInspection)void refreshRoleInspection();else void refreshCurrent();}}/>;

  const noticeView = notice && <div className="toast" role="status"><Glyph name="check" size={17}/>{notice}<button aria-label="关闭提示" onClick={() => setNotice("")}><Glyph name="close" size={14}/></button></div>;
  const connectionWarning = connection.warning && warningSessionId === sessionId && <div className="system-banner offline-banner" role="alert"><Glyph name="alert" size={18}/><span>{visibleSessionError || "实时连接已断开。当前内容可能不是最新状态，操作已暂停。"}</span><button onClick={() => sessionId ? setSessionReload(value => value + 1) : void loadApp()}><Glyph name="refresh" size={15}/>重试</button></div>;
  const workspaceOverlayOpen = Boolean(memoryProject || bulkConfirmation || navigationDelete || dialog);
  const workspaceOverlays = <>
    {memoryProject && <ProjectMemory key={memoryProject.id} project={memoryProject} onClose={() => setMemoryProject(null)}/>}
    {bulkConfirmation && <BulkNavigationDelete targets={bulkConfirmation} onClose={() => setBulkConfirmation(null)} onProcessed={bulkProcessed} onBusy={busy => setPendingOperation(current => busy ? "bulk-delete" : current === "bulk-delete" ? "" : current)}/>}
    {navigationDelete && <NavigationDelete target={navigationDelete} onClose={()=>setNavigationDelete(null)} onDeleted={async()=>{setResourceTerminalMenu(null);if(navigationDelete.kind==="project"&&routeRef.current.view==="workspace"&&sidebarProject?.id===navigationDelete.id){
      setSidebarProjectId(null);setBulkMode(false);setBulkSelected([]);
      commitNavigation({sessionId:null,resourceId:null,view:"workspace"},null,true);
    }else if(navigationDelete.kind==="project" && selectedSession?.projectId===navigationDelete.id)navigate({sessionId:null,resourceId:null});else if(navigationDelete.kind==="resource"&&route.resourceId===navigationDelete.id)navigate({sessionId:route.sessionId,resourceId:null});await refreshCatalog();if(navigationDelete.kind!=="project")await refreshCurrent();}}/>}
    {dialog && <div className="modal-scrim" onMouseDown={event => { if (event.target === event.currentTarget && !dialogBusy) setDialog(null); }}>
      <section className="modal workbench-dialog" role="dialog" aria-modal="true" aria-labelledby="create-dialog-title" onKeyDown={event=>{
        if(event.key==='Escape'&&!dialogBusy&&!event.nativeEvent.isComposing){event.preventDefault();setDialog(null);}
      }}>
        <header className="workbench-dialog-header">
          <div><h2 id="create-dialog-title">{dialog.kind === "project" ? "新建项目" : "开启新会话"}</h2>
            <p>{dialog.kind === "project" ? "将相关会话和资源放在同一个项目下。" : "名称会根据对话内容自动生成，可通过 @ 引用项目中的任意资源。"}</p></div>
          <button type="button" className="icon-button" aria-label="关闭" onClick={() => setDialog(null)} disabled={dialogBusy}><Glyph name="close" size={16}/></button>
        </header>
        <form className="workbench-dialog-form" onSubmit={submitDialog}>
          {(dialog.kind === "project" || dialogError) && <div className="workbench-dialog-body">
            {dialog.kind === "project" && <label className="field-label">项目名称<input autoFocus maxLength={80} placeholder="例如：线上服务" value={draftProject} onChange={event => setDraftProject(event.target.value)}/></label>}
            {dialogError && <p className="form-error" role="alert">{dialogError}</p>}
          </div>}
          <footer className="workbench-dialog-footer">
            <button type="button" className="button secondary" onClick={() => setDialog(null)} disabled={dialogBusy}>取消</button>
            <button type="submit" className="button primary" autoFocus={dialog.kind === "session"} disabled={dialogBusy || !connected || (dialog.kind === "project" && !draftProject.trim())}>{dialogBusy ? "正在创建…" : dialog.kind === "project" ? "创建项目" : "创建会话"}<Glyph name="arrow" size={16}/></button>
          </footer>
        </form>
      </section>
    </div>}
  </>;

  const groupsEnabled=bootstrap?.backendRuntime==='typescript';
  const pilotRouterSession=catalog.sessions.find(row=>row.id===pilotWorkspace.workspace?.project.routerSessionId);
  const pilotRouterLive=superPilotActivity(pilotConversationView(pilotWorkspace.workspace,pilotRouterSession?.id),pilotRouterSession,connected);
  const pilotNavigation={
    showHeading:false,activity:avatarActivity,pilotButton:sidebarPilotButton,
    pilotActivity:pilotRouterLive?.status==='waiting_approval'?'waiting':pilotRouterLive?.animated?'running':conversationActivity(undefined,pilotRouterSession?.status),
    pilotDisabled:!bootstrap?.authenticated,disabled:!connected,
    onDeleted:(channel:SpecialistChannelInfo)=>pilotWorkspace.removeRole(channel.roleId),
    onCodexSettings:typescriptBackend?openCodexConfiguration:undefined,
    onSpecialistSaved:typescriptBackend?pilotWorkspace.saveRole:undefined,
    workspace:pilotWorkspace.workspace,error:pilotWorkspace.error,
    selectedId:sessionSelected?route.sessionId:null,
    selectedRoleId:sessionSelected&&selectedSession.projectId===pilotWorkspace.workspace?.project.projectId?
      selectedSuperChannel?.roleId??activeSnapshot?.superagent?.roleId??selectedSuperWorker?.roleId:undefined,
    onPilot:()=>{
      const domain=pilotWorkspace.workspace;
      if(domain?.active)navigate({sessionId:domain.project.routerSessionId,resourceId:null});
      else if(sidebarProject)void openProjectPilot(sidebarProject.id);
    },
    onWorker:(worker:SuperWorker)=>navigate({sessionId:worker.sessionId,resourceId:null}),onChannel:openSpecialistTaskList,
  };
  const workspaceConsole = <WorkspaceConsole dialogRef={consoleRef} open={isWorkspacePage} typescriptBackend={typescriptBackend}
      page={route.view==='updates'?'updates':isSettingsPage?activeSettingsTab:'workspace'} busy={isSettingsPage&&settingsBusy}
      onPage={selectConsolePage} onClose={closeWorkbenchConsole} overlay={isWorkspacePage&&workspaceOverlayOpen?workspaceOverlays:undefined}
      notice={isWorkspacePage?noticeView:undefined}
      accountAction={bootstrap?.authMode === "password" ? <button type="button" className="workspace-console-account-button" disabled={logoutBusy} onClick={() => void logout()}><Glyph name="logout" size={16}/><span>{logoutBusy ? "正在退出…" : "退出登录"}</span></button> : undefined}>
      <DesktopUpdate visible={route.view==='updates'} onUnreadChange={setWorkspaceUpdateUnread}/>
      {isSettingsPage?(activeSettingsTab==='specialists'?<SpecialistManagement key={sidebarProject?.id} project={sidebarProject}
        channels={pilotWorkspace.workspace?.active?pilotWorkspace.workspace.channels??[]:undefined}
        connected={connected} error={pilotWorkspace.error} onSaved={pilotWorkspace.saveRole}
        onDeleted={channel=>{
          pilotWorkspace.removeRole(channel.roleId);
          if(pilotNavigation.selectedRoleId===channel.roleId&&pilotRouterSession)
            commitNavigation({sessionId:pilotRouterSession.id,resourceId:null,view:'settings'},channel.projectId,true);
        }}/>:<ModelSettings key={settingsVisit.id} navigationGuard={settingsNavigation} tab={activeSettingsTab} onBusyChange={setSettingsBusy}
        completionEnabled={completionEnabled} onCompletionEnabledChange={setCompletionEnabled} capabilityDetectionEnabled={bootstrap?.backendRuntime==='go'}
        selectFirstModelOnSave={typescriptBackend}
        onChanged={refreshBootstrap} sendShortcut={sendShortcut} onShortcutChange={setSendShortcut}
        onSessionConfig={activeSnapshot?.ai && !selectedResource ? () => {commitNavigation({sessionId,resourceId:null});setAgentOptionsOpen(true);} : undefined}
      />):route.view==='workspace'?<WorkspacePage project={sidebarProject} projects={projectList} resources={catalog.resources}
        connected={workspaceConnected} bulkSelection={bulkSelection} bulkSelectedCount={bulkSelected.length}
        onCreateProject={openProjectDialog}
        onOpenProject={project => switchProject(project.id)}
        onRenameProject={async (target, name) => {
          const updated = await api.renameProject(target.id, name);
          setCatalog(current => current ? {...current, projects: current.projects.map(item => item.id === updated.id ? updated : item)} : current);
          notify(`已将项目重命名为「${updated.name}」`);
        }}
        onDeleteProject={project=>setNavigationDelete({kind:"project",id:project.id,projectId:project.id,name:project.name})}
        onToggleBulk={() => {setBulkMode(!bulkMode);setBulkSelected([]);}}
        onClearSelection={() => setBulkSelected([])}
        onDeleteSelected={() => setBulkConfirmation(orderBulkDeletion(bulkSelected, catalog))}/>:null}
    </WorkspaceConsole>;

  if (firstRun) return <div className="app-shell first-run-shell">
    <main className="workspace first-run-window">
      {connectionWarning}
      <FirstRunOnboarding editing={firstRunEditing} busy={firstRunSaving} disabled={!connected} modelConfigured={modelConfigured}
        onEditing={setFirstRunEditing} onModels={()=>void openSettings()} onCreate={submitFirstProject}/>
    </main>
    {workspaceConsole}
    {!isWorkspacePage && noticeView}
  </div>;

  return <SpecialistAvatarProvider channels={pilotWorkspace.workspace?.channels}><WorkbenchShell
    className={`app-shell has-workbench-navigation${terminalVisible ? " terminal-is-open" : ""}${detachedConversation?" has-workbench-conversation":""}${dockedConversation?" has-docked-conversation":""}${sharedIsland?" has-workbench-island":""}`}
    compact={compactNavigation} inspectorOpen={inspectorOpen} back={historyAvailable.back} forward={historyAvailable.forward} onStep={stepHistory}>
    {showWorkflows && workflowProject && <Workflows key={workflowProject.id} project={workflowProject} resources={catalog.resources.filter(resource => resource.projectId === workflowProject.id)} modelConfigured={modelConfigured} onClose={() => setWorkflowProject(null)} onOpenRun={async run => { await refreshCatalog(); setWorkflowProject(null); navigate({sessionId:run.sessionId,resourceId:null}); }}/>}
    {mobileMenu && <button className="mobile-scrim" aria-label="关闭项目导航" onClick={() => setMobileMenu(false)}/>}
    {navigationSearchOpen && <WorkspaceSearch projects={projectList} sessions={catalog.sessions} resources={catalog.resources} canCreate={!!sidebarProject && connected && !pendingOperation} onClose={() => setNavigationSearchOpen(false)} onNewSession={() => afterSettings(()=>{
      if(!sidebarProject)return;
      if(isSettingsPage)commitNavigation({...route,view:undefined});
      openSessionDialog(sidebarProject.id);
    })} onChoose={entry => afterSettings(()=>{
      setSidebarProjectId(entry.projectId);setBulkMode(false);setBulkSelected([]);
      setClosedSessionGroups(items => items.filter(id => id !== entry.projectId));
      if(entry.kind === "session") commitNavigation({sessionId:entry.id,resourceId:null},entry.projectId);
      else {
        const context = selectedSession?.projectId === entry.projectId && isUserWorkspaceSession(selectedSession) ? selectedSession.id : defaultWorkspaceSession(catalog.sessions,entry.projectId)?.id ?? null;
        commitNavigation({sessionId:context,resourceId:entry.id},entry.projectId);
      }
    })}/>}
    <aside className={`sidebar workspace-navigation ${mobileMenu ? "sidebar-open" : ""} ${bulkMode && !isWorkspacePage ? "is-bulk-selecting" : ""}`} aria-label="项目导航" inert={compactNavigation && !mobileMenu} aria-hidden={compactNavigation && !mobileMenu}>
      <SidebarWorkspaceNavigation projectId={sidebarProject?.id}
       contentId="lake-project-navigation"
       headerActions={<>{navigationSearchTrigger}{closeNavigation}</>}
       header={<>
        {bulkMode && <div className="bulk-navigation-toolbar"><button type="button" onClick={()=>{setBulkMode(false);setBulkSelected([]);}}>完成</button><span>已选 {bulkSelected.length} 项</span><button type="button" disabled={!bulkSelected.length || !!pendingOperation} onClick={() => setBulkSelected([])}>清空</button><button type="button" className="danger-text" disabled={!bulkSelected.length || !!pendingOperation} onClick={() => setBulkConfirmation(orderBulkDeletion(bulkSelected, catalog))}>删除所选</button></div>}
       </>}
       workspace={{open:isWorkspacePage,unreadUpdate:workspaceUpdateUnread,onOpen:()=>openWorkbenchPage('workspace')}}
       empty={<WelcomeSidebar disabled={!connected} onCreate={openProjectDialog}/>}
       selectionId={route.resourceId?`resource:${route.resourceId}`:`session:${route.sessionId??''}`} selectedPanel={route.resourceId?'resources':'specialists'}
       onSelectPanel={(panel,select)=>afterSettings(()=>{
        select();
        if(panel==='resources'||!route.resourceId)return;
        commitNavigation({sessionId:sessionId??defaultGroupOrWorkspaceSession(catalog.sessions,sidebarProject?.id??null,groupsEnabled)?.id??null,resourceId:null});
       })}
       resourceCount={catalog.resources.filter(resource=>resource.projectId===sidebarProject?.id).length}
       attention={pilotWorkspace.workspace?.channels?.some(channel=>channel.needsConfirmation===true||hasUnreadMessages(channel.messageRead))}
       specialistRail={groupsEnabled&&sidebarProject?<PilotWorkspace key={sidebarProject.id} {...pilotNavigation} presentation="rail"
        dutyEntries={dutyRail.entries} onDutyEntry={openDutyEntry}
        createSpecialist={{projectId:sidebarProject.id,onCreated:pilotWorkspace.saveRole}}/>:undefined}
       specialists={<>
        {sidebarProject&&!groupsEnabled&&<PilotWorkspace {...pilotNavigation} presentation="list"/>}
        {groupsEnabled&&sidebarProject&&<ChatGroupNavigation key={sidebarProject.id} groups={dutyGroupPreviews(pilotWorkspace.workspace?.chatGroups??[],dutyWorkspace)}
         selectedId={sessionSelected?sessionId:null} workspace={pilotWorkspace.workspace} sessions={catalog.sessions}
         activity={avatarActivity} connected={connected} onOpen={id=>navigate({sessionId:id,resourceId:null})}
         onUpdated={pilotWorkspace.updateGroup}
         createGroup={{projectId:sidebarProject.id,channels:pilotWorkspace.workspace?.channels??[],
          disabled:!connected||!pilotWorkspace.workspace?.active,onCreated:openCreatedChatGroup}}/>}
        {groupsEnabled&&sidebarProject&&pilotWorkspace.error&&<p className="pilot-workspace-error" role="status">{pilotWorkspace.error}</p>}
        {sidebarProject&&pilotWorkspace.workspace?.active===false&&<div className="nav-heading sidebar-session-heading" hidden={bulkMode}>
          <button type="button" className="nav-section-toggle" aria-label={`${sidebarSessionsExpanded?"折叠":"展开"}${sidebarProject.name}的会话`} aria-expanded={sidebarSessionsExpanded} aria-controls={navigationProjects.length?`project-sessions-${sidebarProject.id}`:undefined} disabled={!navigationProjects.length} onClick={()=>setClosedSessionGroups(items=>sidebarSessionsExpanded?[...items,sidebarProject.id]:items.filter(id=>id!==sidebarProject.id))}><Glyph name="chevron" size={13} className={sidebarSessionsExpanded?"chevron-open":""}/><span>会话</span></button>
          <button type="button" ref={newSessionButton} className="sidebar-new-session" hidden={bulkMode} disabled={!connected||!!pendingOperation} aria-label="新对话" aria-keyshortcuts="Meta+N Control+N" title={`新对话（${/Mac/.test(navigator.platform)?'⌘ N':'Ctrl N'}）`} onClick={()=>{setClosedSessionGroups(items=>items.filter(id=>id!==sidebarProject.id));openSessionDialog(sidebarProject.id);}}><Glyph name="edit" size={14}/></button>
        </div>}
        {pilotWorkspace.workspace?.active===false&&navigationProjects.map(project=>{
          const sessionsExpanded=!closedSessionGroups.includes(project.id);
          const sessions=catalog.sessions.filter(session=>(!session.workspaceRole||session.workspaceRole==='legacy')&&session.projectId===project.id);
          const allSessions=allSessionGroups.includes(project.id);
          return <div key={project.id}>
              {bulkMode&&pilotWorkspace.workspace?.active===false&&<div className="nav-heading"><button type="button" className="nav-section-toggle" aria-label={`${sessionsExpanded ? "折叠" : "展开"}${project.name}的会话`} aria-expanded={sessionsExpanded} aria-controls={`project-sessions-${project.id}`} onClick={() => setClosedSessionGroups(items => sessionsExpanded ? [...items, project.id] : items.filter(id => id !== project.id))}><Glyph name="chevron" size={13} className={sessionsExpanded ? "chevron-open" : ""}/><span>{allSessions?"全部会话":"最近会话"} <small className="session-group-count">{sessions.length}</small></span></button>{bulkMode && <button className="bulk-group-toggle" type="button" disabled={!connected || !!pendingOperation || !sessions.length} aria-label={`全选 ${project.name} 的会话`} onClick={() => toggleBulkGroup(sessions.map(session => ({kind:"session",id:session.id,projectId:project.id,name:session.title})))}>全选</button>}</div>}
              {pilotWorkspace.workspace?.active===false&&<div id={`project-sessions-${project.id}`} hidden={!sessionsExpanded}><SessionNavigation sessions={sessions} selectedId={route.sessionId} showAll={allSessions} bulkMode={bulkMode} disabled={!connected||!!pendingOperation||sessionNavigationBusy} onMove={moveSessionNavigation} onShowAll={()=>setAllSessionGroups(items=>allSessions?items.filter(id=>id!==project.id):[...items,project.id])} renderSession={session => <div className={`nav-row-wrap ${bulkMode ? "bulk-session-row" : ""}`} key={session.id} onContextMenu={event => {event.preventDefault(); if (connected) {setSessionContext({session, x: event.clientX, y: event.clientY});}}}>
                <BulkCheckbox target={{kind:"session",id:session.id,projectId:session.projectId,name:session.title}} selection={bulkSelection}/>
                <button className={`nav-row session-nav-row ${route.sessionId === session.id && !route.resourceId ? "active" : ""}`} onClick={() => bulkMode ? toggleBulkTarget({kind:"session",id:session.id,projectId:session.projectId,name:session.title}) : navigate({ sessionId: session.id, resourceId: null })} aria-current={route.sessionId === session.id && !route.resourceId ? "page" : undefined}>
                  <Glyph name={session.icon??"chat"} size={16}/><span className="nav-row-text"><strong>{session.title}</strong><small>{sessionLabels[session.status]}</small></span><SessionStatusDot session={session.id===selectedSession?.id?selectedSession:session} snapshot={session.id===selectedSession?.id?activeSnapshot:snapshotCache.current.get(session.id)}/>
                </button>
                <SessionActions session={session} className="session-more" label={`管理会话 ${session.title}`} disabled={!connected||!!pendingOperation||sessionNavigationBusy} onPin={()=>void moveSessionNavigation(session,!session.pinned,sortSessionNavigation(catalog.sessions.filter(s=>s.projectId===session.projectId&&!!s.pinned===!session.pinned))[0]?.id??null).catch(handleFailure)}
                  menuPosition={sessionContext?.session.id===session.id?sessionContext:null} onMenuChange={position=>setSessionContext(position?{session,...position}:null)}
                  view={session.id===selectedSession?.id?(isPlansPage?'plans':conversationMode):''} hasViews={session.id===selectedSession?.id&&!!activeSnapshot?.ai} onView={value=>{if(value==='plans'){openSessionPlans(session.id);return;}if(isPlansPage)navigate({sessionId:session.id,resourceId:null});pauseFollowing();setConversationMode(value as "conversation"|"activity"|"evidence");conversationRef.current?.scrollTo({top:0});setMobileMenu(false);}}
                  onEdit={()=>setEditSession(session)} onDelete={()=>{setDeleteError("");setDeleteTarget(session);}} onRefresh={async()=>{await refreshCatalog();}}
                  onSaved={saved=>{setSnapshot(current=>current&&current.session.id===saved.id?{...current,session:saved}:current);setCatalog(current=>current?{...current,sessions:current.sessions.map(s=>s.id===saved.id?saved:s)}:current);}}/>
              </div>}/></div>}
          </div>;
        })}
       </>}>
        {navigationProjects.length ? navigationProjects.map(project => {
          const projectResources = catalog.resources.filter(resource => resource.projectId === project.id);
          return <div className="project-group" key={project.id}>
            <div className="project-contents">
              {showWorkflows && <button type="button" className="workflow-entry" onClick={() => setWorkflowProject(project)} disabled={!connected}><Glyph name="layers" size={15}/>运维工作流</button>}
              {<ResourceTree navigationPanel
                onEditConnection={pendingOperation ? undefined : resource => resource.jumpServer ? setJumpAccount(resource) : setEditTerminalResource(resource)}
                selection={bulkSelection} onSelectAll={() => toggleBulkGroup(bulkCatalogTargets(catalog).filter(target => target.projectId === project.id && ["resource","folder"].includes(target.kind)))} onDelete={setNavigationDelete} project={project} resources={projectResources} nodes={catalog.resourceTree ?? []} disabled={!connected} refresh={refreshCatalog} onJumpServer={bootstrap?.backendRuntime==="typescript"?()=>setJumpProject(project):undefined} onImport={() => { setImportHexhub(false); setImportProject(project); }} onAddResource={(parentId) => { setResourceKind("ssh"); setSshProject(project.id); setSshParent(parentId); setSshName(""); setSshDraft(emptySSH()); setServiceSettings(emptyServiceDraft()); setSshError(""); }} renderResource={(resource,nodeId) => {
                const terminalResourceRow=["local","ssh"].includes(resource.kind);
                const addToConversationDisabled=!sessionConnected || !!pendingOperation || selectedSession?.projectId!==resource.projectId || !mentionable.some(item=>item.id===resource.id);
                const addToConversationTitle=!selectedSession ? "请先打开一个对话" : selectedSession.projectId!==resource.projectId ? "请先打开此项目的对话" : "添加到对话";
                const live = resourceTerminals.filter(t => t.resourceId === resource.id && t.status !== "disconnected").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
                return <div key={resource.id} className="resource-nav-wrap" ref={resourceTerminalMenu === nodeId ? resourceMenuRef : undefined}><div className={`resource-nav-row ${terminalResourceRow?"with-terminal-actions":"with-resource-actions"}`} onContextMenu={event => {if (["local", "ssh"].includes(resource.kind)) {event.preventDefault(); event.stopPropagation(); if (connected) {setResourceTerminalMenu(null); setResourceConfigContext({resource, x:event.clientX, y:event.clientY});}}}}>
                  <button id={`resource-trigger-${nodeId}`} data-terminal-trigger={resource.id} className={`nav-row resource-row ${route.resourceId === resource.id || terminalOpen && terminalResource?.id === resource.id ? "active" : ""}`} onClick={() => { if (bulkMode) {if(resource.kind !== "local" && !resource.jumpServer)toggleBulkTarget({kind:"resource",id:resource.id,projectId:resource.projectId,name:resource.name}); return;} if (["local", "ssh"].includes(resource.kind)) { setResourceTerminalMenu(current => current === nodeId ? null : nodeId); void refreshCatalog().catch(handleFailure); } else navigate({ sessionId: route.sessionId, resourceId: resource.id }); }} aria-expanded={["local", "ssh"].includes(resource.kind) ? resourceTerminalMenu === nodeId : undefined} aria-current={route.resourceId === resource.id ? "page" : undefined}>
                    <ResourceIcon kind={resource.kind}/><span className="nav-row-text"><strong>{resource.name}</strong></span>{connected && live.some(terminal=>terminal.status==="ready"||terminal.status==="busy") && <span className="resource-indicator available resource-connection-indicator" role="img" aria-label="终端已连接" title="终端已连接"/>}{connectingResources.includes(resource.id) && <span className="resource-inline-status">连接中</span>}
                  </button>
                  {!isSpecialistTasks&&(resource.kind!=="grafana"||!!resource.settings?.credentialRef)&&<button type="button" className="resource-terminal-button resource-add-to-chat" aria-label={`添加到对话：${resource.name}`} title={addToConversationTitle} disabled={addToConversationDisabled} onClick={()=>addResourceToConversation(resource)}><Glyph name="chatAdd" size={15}/></button>}
                  {["local", "ssh"].includes(resource.kind) && <>
                    <button type="button" className="resource-terminal-button resource-terminal-quick" aria-label={`一键打开 ${resource.name} 的终端`} disabled={!connected || !persistentMode || !!pendingOperation || resource.status !== "available"} onClick={() => void openTerminalFromSidebar(resource.id)} title={connectingResources.includes(resource.id) ? "查看连接进度" : live.length ? "打开已有终端" : "创建并打开终端"}><Glyph name="terminal" size={15}/></button>
                    <button type="button" className="resource-terminal-button resource-terminal-manage" aria-label={`管理 ${resource.name} 的终端`} aria-expanded={resourceTerminalMenu === nodeId} disabled={!connected} onClick={() => { setResourceTerminalMenu(current => current === nodeId ? null : nodeId); void refreshCatalog().catch(handleFailure); }} title="管理终端"><Glyph name="more" size={16}/></button>
                  </>}
                </div>{resourceTerminalMenu === nodeId && <ResourceTerminalMenu anchor={resourceMenuRef} menuRef={resourcePopupRef} label={`${resource.name} 终端`}>
                  <div className="resource-terminal-heading"><div><strong title={resource.name}>{resource.name}</strong><small>终端管理</small></div><button type="button" onClick={() => { setResourceTerminalMenu(null); document.getElementById(`resource-trigger-${nodeId}`)?.focus(); }} aria-label="收起资源终端"><Glyph name="close" size={15}/></button></div>
                  <div className="resource-terminal-actions">
                    <button type="button" className="resource-open-terminal" aria-label={`打开 ${resource.name} 的终端`} disabled={!connected || !persistentMode || !!pendingOperation || resource.status !== "available"} onClick={() => void openTerminalFromSidebar(resource.id)}><Glyph name="terminal" size={17}/><span><strong>打开终端</strong><small>{connectingResources.includes(resource.id) ? "查看连接进度" : live.length ? "继续使用已有连接" : "连接此资源"}</small></span><Glyph name="arrow" size={15}/></button>
                    <button type="button" className="resource-new-terminal" aria-label={`为 ${resource.name} 新建终端`} disabled={!connected || !persistentMode || !!pendingOperation || connectingResources.includes(resource.id) || resource.status !== "available"} onClick={() => void openTerminalFor(resource.id, true)}><Glyph name="plus" size={17}/><span><strong>新建终端</strong><small>为此资源新增独立连接</small></span><Glyph name="arrow" size={15}/></button>
                  </div>
                  <div className="resource-terminal-list-heading"><span>在线终端</span><small>{live.length}</small></div>
                  <div className="resource-terminal-connections">{live.length ? live.map((t, i) => <div className="resource-terminal-item" key={t.id}><div><strong>终端 {i + 1}</strong><small title={t.sessionTitle || "独立连接"}>{t.sessionTitle || "独立连接"}</small></div><span className={`resource-terminal-state state-${t.status}`}><i/>{t.status === "busy" ? "执行中" : t.status === "connecting" ? "连接中" : t.status === "unknown" ? "待核查" : "空闲"}<small>{t.holder === "agent" ? "Lake" : "用户"}</small></span><button type="button" title={`关闭终端 ${i + 1}`} aria-label={`关闭 ${t.sessionTitle || "资源"} 的终端 ${i + 1}`} disabled={!!pendingOperation} onClick={() => void closeResourceTerminal(resource.id, t.id)}><Glyph name="close" size={14}/></button></div>) : <p className="resource-terminal-empty">暂无在线终端</p>}</div>
                  {live.some(t => t.status === "busy") && <p className="resource-terminal-note">关闭执行中的终端会中断当前命令。</p>}
                  <div className="resource-terminal-footer"><button type="button" className="resource-view-info" aria-label={resource.jumpServer ? `选择 ${resource.name} 的 JumpServer 登录账号` : `编辑 ${resource.name} 的终端配置`} disabled={!connected} onClick={() => {setResourceTerminalMenu(null); if(resource.jumpServer)setJumpAccount(resource);else setEditTerminalResource(resource);}}>{resource.jumpServer?"选择登录账号":"编辑配置"}</button><button type="button" className="resource-view-info" onClick={() => { setResourceTerminalMenu(null); navigate({sessionId, resourceId: resource.id}); }}><Glyph name="server" size={14}/>资源信息</button>{live.length > 1 && <button type="button" className="resource-terminal-close-all" disabled={!!pendingOperation} onClick={() => void closeResourceTerminal(resource.id)}>关闭全部</button>}{resource.kind !== "local" && !resource.jumpServer && <button type="button" className="resource-terminal-delete" disabled={!connected || !!pendingOperation} onClick={() => {setResourceTerminalMenu(null); setNavigationDelete({kind:"resource", id:resource.id, projectId:resource.projectId, name:resource.name});}}>删除资源</button>}</div>
                </ResourceTerminalMenu>}</div>;
              }}/>}
            </div>
          </div>;
        }) : <WelcomeSidebar disabled={!connected} onCreate={openProjectDialog}/>}
      </SidebarWorkspaceNavigation>

    </aside>

    {detachedConversation&&<WorkbenchIsland activity={headerSweep} conversation={workspaceHeading} terminal={sharedIsland?terminalHeading:null}
      terminalOpen={sharedIsland&&terminalOpen} pilotTone={pilotTone} sessionKey={selectedSession?.id}
      autoExpandKey={activeIslandQuestion?.key}
      expandedPanel={selectedSession?({close})=><LakeIslandDrawer
        title={(superHeaderIdentity&&!selectedSuperPilot?selectedRoleName:headerTitle)??selectedSession.title}
        sessionKey={selectedSession.id}
        projectName={projectList.find(project=>project.id===selectedSession.projectId)?.name}
        statusLabel={superHeaderPresentation?.label??sessionLabels[selectedSession.status]}
        tone={pilotTone}
        stage={selectedSuperPilot?lakeIsland.stage:undefined}
        pilot={!!selectedSuperPilot}
        showIcon={!isChatGroup}
        running={pilotHeaderActivity?.animated??(avatarActivity?.state==='running')}
        waiting={(superHeaderPresentation?.status??selectedSession.status)==='waiting_approval'}
        participants={pilotParticipants??[]}
        channels={islandChannels}
        agentStatuses={connected?specialistModel.agents:undefined}
        checkingExecutors={connected&&specialistModel.loading}
        inspectorAvailable={!!inspectorAvailable}
        inspectorOpen={inspectorOpen}
        stoppable={executionStoppable}
        stopping={stoppingTurn}
        question={activeIslandQuestion}
        questionCount={activeIslandQuestion?.isSpecialist?pilotConversation?.questions?.length:1}
        questionConnected={activeIslandQuestion?.isSpecialist?pilotWorkspaceConnected:sessionConnected}
        onAnswerQuestion={activeIslandQuestion?.isSpecialist?pilotWorkspace.refresh:refreshCurrent}
        onToggleInspector={()=>inspectorOpen?inspector.close():reopenInspector()}
        onStop={()=>void stopCurrentTurn()}
        onOpenSpecialist={roleId=>{const channel=pilotWorkspace.workspace?.channels?.find(row=>row.roleId===roleId);if(channel)openSpecialistTaskList(channel);}}
        onOpenApproval={selectedSuperPilot&&pilotActivityConnected?openIslandApproval:undefined}
        onConfigureSpecialist={typescriptBackend&&connected?channel=>openCodexConfiguration(channel.projectId,undefined,channel):undefined}
        onClose={close}
      />:undefined}/>}
    {(dockedConversation||specialistTaskPage)&&<div className={`workbench-conversation-surface${specialistTaskPage?" is-specialist-task-surface":""}`} aria-hidden="true"/>}
    <main className={`workspace${inspectorOpen?" has-session-inspector":""}${!selectedSession&&!selectedResource?" is-welcome":""}${sessionHeader?" has-floating-header":specialistTaskPage?" has-specialist-task-page":""}`} {...(!isWorkspacePage?attachmentDropEvents:{})}>
      {!detachedConversation&&(specialistTaskPage?<header className="specialist-mobile-heading"><button type="button" className="icon-button" aria-label="打开项目导航" onClick={()=>setMobileMenu(true)}><Glyph name="menu" size={21}/></button><span>专员任务</span></header>:workspaceHeading())}

      {!persistentMode && <div className="system-banner model-banner" role="status"><Glyph name="alert" size={18}/><span>服务端不支持持续终端。请核对服务端版本。</span></div>}
      {connectionWarning}
      {sessionId&&<NaturalMemoryNotice key={sessionId} notices={activeSnapshot?.naturalMemoryNotices||[]}/>}
      {activeSnapshot?.ai?.memoryStatus === "capture_gap" && <div className="system-banner model-banner" role="status"><Glyph name="alert" size={18}/><span>Lake Memory 的部分来源尚未完整采集；原始会话与操作记录保留，不影响任务完成。</span></div>}
      {activeSnapshot?.ai?.memoryStatus === "backlog_full" && <div className="system-banner model-banner" role="status"><Glyph name="alert" size={18}/><span>项目记忆待处理队列已满，本轮未自动学习。请在项目记忆中查看任务状态。</span>{selectedProjectId && <button onClick={() => {const project = projectList.find(item => item.id === selectedProjectId); if (project) setMemoryProject(project);}}>查看项目记忆</button>}</div>}

      {selectedResource ? <><ResourceDetail serviceEditing={bootstrap?.backendRuntime==='typescript'} resource={selectedResource}
        duties={dutyWorkspace&&supportsDuty(selectedResource)?<ResourceDuties workspace={dutyWorkspace} resourceId={selectedResource.id}
          onChannel={channel=>{taskListVisits.current.set(channel.sessionId,{duty:true,source:'all',query:'',scrollTop:0});openSpecialistTaskList(channel);}}/>:undefined}
        pilotSessionId={pilotWorkspace.workspace?.active&&pilotWorkspace.workspace.project.projectId===selectedResource.projectId?pilotWorkspace.workspace.project.routerSessionId:undefined} project={projectList.find(project => project.id === selectedResource.projectId)} sessions={catalog.sessions.filter(session => session.projectId === selectedResource.projectId)} selectedSession={selectedSession} terminalList={resourceTerminals} disabled={!connected || !!pendingOperation} onBack={() => navigate({ sessionId, resourceId: null })} onNewSession={() => openSessionDialog(selectedResource.projectId)} onSession={id => navigate({ sessionId: id, resourceId: null })} onEdit={() => selectedResource.jumpServer ? setJumpAccount(selectedResource) : setEditTerminalResource(selectedResource)} />
        </> : sessionId && selectedSession ? isPlansPage ? <SessionPlansPage key={sessionId} session={selectedSession} snapshot={activeSnapshot} error={visibleSessionError} disabled={!sessionConnected||turnActive||!!pendingOperation||modeSaving.has(sessionId)} onBack={returnToConversation} onRetry={()=>setSessionReload(value=>value+1)} onRevise={()=>{returnToConversation();requestAnimationFrame(()=>messageInputRef.current?.focus());}} onExecuted={async()=>{await refreshCurrent();returnToConversation();}}/> : <ConversationPane viewRef={attachInspectorView} conversationRef={attachConversation}
        backdrop={sessionHeader} pending={historyPending} instantEntrance={isChatGroup} specialistTasks={specialistTaskPage} assistantHome={showAssistantHome} inspector={inspectorView}
        content={<>
          {groupHistoryPending ? null : !activeSnapshot ? visibleSessionError ? <div className="timeline-empty"><div className="empty-icon"><Glyph name="refresh" size={24}/></div><h2>会话未能加载</h2><p>{visibleSessionError}</p><button className="button secondary" onClick={() => setSessionReload(value => value + 1)}><Glyph name="refresh" size={16}/>重新获取</button></div> : <div className="session-loading" aria-busy="true"/> : selectedSession.workspaceRole==='role'?<div className="timeline-list"><SpecialistChannel key={sessionId} snapshot={activeSnapshot} connected={sessionConnected}
            duty={specialistDuty} sources={specialistSources} initialFilters={taskListVisits.current.get(sessionId)} onTask={openSpecialistTask} onOpenSource={openSpecialistTaskSource}
            onTasks={updateRoleTasks} onActivity={updateRoleReplyActivity} onReady={updateRoleContentReady}/></div>: isSpecialistExecution ?
            <SpecialistTaskDetail key={JSON.stringify([sessionId,activeSnapshot.superagent?.task.taskId])} snapshot={activeSnapshot} worker={selectedSuperWorker}
             connected={sessionConnected&&!modeSaving.has(sessionId)} onBack={taskOwner?()=>openSpecialistTaskList(taskOwner):undefined}
             sources={specialistSources} onOpenSource={openSpecialistTaskSource}
             onContinue={isLegacyHistory?undefined:()=>void openProjectPilot(selectedSession.projectId,activeSnapshot.superagent?.task,activeSnapshot.superagent?.pilotSessionId)} onUpdated={()=>void refreshCurrent()}
             resultsFooter={detailDutyReport?<ConversationReadMarker session={sessionId} state={{cursor:detailDutyReport,seenCursor:''}}
               enabled={sessionConnected} onSeen={dutyRail.onReportSeen}/>:detailChannelRead&&detailResultRead?
               <ConversationReadMarker session={detailChannelRead.channel.sessionId} state={detailChannelRead.channel.messageRead} enabled={sessionConnected}/>:undefined}/> : (hasConversationItems||pilotTaskContinuation) ? <div className="timeline-list">
            {!hasConversationItems&&emptyConversation}
            {useConversationTranscript ? <AITranscript key={sessionId} windowGroupHistory={isChatGroup&&conversationResume.current.get(sessionId)?.following!==false}
              dutyWorkspace={dutyWorkspace} pilotWorkspace={selectedSuperPilot?pilotConversation:undefined} pilotConnected={pilotActivityConnected} pilotTaskDirectory={pilotTaskContinuation?{currentTaskId:pilotTaskReference?.taskId,error:pilotWorkspace.error,onContinue:selectPilotTask}:undefined} subscribeWorkerEvents={pilotWorkspace.subscribeWorkerEvents} presentedPilotReports={presentedReports} onPilotReportsPresented={selectedSuperPilot?onPilotReportsPresented:undefined} connected={!isLegacyHistory&&sessionConnected} superTask={selectedSuperWorker?.task} onSpecialist={author=>{const worker=pilotWorkspace.workspace?.workers.find(row=>row.id===author.workerId);const channel=pilotWorkspace.workspace?.channels?.find(row=>row.roleId===worker?.roleId);void api.superWorkspace(selectedSession.projectId).then(()=>refreshCatalog()).then(()=>navigate({sessionId:author.channelSessionId??channel?.sessionId??author.sessionId,resourceId:null})).catch(handleFailure);}} assistantIdentity={selectedSuperWorker?{name:selectedSuperWorker.roleName,roleId:selectedSuperWorker.roleId}:selectedSuperPilot?pilotIdentity:undefined} refresh={refreshCurrent} snapshot={activeSnapshot} mode={conversationMode} onOpenPlans={openPlans} onInspect={inspectConversation} onFollowLatest={jumpToLatest} onStopTurn={() => void stopCurrentTurn()} stopping={stoppingTurn} disabled={isLegacyHistory||!sessionConnected || modeSaving.has(sessionId)} renderAction={action => <TimelineNode entry={{ kind: "action", at: action.createdAt, id: action.id, item: action }} resourceMap={resourceMap} sessionTitle={selectedSession.title} disabled={isLegacyHistory||!sessionConnected || !!pendingOperation} pendingOperation={pendingOperation} terminals={conversationTerminals} onDecision={decide} onHandoff={handoffAction} persistentMode={persistentMode} onResource={resourceId => navigate({ sessionId, resourceId })}/>} /> : itemList.map(entry => <TimelineNode key={`${entry.kind}:${entry.id}`} entry={entry} resourceMap={resourceMap} sessionTitle={selectedSession.title} disabled={!sessionConnected || messageBlocked || !!pendingOperation} pendingOperation={pendingOperation} terminals={conversationTerminals} onDecision={decide} onHandoff={handoffAction} persistentMode={persistentMode} onResource={resourceId => navigate({ sessionId, resourceId })} />)}
            {!isChatGroup && selectedSession.status === "investigating" && !activeSnapshot.ai && <div className="timeline-item item-thinking" role="status" aria-live="polite"><span className="timeline-point"><Glyph name="spark" size={15}/></span><div className="timeline-content"><div className="thinking-line"><span className="thinking-dots" aria-hidden="true"><i/><i/><i/></span><span>正在处理…</span></div></div></div>}
          </div> : emptyConversation}
          {isPilotConversation&&activeSnapshot&&<ConversationReadMarker session={activeSnapshot.session.id} state={activeSnapshot.messageRead} enabled={sessionConnected&&!historyPending}/>}
        </>}
        dock={isLegacyHistory?<div className="pilot-history-notice"><span>历史记录只读，原操作与证据保留。</span><button type="button" className="button secondary" onClick={()=>void openProjectPilot(selectedSession.projectId)}>前往 Pilot 继续沟通<Glyph name="arrow" size={14}/></button></div>:!canCompose?null:<ConversationDock conversation={conversationRef} assistantHome={assistantHome} latestKey={`${sessionId}:${conversationMode}`} onLatest={isSpecialistTasks?undefined:jumpToLatest}>{activeSnapshot?.ai && <div className="composer-session-controls">{selectedSuperPilot&&(!detachedConversation||!activeIslandQuestion?.isSpecialist)&&<PilotSpecialistQuestions questions={pilotConversation?.questions} connected={pilotWorkspaceConnected} onAnswered={pilotWorkspace.refresh}/>}<AIControls snapshot={activeSnapshot} refresh={refreshCurrent} hideQuestion={detachedConversation&&!!activeIslandQuestion&&!activeIslandQuestion.isSpecialist} optionsOpen={agentOptionsOpen} onCloseOptions={() => setAgentOptionsOpen(false)} permissionsOpen={permissionsOpen&&activeSnapshot.session.workspaceRole!=="role"&&activeSnapshot.session.workspaceRole!=="worker"} permissionAnchor={permissionButtonRef} onClosePermissions={() => setPermissionsOpen(false)}/></div>}<PendingMessages key={sessionId} supplementRootTurnId={conversationMode==='conversation'?activeSnapshot?.ai?.rootTurnId:undefined} sessionId={sessionId} queue={activeSnapshot?.messageQueue ?? {paused:false,revision:0,lastError:"",items:[]}} disabled={!sessionConnected} active={turnActive} sendShortcut={sendShortcut} resourceIds={mentionedResourceIds} onUpdated={messageQueue => setSnapshot(current => current?.session.id===sessionId && messageQueue.revision>=(current.messageQueue?.revision ?? 0) ? {...current,messageQueue} : current)}/>{activeSnapshot?.conversationMode==='plan'&&<p className="plan-mode-hint" role="status">Plan 模式 · 只读调查与制定方案，确认计划后再执行。{activeSnapshot.sre?.enabled?'SRE 协作将在退出 Plan 模式后恢复。':''}</p>}<ConversationComposer onSubmit={sendMessage} sessionId={sessionId} dragging={attachmentDragOver}
          pinnedOpen={showAssistantHome||composerPinnedOpen} modelBrand={composerPreviewBrand} running={executionStoppable}
          beforeSurface={<>
            {!showAssistantHome&&groupStart}
            {groupSubmissionLabel&&<GroupDispatchThinking label={groupSubmissionLabel} animate={!submittingHere?.accepted}/>}
          </>}
          beforeInput={<>
          {dutyWorkspace&&selectedSuperPilot&&!isChatGroup&&!pilotTaskReference&&!pendingOperation&&conversationMode==='conversation'&&
            <DutyDraftAction key={sessionId} workspace={dutyWorkspace} draft={composerDraft}
              onSaved={()=>{clearSubmitted(sessionId,composerDraft);notify('已委托值守，可在专员的「值守」页查看。');}}/>}
          {pilotTaskReference&&!pilotTaskReference.sent&&<div className="composer-task-context" aria-live="polite"><PilotTaskReferenceChip task={pilotTaskReference} specialistTitle={dutyTitle} members={pilotTaskMembers} onClear={()=>selectPilotTask()}/></div>}
          {mention && <ComposerMentions rows={mentionRows} allOptions={allMentionOptions}
            index={mentionIndex} query={mention.query} category={mentionCategory} tree={mentionTreeView}
            onActive={setActiveMention} onCategory={changeMentionCategory}
            onSelect={selectMentionRow} loading={mentionExtensions.loading} error={mentionExtensions.error}
            onReload={mentionExtensions.reload} onClose={closeComposerMention} onFocusInput={focusMessageInput}
            onImport={()=>{
              const target=projectList.find(item=>item.id===selectedSession?.projectId);
              setMention(null);
              if(target){setImportHexhub(true);setImportProject(target);}
            }}/>}
          <ComposerAttachments key={sessionId} sessionId={sessionId} images={imageDraft} files={fileDraft} uploads={attachmentUploads??[]} disabled={!!pendingOperation}
            onRemoveFile={id=>{
              setFileDraft(files=>files.filter(file=>file.sourceId!==id));
              messageInputRef.current?.focus({preventScroll:true});
            }} onRemoveImage={id=>{
              setImageDraft(images=>images.filter(image=>image.id!==id));
              messageInputRef.current?.focus({preventScroll:true});
            }}/>
          {composerModelConfigured && imageDraft.length > 0 && !acceptsInlineImages && <p className="composer-image-hint" role="status">当前模型不接受图片输入，请切换模型或在模型设置中手动调整。</p>}</>}
          input={<ComposerTextInput key={sessionId} completion={composerCompletion} references={mentionRefs} renderReference={ref=><>{ref.kind==="role"?<RoleMentionAvatar id={ref.resourceId} name={ref.label.slice(1)} size={14}/>:ref.kind==="resource"?<ResourceIcon kind={resourceMap.get(ref.resourceId)?.jumpServer ? "jumpserver" : resourceMap.get(ref.resourceId)?.kind ?? "ssh"} size={13}/>:<Glyph name={ref.kind==="skill"?"book":"plug"} size={13}/>}<span>{ref.label.slice(1)}</span>{ref.kind!=="resource"&&<small>{ref.kind==="role"?"专员":ref.kind==="skill"?"Skill":"MCP"}</small>}</>} id="message-input" ref={messageInputRef} aria-label={"给 Lake 的消息"} role="combobox" aria-haspopup={mentionTreeView?"tree":"listbox"} aria-autocomplete={mention?"list":undefined} aria-expanded={!!mention} aria-controls={mention?"composer-mention-options":undefined} aria-activedescendant={activeMentionRow?mentionRowId(activeMentionRow):undefined} placeholder={queueMode ? "继续输入，稍后发送…" : activeSnapshot?.conversationMode === "plan" ? "描述目标或修改意见，Lake 会先制定计划…" : pendingApproval ? "可以继续讨论，操作由确认按钮单独处理" : pilotTaskReference ? "接着问这项任务…" : continuousPilot&&turnActive ? "继续发送新任务或补充要求…" : groupStartMembers.length ? "描述目标，或提及一位专员…" : showAssistantHome ? "输入你的问题…" : "想让 Lake 帮你做什么？"} value={messageDraft} onPaste={event => { const files = clipboardFiles(event.clipboardData); if (!files.length) return; event.preventDefault(); void attachFiles(files); }} onCaretMove={moveMentionCaret} onChange={(value,refs,caret)=>{setMessageDraft(value);setMentionRefs(refs);syncMention(value,caret);}} disabled={!sessionConnected || !!pendingOperation} onCompositionStart={() => messageComposition.current.start()} onCompositionEnd={() => messageComposition.current.end()} onBlur={() => { messageComposition.current = new CompositionGuard(); }} onKeyDown={event => {
            if (messageComposition.current.ignores(event.nativeEvent)) return;
            if (mention) {
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setMention(null); return; }
              const category=nextMentionCategory(mentionCategory,allMentionOptions,event);
              if(category!==null){event.preventDefault();changeMentionCategory(category);return;}
              if (!activeMentionRow) { if(event.key==="Enter")event.preventDefault(); return; }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                const nextIndex = (mentionIndex + step + mentionRows.length) % mentionRows.length;
                setActiveMention(mentionRows[nextIndex]!.key);
                return;
              }
              if ((event.key === "Enter" || event.key === "Tab") && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
                event.preventDefault();
                if (!event.repeat) selectMentionRow(activeMentionRow);
                return;
              }
            }
            if (isSendKey(event.nativeEvent, sendShortcut)) { event.preventDefault(); event.currentTarget.closest("form")?.requestSubmit(); }
          }}/>}
          toolbar={<>
          <input ref={attachmentInputRef} hidden type="file" multiple aria-label="选择附件" onChange={event=>{
            const input=event.currentTarget,files=Array.from(input.files??[]);
            input.value="";
            void attachFiles(files);
          }}/>
          <button type="button" className="image-attach-button composer-attach-button" disabled={!canAttach} title="添加任意文件或图片，也可拖入或粘贴文件" aria-label="添加附件" onClick={() => attachmentInputRef.current?.click()}>
            <Glyph name="paperclip" size={17}/>
          </button>
          {activeSnapshot?.ai && activeSnapshot.session.workspaceRole!=="role" && activeSnapshot.session.workspaceRole!=="worker" && <button type="button" ref={permissionButtonRef} className="composer-permission-button" aria-label="会话权限" title="会话权限" aria-haspopup="dialog" aria-expanded={permissionsOpen} onClick={() => setPermissionsOpen(current => !current)}>
            <Glyph name="shieldOutline" size={16}/>
          </button>}
          {activeSnapshot&&!pilotWorkspace.workspace?.active&&<LakePilotControl key={activeSnapshot.session.projectId} snapshot={activeSnapshot} onUpdated={refreshCurrent} disabled={!sessionConnected||turnActive} disabledReason={!sessionConnected?"连接恢复后可切换 Lake Pilot。":"本轮运行中，结束后可切换 Lake Pilot。"}/> }
          {pilotTaskReference?.sent&&<PilotTaskReferenceChip task={pilotTaskReference} specialistTitle={dutyTitle} members={pilotTaskMembers} compact onClear={()=>selectPilotTask()}/>}
          </>}
          status={<><div className="model-switch-wrap">
          <ComposerModelSelect key={sessionId}
            externalAgent={codexSettingsProject?{id:specialistModel.agentId,ready:!!specialistModel.agent?.assignmentReady,message:specialistModel.message,model:specialistModel.model,configurationOnly:!specialistComposer}:undefined}
            onExternalAgentSettings={()=>openCodexConfiguration(codexSettingsProject,undefined,selectedSuperChannel)}
            contextUsage={activeSnapshot?.ai?{view:{session:activeSnapshot.ai.session,context:activeSnapshot.ai.context,usage:activeSnapshot.ai.usage},model:{modelId:composerModel?.modelId},status:headerPilot?.status==='paused'?'idle':currentSessionStatus}:undefined}
            available={modelMenu} modelName={composerModelName} selection={composerModelSelection} configured={composerModelConfigured}
            open={modelMenuOpen} disabled={!!pendingOperation || savingModelHere || reasoningSaving.has(sessionId)}
            onOpenChange={open=>{if(open) void openModelMenu();else setModelMenuOpen(false);}}
            onSelect={model=>void switchModel(model)}
            onSettings={()=>{setModelMenuOpen(false);void openSettings();}}
            reasoning={activeSnapshot?.ai ? {
              session:sessionId,modelId:composerModel?.modelId,
              disabled:!sessionConnected || turnActive || !!pendingOperation || savingModelHere,
              disabledReason:!sessionConnected?"连接恢复后可调整思考级别。":turnActive?"本轮运行中，结束后可调整思考级别。":"正在保存设置，请稍后调整思考级别。",
              onSaving:(saving,savingSession=sessionId) => setReasoningSaving(current=>{const next=new Set(current);if(saving)next.add(savingSession);else next.delete(savingSession);return next;}),
            }:undefined}/>
        </div>{!specialistComposer&&activeSnapshot?.ai && <ContextUsage view={activeSnapshot.ai} model={composerModel ?? undefined} status={headerPilot?.status==='paused'?'idle':currentSessionStatus} compact presentation="warning"/>}</>}
          sendActions={<>
          {sendFeedback&&!groupSendFeedback&&<span className="composer-send-feedback" role="status">{sendFeedback}</span>}
          {executionStoppable && <button
            type="button"
            className="send-button stop-button"
            aria-label={stopPresentation.label}
            title={stopPresentation.title}
            aria-busy={stoppingTurn}
            disabled={stoppingTurn || !sessionConnected}
            onClick={event => void stopCurrentTurn(event.currentTarget)}
          ><Glyph name="stop" size={11}/></button>}
          {composerShowsSend && <ConversationSendButton sending={!!sendFeedback} ready={composerSendReady} glyph={composerSendGlyph}
            label={sendFeedback ?? (composerNeedsModel ? `发送前${modelActionLabel}` : currentAssignment?.blockedReason ? "配置 Codex" : currentAssignment ? "发送给 Codex" : queueMode ? "加入待发送队列" : "发送消息")}
            title={sendFeedback ?? (composerNeedsModel ? `先${modelActionLabel}，草稿会保留` : currentAssignment?.blockedReason ? currentAssignment.blockedReason : `${currentAssignment ? "发送给 Codex" : queueMode ? "加入待发送队列" : "发送消息"}（${sendShortcutLabel}）`)}
            disabled={!!sendFeedback || !sessionConnected || !!pendingOperation || !!attachmentUploads || reasoningSaving.has(sessionId) || savingModelHere || modeSaving.has(sessionId) || stoppingTurn || currentAssignment?.checking || ((composerModelConfigured || !!currentAssignment) && (!hasMessageDraft || (imageDraft.length > 0 && !acceptsInlineImages)))}
          />}
          </>}/></ConversationDock>}/> : <WelcomePage hasProjects={projectList.length>0} projectName={sidebarProject?.name} modelConfigured={modelConfigured} modelName={bootstrap?.modelName} disabled={!connected} onCreateProject={openProjectDialog} onNewSession={()=>openSessionDialog(sidebarProject?.id??projectList[0].id)} onModels={()=>void openSettings()}/>}
    </main>
    {workspaceConsole}
    {codexConfiguration&&!isWorkspacePage&&<CodexModelConfiguration key={`${codexConfiguration.projectId}:${codexConfiguration.channel?.roleId??''}`}
      {...codexConfiguration} projectName={projectList.find(project=>project.id===codexConfiguration.projectId)?.name??'当前项目'}
      onClose={()=>setCodexConfiguration(null)} onRoleChanged={()=>void pilotWorkspace.refresh()}/>}
    {terminalTabContext && <NavigationMenu title="终端" x={terminalTabContext.x} y={terminalTabContext.y} onClose={() => setTerminalTabContext(null)} actions={[
      {label: "打开终端", run: () => selectTerminalTab(terminalTabContext.terminal)},
      {label: "新建终端", disabled: !!pendingOperation || connectingResources.includes(terminalTabContext.terminal.resourceId), run: () => { void openTerminalFor(terminalTabContext.terminal.resourceId, true); }},
      {label: "关闭终端", disabled: !!pendingOperation, run: () => { void closeTerminalTab(terminalTabContext.terminal); }},
    ]}/>}
    <TerminalSidePanel open={terminalVisible} onClose={closeTerminalPanel} onOpen={() => { if (!commandBusy && currentTerminal?.holder === "user" && currentTerminal.status === "ready") terminalControlRef.current?.focus(); }}>{terminalDrawer}</TerminalSidePanel>
    {commandEditorOpen && <div className="modal-scrim"><section className="modal" role="dialog" aria-modal="true" aria-label="运行完整命令"><div className="modal-header"><h2>运行完整命令</h2><button type="button" className="icon-button" aria-label="关闭命令输入" onClick={() => setCommandEditorOpen(false)}><Glyph name="close"/></button></div><form className="command-form" onSubmit={reviewCommand}><label htmlFor="command-input">发送到 {resourceLabel(terminalResource)} 的命令</label><div className="command-input-row"><textarea ref={commandInputRef} id="command-input" rows={2} spellCheck={false} placeholder="输入单行命令，Enter 执行" value={commandDraft} onChange={event => { setCommandDraft(event.target.value); setCommandError(""); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} disabled={!terminalConnected || !persistentMode || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready" || commandBusy}/><button type="submit" className="button command-button" disabled={!commandDraft.trim() || !terminalConnected || !persistentMode || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready" || commandBusy}>执行<Glyph name="arrow" size={15}/></button></div>{commandError && <p className="form-error" role="alert">{commandError}</p>}<p>只读命令直接执行，变更命令需确认。运行交互程序时，可在上方终端输入按键。{currentTerminal?.holder !== "user" && currentTerminal?.status === "ready" ? "请先接管输入。" : ""}{currentTerminal?.status === "unknown" ? "执行结果不明，请先核查，避免重复提交。" : ""}</p></form></section></div>}
    {terminalContext && resourceTerminalSnapshot?.hostKeyTrust && <HostKeyTrust session={terminalContext.sessionId} prompt={resourceTerminalSnapshot.hostKeyTrust} disabled={!terminalConnected} refresh={refreshResourceTerminal}/>}
    {activeSnapshot?.hostKeyTrust && (!terminalContext || terminalContext.sessionId !== activeSnapshot.session.id) && <HostKeyTrust session={activeSnapshot.session.id} prompt={activeSnapshot.hostKeyTrust} disabled={!sessionConnected} refresh={refreshCurrent}/>}

    {!isWorkspacePage && noticeView}
    {editTerminalResource && (serviceResourceType(editTerminalResource)?<ServiceConfigEdit key={editTerminalResource.id} resource={editTerminalResource} connected={connected} onClose={() => setEditTerminalResource(null)} onSaved={terminalResourceSaved}/>:<TerminalConfigEdit key={editTerminalResource.id} resource={editTerminalResource} connected={connected} onClose={() => setEditTerminalResource(null)} onSaved={terminalResourceSaved}/>)}
    {resourceConfigContext && <NavigationMenu title={resourceConfigContext.resource.name} x={resourceConfigContext.x} y={resourceConfigContext.y} onClose={() => setResourceConfigContext(null)} actions={resourceConfigContext.resource.jumpServer ? [{label:"选择 JumpServer 登录账号",run:()=>setJumpAccount(resourceConfigContext.resource)}] : [{label:"编辑终端配置",run:()=>setEditTerminalResource(resourceConfigContext.resource)}, ...(resourceConfigContext.resource.kind !== "local" ? [{label:"删除资源",danger:true,run:()=>setNavigationDelete({kind:"resource" as const,id:resourceConfigContext.resource.id,projectId:resourceConfigContext.resource.projectId,name:resourceConfigContext.resource.name})}] : [])]}/>}
    {editSession && <SessionEdit key={editSession.id} session={editSession} connected={connected} onClose={() => setEditSession(null)} onSaved={sessionRenamed}/>}
    {deleteTarget && <div className="modal-scrim" onMouseDown={event => { if (event.target === event.currentTarget && !deleteBusy) setDeleteTarget(null); }}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-session-title"><div className="modal-header"><span className="modal-icon danger-icon"><Glyph name="trash" size={20}/></span><button className="icon-button" aria-label="关闭" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}><Glyph name="close"/></button></div><h2 id="delete-session-title">删除会话</h2><p className="modal-description">将删除会话「{deleteTarget.title}」的对话、专员结论、证据、审批和命令记录。此操作不可恢复。</p>{deleteError && <p className="form-error" role="alert">{deleteError}</p>}<div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}>取消</button><button type="button" className="button danger" onClick={() => void confirmDeleteSession()} disabled={deleteBusy || !connected}>{deleteBusy ? "正在删除…" : "删除会话"}</button></div></div></div>}
    {!isWorkspacePage && workspaceOverlays}
    {jumpProject && <JumpServerSettings key={jumpProject.id} project={jumpProject} refresh={refreshCatalog} onClose={()=>setJumpProject(null)}/>}
    {jumpAccount && <JumpServerAccounts key={jumpAccount.id} resource={jumpAccount} refresh={refreshCatalog} onClose={()=>setJumpAccount(null)}/>}
    {importProject && <ResourceImport project={importProject} hexhub={importHexhub} refresh={refreshCatalog} onClose={() => { setImportProject(null); setImportHexhub(false); }} onImported={notify}/>}
    {sshProject && <div className="modal-scrim"><div className="modal resource-create-dialog" role="dialog" aria-modal="true" aria-labelledby="ssh-title" onKeyDown={event => {
      if (event.key === "Escape" && !sshBusy) {event.stopPropagation();setSshProject(null);setSshParent(null);setSshDraft(emptySSH());setServiceSettings(emptyServiceDraft());}
      if (event.key === "Tab") {
        const fields=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')].filter(element=>element.tabIndex>=0 && element.getClientRects().length>0 && !element.closest('fieldset:disabled'));
        const first=fields[0],last=fields.at(-1);
        if (event.shiftKey && document.activeElement===first) {event.preventDefault();last?.focus();}
        if (!event.shiftKey && document.activeElement===last) {event.preventDefault();first?.focus();}
      }
    }}><div className="modal-header"><span className="modal-icon"><Glyph name="server" size={20}/></span><button className="icon-button" aria-label="关闭" disabled={sshBusy} onClick={() => { setSshProject(null); setSshParent(null); setSshDraft(emptySSH()); setServiceSettings(emptyServiceDraft()); }}><Glyph name="close"/></button></div><h2 id="ssh-title">新建资源</h2><p className="modal-description">添加主机、数据库、缓存、集群、网关或监控服务。{sshParent ? `资源会创建在「${sshParentName}」目录下。` : ""}</p><form onSubmit={createSsh}><label className="field-label">类型<AppSelect disabled={sshBusy} value={resourceKind} onChange={event => { const kind=event.target.value as ResourceInputType; setResourceKind(kind); setSshDraft(emptySSH()); setServiceSettings(emptyServiceDraft(kind)); setSshError(""); }}>{resourceTypeOptions.filter(([kind]) => kind !== "grafana" || bootstrap?.backendRuntime === "typescript").map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</AppSelect></label>
      <label className="field-label">资源名称<input disabled={sshBusy} required maxLength={120} value={sshName} onChange={event => setSshName(event.target.value)} autoFocus/></label>
{resourceKind === "ssh" ? <SSHResourceFields value={sshDraft} onChange={setSshDraft} disabled={sshBusy}/> : <ServiceResourceFields projectId={sshProject} key={resourceKind} type={resourceKind} nativeConnections={bootstrap?.backendRuntime==='typescript'} value={serviceSettings} onChange={setServiceSettings} disabled={sshBusy}/>}      {sshError && <p className="form-error" role="alert">{sshError}</p>}<div className="modal-actions"><button type="button" className="button secondary" onClick={() => { setSshProject(null); setSshParent(null); setSshDraft(emptySSH()); setServiceSettings(emptyServiceDraft()); }} disabled={sshBusy}>取消</button><button type="submit" className="button primary" disabled={sshBusy}>{sshBusy ? "正在添加…" : "添加资源"}</button></div>
    </form></div></div>}
    {dangerousAction && <div className="modal-scrim"><div className="modal command-confirm" role="dialog" aria-modal="true" aria-labelledby="danger-action-title"><div className="modal-header"><span className="modal-icon command-icon"><Glyph name="alert" size={20}/></span><button className="icon-button" aria-label="关闭" onClick={() => setDangerousAction(null)} disabled={!!pendingOperation}><Glyph name="close"/></button></div><h2 id="danger-action-title">再次确认危险操作</h2><p className="modal-description">{dangerousAction.riskReason}</p><div className="confirm-facts"><div><span>目标资源</span><strong>{resourceLabel(resourceMap.get(dangerousAction.resourceId))}</strong></div><div><span>可能的影响</span><strong>{dangerousAction.impact}</strong></div></div><pre className="confirm-command-text">{dangerousAction.command}</pre><label className="danger-confirm-field">请输入「{dangerConfirmation(resourceMap.get(dangerousAction.resourceId)?.name ?? "")}」确认目标<input autoFocus value={dangerText} onChange={event => setDangerText(event.target.value)} autoComplete="off"/></label><div className="modal-actions"><button className="button secondary" onClick={() => setDangerousAction(null)} disabled={!!pendingOperation}>返回核对</button><button className="button approval-button" onClick={() => void decide(dangerousAction.id, "approve", dangerText)} disabled={!!pendingOperation || !sessionConnected || dangerText !== dangerConfirmation(resourceMap.get(dangerousAction.resourceId)?.name ?? "")}>确认危险操作<Glyph name="arrow" size={16}/></button></div></div></div>}
    {confirmedCommand !== null && <div className="modal-scrim"><div className="modal command-confirm" role="dialog" aria-modal="true" aria-labelledby="confirm-command-title"><div className="modal-header"><span className="modal-icon command-icon"><Glyph name="terminal" size={20}/></span><button className="icon-button" aria-label="关闭" onClick={() => setConfirmedCommand(null)} disabled={commandBusy}><Glyph name="close"/></button></div><h2 id="confirm-command-title">{dangerStage ? "再次确认危险操作" : "核对变更命令"}</h2><p className="modal-description">{confirmedPolicy?.riskReason} 本次确认只适用于这一条命令。</p><div className="confirm-facts"><div><span>会话</span><strong>{terminalContext ? "资源终端" : selectedSession?.title}</strong></div><div><span>目标资源</span><strong>{resourceLabel(terminalResource)}</strong></div><div><span>发起者</span><strong>你</strong></div></div><div className="confirm-command-label">完整命令</div><pre className="confirm-command-text">{confirmedCommand}</pre>{dangerStage && <label className="danger-confirm-field">请输入「{dangerConfirmation(terminalResource?.name ?? "")}」确认目标<input autoFocus value={dangerText} onChange={event => setDangerText(event.target.value)} autoComplete="off"/></label>}<div className="modal-actions"><button className="button secondary" onClick={() => setConfirmedCommand(null)} disabled={commandBusy}>返回修改</button><button className="button primary" onClick={() => void runCommand(confirmedCommand, dangerStage ? dangerText : undefined)} disabled={commandBusy || !terminalConnected || !persistentMode || currentTerminal?.holder !== "user" || currentTerminal.status !== "ready" || (dangerStage && dangerText !== dangerConfirmation(terminalResource?.name ?? ""))}>{commandBusy ? "正在提交…" : confirmedPolicy?.risk === "dangerous" && !dangerStage ? "继续确认风险" : "确认并执行"}<Glyph name="arrow" size={16}/></button></div></div></div>}
  </WorkbenchShell></SpecialistAvatarProvider>;
}

function Brand({ large = false, icon = true }: { large?: boolean; icon?: boolean }) {
  return <div className={`brand ${large ? "brand-large" : ""}`}>{icon && <LakeLogo size={large ? 40 : 27} decorative/>}<strong>Lake</strong></div>;
}

function ResourceDetail({ duties, serviceEditing, resource, project, sessions, selectedSession, terminalList, disabled, onBack, onNewSession, onSession, onEdit,pilotSessionId }: {
  duties?:import('react').ReactNode; serviceEditing?:boolean; resource: Resource; project?: Project; sessions: WorkSession[]; selectedSession?: WorkSession;pilotSessionId?:string;
  terminalList: TerminalSession[]; disabled: boolean; onBack: () => void; onNewSession: () => void;
  onSession: (sessionId: string) => void; onEdit: () => void;
}) {
  if (resource.kind === "grafana") return <div className="resource-detail grafana-resource-detail">
    <GrafanaResourceRead key={resource.id + ":" + (resource.configurationRevision ?? 1)} resource={resource} disabled={disabled}/>
    {duties}
    <GrafanaResourceWebhook key={resource.id} resource={resource} disabled={disabled} onEdit={onEdit}/>
  </div>;
  const inScope = selectedSession?.projectId === resource.projectId;
  const available = resource.status === "available";
  const usingSessionIds = new Set(terminalList
    .filter(terminal => terminal.resourceId === resource.id && terminal.status !== "disconnected")
    .map(terminal => terminal.writerSessionId || terminal.sessionId));
  const usingSessions = sessions.filter(session => usingSessionIds.has(session.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const targetSession = sessions.find(session=>session.id===pilotSessionId) ?? usingSessions.find(session => session.id === selectedSession?.id) ?? usingSessions[0]
    ?? (inScope ? selectedSession : undefined);
  return <div className="resource-detail"><button className="back-link" onClick={onBack} disabled={!selectedSession}><Glyph name="arrow" size={15}/>返回工作台</button><div className="resource-hero"><div className="resource-hero-copy"><span className="section-overline">项目资源 <span className="overline-stroke"/></span><div className="resource-hero-title"><span className="resource-hero-icon"><Glyph name="server" size={30}/></span><div><h1>{resource.name}</h1><p>{project?.name ?? "项目"}中的{resourceTypeLabel(resource)}</p></div></div></div><div className={`resource-status-badge ${available ? "available" : "unavailable"}`}><span/>{available ? "可用" : "不可用"}</div></div>
    {duties}
    <div className="resource-detail-grid"><section className="detail-panel"><h2>资源信息</h2>{(["local","ssh"].includes(resource.kind)||serviceEditing&&serviceResourceType(resource)) && <button type="button" className="button secondary" disabled={disabled} onClick={onEdit}>{resource.jumpServer?"选择 JumpServer 登录账号":serviceResourceType(resource)?"编辑资源配置":"编辑终端配置"}</button>}<dl className="detail-list"><div><dt>名称</dt><dd>{resource.name}</dd></div><div><dt>资源标识</dt><dd className="machine-text">{resource.id}</dd></div><div><dt>类型</dt><dd>{resourceTypeLabel(resource)}</dd></div><div><dt>当前状态</dt><dd>{available ? "可用" : "不可用"}</dd></div>{resource.ssh && <div><dt>登录方式</dt><dd>{resource.ssh.authMethod === "password" ? "密码登录" : "密钥登录"}</dd></div>}</dl>{resource.description && <div className="resource-description"><strong>说明</strong><p>{resource.description}</p></div>}</section><section className="detail-panel action-panel"><h2>{pilotSessionId?"交给 Pilot":"在会话中使用"}</h2><p>{pilotSessionId?"向 Pilot 描述目标并引用此资源，它会安排专员处理。":"进入会话后向 Lake 描述问题，或引用此资源开始调查。"}</p>{targetSession && <div className="context-session"><Glyph name="chat" size={17}/><div><small>{usingSessionIds.has(targetSession.id) ? "正在使用此资源" : "当前会话"}</small><strong>{targetSession.title}</strong></div></div>}{targetSession && <button className="button primary wide" onClick={() => onSession(targetSession.id)}><Glyph name="chat" size={17}/>{usingSessionIds.has(targetSession.id) ? "进入使用中的会话" : pilotSessionId?"进入 Pilot":"进入当前会话"}<Glyph name="arrow" size={16}/></button>}<button className="button secondary wide" disabled={disabled} onClick={onNewSession}><Glyph name={pilotSessionId?"spark":"plus"} size={17}/>{pilotSessionId?"向 Pilot 提出任务":"新建会话"}</button></section></div>
    <section className="linked-sessions"><div className="linked-heading"><h2>{pilotSessionId?"关联执行":"使用中的会话"}</h2><span>{usingSessions.length} 条</span></div>{usingSessions.length ? usingSessions.map(session => <button className="linked-row" type="button" key={session.id} onClick={() => onSession(session.id)}><Glyph name="chat" size={16}/><span className="linked-row-text"><strong>{session.title}</strong><small>正在使用此资源</small></span><span className={`session-state state-${session.status}`}>{session.status === "investigating" && <ActivityIndicator/>}{sessionLabels[session.status]}</span><Glyph name="arrow" size={15}/></button>) : <p>暂无会话正在使用此资源。</p>}</section>
  </div>;
}

function TimelineNode({ entry, resourceMap, sessionTitle, disabled, pendingOperation, terminals, persistentMode, onDecision, onHandoff, onResource }: {
  entry: TimelineItem; resourceMap: Map<string, Resource>; sessionTitle: string;
  disabled: boolean; pendingOperation: string; terminals: TerminalSession[]; persistentMode: boolean;
  onDecision: (actionId: string, decision: "approve" | "reject") => void;
  onHandoff: (action: Action) => void; onResource: (resourceId: string) => void;
}) {
  const readyTerminal = entry.kind === "action" ? [...terminals].filter(terminal => terminal.resourceId === entry.item.resourceId && terminal.status === "ready" && (!entry.item.terminalId || terminal.id === entry.item.terminalId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  const agentReady = readyTerminal?.holder === "agent";
  const label = entry.kind === "message" ? (entry.item.role === "user" ? "" : entry.item.role === "assistant" ? "Lake" : "系统") : entry.kind === "specialist" ? "专员进度" : entry.item.risk === "readonly" ? entry.item.status === "pending" ? "等待终端交接" : "只读检查" : "待确认的操作";
  const glyph: GlyphName = entry.kind === "message" ? (entry.item.role === "assistant" ? "spark" : "chat") : entry.kind === "specialist" ? "layers" : "lock";
  return <article className={`timeline-item item-${entry.kind} ${entry.kind === "message" ? `message-${entry.item.role}` : ""}`}><span className="timeline-point"><Glyph name={glyph} size={15}/></span><div className="timeline-content"><div className="item-meta">{label && <strong>{label}</strong>}<time dateTime={entry.at} title={entry.at}>{dateLabel(entry.at)}</time></div>
    {entry.kind === "message" && <div className="message-text">{entry.item.role==="user"?<MessageText text={entry.item.text} mentions={entry.item.mentions} resources={[...resourceMap.values()]}/>:entry.item.text}</div>}
    {entry.kind === "specialist" && <div className="specialist-card"><div className="specialist-head"><div><strong>{specialistLabels[entry.item.name] ?? entry.item.name}</strong><p>{entry.item.task}</p></div><span className={`pill specialist-${entry.item.status}`}><span/>{entry.item.status === "working" ? "调查中" : entry.item.status === "completed" ? "已完成" : "未完成"}</span></div>{entry.item.summary && <details className="expand-detail"><DisclosureSummary>查看专员结论</DisclosureSummary><p>{entry.item.summary}</p></details>}{!entry.item.summary && <p className="specialist-awaiting">正在收集结果，更新会显示在这里。</p>}</div>}
    {entry.kind === "action" && <div className={`approval-card ${entry.item.status !== "pending" ? "approval-resolved" : ""}`}><div className="approval-head"><span className="approval-mark"><Glyph name="lock" size={19}/></span><div><strong>{entry.item.risk === "readonly" ? entry.item.status === "pending" ? "只读检查等待终端交接" : "只读检查" : entry.item.risk === "dangerous" ? "危险操作需要再次确认" : "变更操作需要你的确认"}</strong><p>{entry.item.riskReason}</p></div><span className={`pill action-${entry.item.status}`}>{entry.item.status === "pending" && entry.item.risk === "readonly" ? "等待交接" : actionLabels[entry.item.status]}</span></div><div className="approval-grid"><div><span>目标资源</span><button className="detail-link" onClick={() => onResource(entry.item.resourceId)}>{resourceLabel(resourceMap.get(entry.item.resourceId))}</button></div><div><span>所属会话</span><strong>{sessionTitle}</strong></div></div><div className="approval-section"><span>完整命令</span><pre>{entry.item.command}</pre></div><div className="approval-notes"><div><span>为什么执行</span><p>{entry.item.reason}</p></div><div><span>可能的影响</span><p>{entry.item.impact}</p></div><div><span>如何验证</span><p>{entry.item.verification}</p></div></div>{entry.item.status === "pending" ? <><div className={`approval-handoff ${agentReady ? "ready" : ""}`}><Glyph name={agentReady ? "check" : "terminal"} size={17}/><div><strong>{agentReady ? "目标终端已交给 Agent" : "执行前需交给 Agent 输入"}</strong><p>{agentReady ? entry.item.risk === "readonly" ? "只读检查自动执行，无需逐条确认。" : "请核对完整命令和影响，再确认本次操作。" : readyTerminal ? "此资源的持续终端由你持有。交接后，只读检查自动执行，变更仍需确认。" : "先为此资源打开持续终端，并交给 Agent 输入。"}</p></div>{!agentReady && <button className="button handoff-button" onClick={() => onHandoff(entry.item)} disabled={disabled || !!pendingOperation || !persistentMode}>{pendingOperation === `handoff:${entry.item.id}` ? "准备中…" : readyTerminal ? "交给 Agent 输入" : "创建控制台并交接"}</button>}</div><div className="approval-actions"><button className="button secondary" onClick={() => onDecision(entry.item.id, "reject")} disabled={disabled || !!pendingOperation}>{pendingOperation === entry.item.id ? "处理中…" : entry.item.risk === "readonly" ? "取消检查" : "拒绝操作"}</button>{entry.item.risk !== "readonly" && <button className="button approval-button" onClick={() => onDecision(entry.item.id, "approve")} disabled={disabled || !!pendingOperation || !agentReady || !persistentMode}>{pendingOperation === entry.item.id ? "处理中…" : entry.item.risk === "dangerous" ? "继续确认风险" : "确认本次变更"}<Glyph name="arrow" size={16}/></button>}</div></> : <div className="approval-result">{entry.item.exitCode !== null ? `执行退出码：${entry.item.exitCode}。` : ""}{entry.item.status === "unknown" ? "执行结果不明，请核查实际结果后再决定下一步。" : entry.item.status === "succeeded" ? "命令已执行；是否恢复仍需按上面的方式验证。" : `当前状态：${actionLabels[entry.item.status]}。`}</div>}</div>}
  </div></article>;
}

export default function App(){return <SessionInspectorProvider><AppContent/></SessionInspectorProvider>;}
