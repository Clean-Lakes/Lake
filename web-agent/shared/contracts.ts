import type {LakeAvatarName} from './specialist-avatars';
export type SSHConnection = { shell?: "sh" | "bash" | "zsh" | "fish"; host: string; port: number; username: string; authMethod?: "key" | "password"; identityFile?: string; credentialRef?: string };
export type SSHConnectionInput = SSHConnection & { password?: string; passphrase?: string; privateKey?: string };
export type JumpServerBinding = {
  id: string; projectId: string; revision: number; origin: string; orgId: string;
  userId: string; username: string; nodeId: string | null; nodeName: string;
  kokoHost: string; kokoPort: number; authMethod: "accessKey" | "bearer";
  lastSync: string | null; state: "ready" | "offline" | "denied"; assetCount: number;
};
export type JumpServerLogin = {
  origin: string; orgId: string; authMethod: "accessKey" | "bearer"; keyId?: string;
  secret: string; ca?: string; allowHttp?: boolean;
};
export type JumpServerPreview = { userId: string; username: string; nodes: {id: string; name: string}[] };
export type JumpServerMount = JumpServerLogin & {
  userId: string; nodeId: string | null; kokoHost: string; kokoPort: number; expectedRevision: number;
};
export type JumpServerEndpoint = Pick<JumpServerMount,"kokoHost"|"kokoPort"|"expectedRevision">;
export type JumpServerRef = { bindingId: string; assetId: string; endpointHash: string; accountId?: string; accountAlias?: string };
export type JumpServerAudit = {bindingId:string;userId:string;orgId:string;assetId:string;accountId:string;accountAlias:string;connectionTokenId:string};
export type SSHKeyDirectory = { directory: string; keys: { name: string; path: string }[] };

export type Project = {
  id: string;
  name: string;
  createdAt: string;
};

export type FirstProjectInput = {
  name: string;
  requestId: string;
  specialist?: {name: string; duties: string; avatarId: LakeAvatarName};
};
export type FirstProjectSetup = {
  project: Project;
  routerSessionId: string;
  specialist?: SpecialistChannelInfo;
};

export type LayeredMemoryActor = { kind: "pilot" | "worker"; projectId: string; roleId?: string; sessionId?: string };
export type LayeredMemoryScope = { key: string; kind: "user" | "project" | "role"; name: string; projectId?: string; roleId?: string };
export type LayeredMemorySettings = { useEnabled: boolean; extractionEnabled: boolean; revision: number };
export type LayeredMemoryEntry = { id: string; title: string; revision: number; contentHash: string; updatedAt: string;
  body?: string; available?: boolean; sources?: { id: string; kind: string; createdAt: string; taskId?: string; messageId?: string; evidenceState?: "accepted" | "failed" }[] };
export type LayeredMemoryView = {search?:{engine:string;error?:string;pendingDeletions:number}; scope: LayeredMemoryScope; settings: LayeredMemorySettings; items: LayeredMemoryEntry[];
  jobs: { id: string; state: string; createdAt: string; finishedAt?: string; error?: string; nativeExtraction?: boolean }[] };

export type MemoryKnowledgeKind = "preference" | "procedure" | "topology" | "configuration" | "incident_lesson";
export type MemoryTaskContext = {taskId?:string;workerId?:string;taskRevision?:number;goalRevision?:number;planRevision?:number;ledger?:{kind:string;id:string;stepId?:string;attemptId?:string;state?:string}[];truncated?:boolean};
export type MemorySource = {taskContext?:MemoryTaskContext;sourceId?:string; kind:string; sessionId?:string; turnId?:string; messageId?:string; evidenceId?:string; at?:string; observedAt?:string; assertedAt?:string; excerpt?:string; outcome?:string};
export type MemoryAccess = {key:string; revision:number; kind:"index"|"read"|"prepared"; category?:string; scope?:string; contentHash?:string; scopeSignature?:string; offsetLine?:number; byteOffset?:number; bytesRead?:number; at:string; observedAt?:string; historical?:boolean};
export type ProjectMemorySettings = {memorySchemaVersion?:number; projectId: string; useEnabled: boolean; extractionEnabled: boolean; epoch: number; revision: number; settingsRevision: number; publishedRevision: number };
export type ProjectMemoryEntry = {knowledgeKind?:MemoryKnowledgeKind; scopeKind?:"project"|"resources"; resourceIds?:string[]; resourceNames?:string[]; subject?:Record<string,unknown>; factKey?:string; alwaysReference?:boolean; eligibility?:string; reviewState?:string; observedAt?:string; assertedAt?:string; historical?:boolean; projectId: string; key: string; type: "user" | "feedback" | "project" | "reference"; description: string; body?: string; revision: number; projectRevision: number; verification: string; validUntil: string; expired: boolean; deletedAt: string; createdAt: string; updatedAt: string; sources?: MemorySource[] };
export type ProjectMemoryList = { settings: ProjectMemorySettings; items: ProjectMemoryEntry[]; total: number; projectRevision: number };
export type ProjectMemoryJob = {dispatchCount?:number;unknownAttempts?:number;knownTokens?:number; jobId: string; status: string; attempts: number; lastErrorCode: string; createdAt: string; updatedAt: string; usageJSON: string };

export type Resource = {
  jumpServer?: JumpServerRef;
  configurationRevision?: number;
  id: string;
  projectId: string;
  name: string;
  kind: "local" | "ssh" | "jumpserver" | "database" | "docker" | "redis" | "kubernetes" | "apisix" | "prometheus" | "victoriametrics" | "grafana";
  settings?: Record<string, unknown>;
  ssh?: SSHConnection;
  description: string;
  status: "available" | "unavailable";
};

export type WorkSession = {
	workspaceRole?: 'router'|'worker'|'role'|'legacy'|'conversation'|'group';
  id: string;
  projectId: string;
  title: string;
  status: "idle" | "investigating" | "waiting_approval" | "completed" | "failed";
  /** All resources currently in the session project; not a creation-time selection. */
  resourceIds: string[];
  createdAt: string;
  updatedAt: string;
  icon?: string;
  presentationRevision?: number;
  pinned?: boolean;
  navigationPosition?: number;
  navigationRevision?: number;
};


export type MessageMention = {kind: "resource" | "skill" | "mcp" | "role"; id: string; label: string; start: number; end: number; resourceKind?: Resource["kind"]};

export type SpecialistReplyAuthor = {kind:'specialist';name:string;roleId?:string;workerId:string;sessionId:string;taskId?:string;conversationId?:string;channelSessionId?:string;rootTurnId?:string;execution?:AgentBackendRef;avatarId?:LakeAvatarName;durationMs?:number};
export type ExternalSpecialistNotice = {
  roleId: string;
  roleName: string;
  avatarId?: LakeAvatarName;
  channelSessionId?: string;
  execution?: AgentBackendRef;
  resourceNames?: string[];
};
/** A message delivered through a scoped external channel. */
export type ExternalMessageOrigin = {
  kind:'mcp'|'web';
  connectionId?:string;
  connectionName?:string;
  threadId?:string;
  threadTitle?:string;
  clientMessageId?:string;
  specialistNotice?: ExternalSpecialistNotice;
};
/** Host snapshot at notification time. Live readings belong to this exact duty case. */
export type DutyNoticeCard = {
  dutyId: string;
  caseId: string;
  kind: 'triggered'|'recovered'|'failed';
  roleId: string;
  roleName: string;
  avatarId?: LakeAvatarName;
  execution?: AgentBackendRef;
  resourceName: string;
  title: string;
  instance?: string;
  startsAt: string;
  resolvedAt?: string;
  critical?: boolean;
  sshMetric?: import('./local-duty').SshDutyMetric;
  strict?: boolean;
  threshold?: number;
  value?: number;
  observedAt?: string;
};
export type Message = {
  /** Host-generated group notice, independent of the alert's untrusted title. */
  dutyNotice?: DutyNoticeCard['kind'];
  dutyCard?: DutyNoticeCard;
  codexActivity?:import('./codex-activity').CodexActivityItem[];
  specialistSteps?:import('./specialist-steps').SpecialistSteps;
  taskReference?: PilotTaskReference;
  /** Host-owned reply association; a later user message never owns this reply. */
  replyToMessageId?:string;
  conversation?: {id:string;sourceMessageId:string;kind:'reply'|'summary'|'notice';summaryRequested?:boolean};
  jointAcceptance?: {taskId:string;receiptId:string};
  jointReport?: {taskId:string;reportId:string;kind?:'summary'|'notice'};
  author?: SpecialistReplyAuthor;
  external?: ExternalMessageOrigin;
  dispatch?: {id:string;sourceMessageId:string;workerId:string;sessionId:string;taskId:string;roleId:string;roleName:string;channelSessionId:string;instruction:string;action:'create'|'followup'};
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  text: string;
  mentions?: MessageMention[];
  images?: AIImage[];
  files?: TextFileAttachment[];
  createdAt: string;
};

export type Specialist = {
  id: string;
  sessionId: string;
  name: string;
  task: string;
  status: "working" | "completed" | "failed";
  summary: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** Independent child tasks, supplied by the runtime rather than inferred from tool calls. */
import type {AgentBackendRef} from './external-agents';
export type AgentRole = "host" | "application" | "data" | "network" | "change" | "verify" | "plan" | "memory";
export type AgentRunStatus = "queued" | "running" | "waiting_approval" | "waiting_input" | "completed" | "failed" | "cancelled" | "interrupted" | "unknown";
export type AgentRun = {
  /** Native child execution remains owned by the canonical task Worker. */
  source?: "native_subagent" | "acp_subagent";
  execution?: AgentBackendRef;
  taskId?: string;
  workerId?: string;
  parentRunId?: string;
  childSessionId?: string;
  cards?: AICard[];
  liveTextId?: string; liveText?: string;
  activityPhase?: string; activityTool?: string; activityUpdatedAt?: string;
	sreTaskId?:string;
	sreRole?:SREAgentRole;
  automaticSurvey?: boolean;
  workflowStepId?: string;
  id: string;
  sessionId: string;
  rootTurnId?: string;
  role: AgentRole | string;
  name?: string;
  task: string;
  resourceIds: string[];
  status: AgentRunStatus;
  summary?: string;
  evidenceIds?: string[];
  toolCount?: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  /** Only the owning execution service can advertise individual cancellation. */
  canCancel?: boolean;
  pending?: AIApproval;
  question?: AIQuestionRequest;
  evidence?: AgentEvidence[];
  usage?: AIUsage;
  budgetSpent?: number;
};
export type AgentEvidence = {id: string; sessionId: string; runId: string; resourceId: string; resourceName?: string; assetRef?: string; title: string; excerpt: string; exitCode: number | null; collectedAt: string};

export type Evidence = {
  id: string;
  sessionId: string;
  specialistId: string | null;
  resourceId: string;
  title: string;
  command: string | null;
  excerpt: string;
  exitCode: number | null;
  collectedAt: string;
};

export type Action = {
  id: string;
  sessionId: string;
  resourceId: string;
  terminalId: string | null;
  contextVersion: number | null;
  command: string;
  risk: "readonly" | "write" | "dangerous";
  riskReason: string;
  reason: string;
  impact: string;
  verification: string;
  status: "pending" | "rejected" | "running" | "succeeded" | "failed" | "unknown";
  exitCode: number | null;
  createdAt: string;
  updatedAt: string;
};

export type TerminalSession = {
  jumpServerAudit?: JumpServerAudit;
  interactive?: boolean;
 writerSessionId?: string; ownerTitle?: string;
  generation: string; outputCapturedAt: string | null; cwd: string | null; shell: "sh" | "bash" | "zsh" | "fish";
  id: string;
  sessionId: string;
  resourceId: string;
  status: "connecting" | "ready" | "busy" | "disconnected" | "unknown";
  holder: "user" | "agent" | null;
  contextVersion: number;
  createdAt: string;
};

export type TerminalEntry = {
  stopRequestedAt?: string | null;
  status: "running" | "completed" | "unknown"; generation: string; cwd: string | null; startedAt: string | null; finishedAt: string | null; originSessionId: string | null;
  id: string;
  terminalId: string;
  actor: "user" | "agent";
  command: string;
  output: string;
  exitCode: number | null;
  createdAt: string;
};

export type Catalog = {
  projects: Project[];
  resources: Resource[];
  resourceTree?: ResourceTreeNode[];
  sessions: WorkSession[];
  terminals?: Array<TerminalSession & { sessionTitle?: string }>;
};

export type QueuedMessage = {supplementRootTurnId?:string; id: string; text: string; resourceIds: string[]; references?: Record<string,unknown>[]; mentions?: MessageMention[]; images: Pick<AIImage,"id" | "name" | "mimeType">[]; files: TextFileAttachment[]; createdAt: string};
export type MessageQueue = {pushSupported?:boolean; paused: boolean; revision: number; lastError: string; items: QueuedMessage[]};
export type QueueOperation = {operation:"pause" | "resume"; revision:number} | {operation:"remove" | "push"; revision:number; id:string} | {operation:"edit"; revision:number; id:string; text:string; resourceIds:string[]; references?:Record<string,unknown>[]; mentions?:MessageMention[]} | {operation:"reorder"; revision:number; ids:string[]};
export type SavedMessageReceipt = {message: Message; cursor: number};
export type SendMessageResult = {id?:string;pilotSessionId?:string;queued?: boolean; queuedMessageId?: string; messageQueue?: MessageQueue; messageReceipt?: SavedMessageReceipt};

export type ReplyTiming = {messageId:string;startedAt:string;finishedAt:string;status:"running" | "completed" | "cancelled" | "failed" | "interrupted"};

export type OperationReviewEvidence = {operationId: string; sessionId: string; taskId: string; at: string; summary: string; command: string};
export type OperationReview = {
  operationId: string; eligible: boolean; reason?: string; revision?: string;
  closureState?: "reconciled"; closureEligible?: boolean; effects?: "none" | "observed"; directory?: string; command?: string; evidence: OperationReviewEvidence[]; resolved?: boolean;
};
export type OperationReviewConfirmation = {revision: string; evidenceOperationId: string; note: string} & ({confirmNoWrite: true} | {confirmObservedEffects: true; reconcileRisk?:true});
export type OperatorEffectEvidence = {
  operationId:string; sessionId:string; taskId:string; at:string; directory:string; summary:string; output:string;
};
export type OperatorEffectReview = {
  operationId:string; eligible:boolean; reason?:string; revision?:string; command?:string; output?:string;
  executionStatus?:string; backgroundTaskId?:string; directories:string[]; evidence:OperatorEffectEvidence[];
  recorded?:boolean; closureEligible?:boolean; closureState?:"reconciled";
  judgment?:{effects:"none"|"observed";directory:string;evidenceOperationId:string;actualEffects:string;processDisposition:string;remainingWork:string;operatorName:string;note:string};
};
export type OperatorEffectConfirmation = {
  revision:string; directory:string; evidenceOperationId:string; effects:"none"|"observed";
  actualEffects:string; processDisposition:string; remainingWork:string; operatorName:string; note:string;
  confirmSourceRead:true; confirmAllEffectsKnown:true; confirmRemoteProcessesAccounted:true;
  reconcileRisk?:true;
};
export type HostCommandView = {id:string;operationId:string;operationState?: string;taskId:string;sessionId:string;generation:number;resourceId:string;command:string;output:string;exitCode:number|null;status:string;canStop:boolean;stopRequestedAt?:string;startedAt:string;finishedAt?:string};

export type ConversationReadState = {cursor:string;seenCursor:string};

export type WatchdogMode = 'off' | 'observe' | 'guide';
export type WatchdogFinding = {
  id: string;
  at: string;
  kind: 'stalled' | 'drift' | 'infrastructure' | 'uncertain';
  reason: string;
  evidence: string[];
  action: 'observed' | 'guided' | 'recovered' | 'skipped' | 'retry_queued';
  verdict?: string;
};
export type WatchdogView = {mode: WatchdogMode; findings: WatchdogFinding[]};

export type SessionSnapshot = {
 commandExecutions?:HostCommandView[];
 messageRead?:ConversationReadState;
 chatGroupRounds?:SpecialistConversation[];
 /** Accepted group inputs still awaiting or undergoing Pilot routing. */
 groupRoutingMessageIds?:string[];
 /** The coordinator's reply ended while this conversation still has live specialist work. */
 pilotWorkPending?:true;
	superagent?:{task:SuperTask;goal?:WorkGoal;roleId?:string;pilotSessionId?:string;execution?:import('./external-agents').AgentExecutionSummary;deliveredReplies?:Message[];watchdog?:WatchdogView};
 naturalMemoryNotices?:{changeId:string;scope:string;entryId:string;revision:number;batchId?:string}[];
  commandStopNotices?: CommandStopNotice[];
 conversationMode?: ConversationMode;
	sre?:SRESnapshot;
 replyTimings?:ReplyTiming[];
  messageQueue?: MessageQueue;
  /** Present when the conversation has its own model choice, even if it is now unavailable. */
  model?: SessionModelState;
 aiBinding?: {terminalId?: string; generation?: string};
  session: WorkSession;
  resources: Resource[];
  resourceTree?: ResourceTreeNode[];
  messages: Message[];
  specialists: Specialist[];
  evidence: Evidence[];
  actions: Action[];
  terminals: TerminalSession[];
  cursor: number;
  ai?: AIView;
  hostKeyTrust?: SSHHostKeyTrust | null;
};

export type CommandStopNotice = {entryId:string;terminalId:string;resourceId:string;resourceName:string;requestedAt:string;status:string;exitCode:number|null;finishedAt:string|null};

export type ResourceTreeNode = { id: string; projectId: string; parentId: string | null; kind: "folder" | "resource"; name: string; resourceId: string | null; position: number; builtin?: boolean; bindingId?: string };

export type SSHHostKeyTrust = { id: string; resourceId: string; host: string; port: number; algorithm: string; fingerprint: string; previousFingerprints: string[]; changed: boolean; scope: "lake" };

export type ExternalToolProgress = {total:number;running:number;failed:number};

export type SessionEvent = {
	conversationMode?: ConversationMode;
  conversationProgress?: true;
  /** The conversation snapshot now contains the confirmed dispatch result. */
  pilotRoutingResult?: true;
  pilotSummaryText?: {roundId:string;text:string};
  seq: number;
  sessionId: string;
  type: "session" | "message" | "specialist" | "evidence" | "action" | "terminal";
  createdAt: string;
  textUpdate?: {target:"card"|"agent";id:string;content:string;cardType?:string;at?:string;rootTurnId?:string;textId?:string;codexItem?:import('./codex-activity').CodexActivityItem;codexTaskId?:string;externalReply?:{id:string;content:string}};
  externalToolUpdate?: {id:string;taskId:string;rootTurnId:string;progress:ExternalToolProgress};
  specialistToolUpdate?: {id:string;title:string;at:string;status:'running'|'completed'|'failed';taskId:string;rootTurnId:string;stepId?:string};
  specialistSteps?:import('./specialist-steps').SpecialistSteps;
  specialistReplyPhase?:import('./specialist-steps').SpecialistReplyPhase;
};

export type TerminalHistory = {
  terminal: TerminalSession;
  entries: TerminalEntry[];
  output: string;
};

/** Interface-visible model configuration. The API key itself is never returned. */
export type ModelSettings = {
  source: "settings" | "environment" | "none";
  managedBy?: "magpie";
  magpie?: {name: string};
  configured: boolean;
  url: string;
  name: string;
  keyConfigured: boolean;
  protocol?: string;
  supportsImageInput?: boolean;
  supportsImageOutput?: boolean;
};

/** Result of the interface's "test connection" check. */
export type ModelTestResult = { ok: boolean; message: string };

/** Models the configured endpoint reports, for the composer's model switcher. */
export type ModelReasoningCapability = {levels: string[]; default?: string; source?: string};
export type ProviderModel = {id: string; name: string; displayName?: string; enabled: boolean; contextWindow?: number; maxOutputTokens?:number; supportsImageInput: boolean; supportsImageOutput: boolean; supportsNativeWebSearch?:boolean; supportsVideoInput?:boolean; supportsAudioInput?:boolean; supportsPdfInput?:boolean; imageInputMode?: "auto" | "on" | "off"; imageInputDetected?: boolean; reasoningCapability?: ModelReasoningCapability};
export type ModelProvider = {id: string; name: string; baseURL: string; protocol: string; enabled: boolean; keyConfigured: boolean; models: ProviderModel[]};
export type ProviderCatalog = {providers: ModelProvider[]; activeProviderId: string; activeModelId: string; savedProviderId?: string};
export type ProviderInput = Omit<ModelProvider,"id" | "keyConfigured"> & {apiKey?: string | null; selectIfUnconfigured?: boolean};
export type AvailableModelEntry = {providerId: string; providerName: string; modelId: string; name: string; displayName: string; contextWindow?: number};
export type ModelDisplayState = {modelConfigured: boolean; modelName: string | null; modelId?: string | null; modelSelection?: AvailableModelEntry | null; supportsImageInput?: boolean};
export type SessionModelState = ModelDisplayState & {revision: number};
export type SessionModelInput = {providerId: string; modelId: string} | {name: string};
export type AvailableModels = { models: string[]; contextLimits?: Record<string, number>; entries?: AvailableModelEntry[]; activeProviderId?: string; activeModelId?: string; source?: "magpie"; message?: string; imageInputCapabilities?: Record<string, boolean>; reasoningCapabilities?: Record<string, ModelReasoningCapability> };

export type ReasoningSettings = { modelId?: string; levels: string[]; default?: string; source?: string; effort: string };

export type ApiError = { error: string };

export type AICard = { id: string; type: string; title?: string; content?: string; data?: unknown; status: string; at: string };
export type ResourceImportRow = {index: number; name: string; kind: string; folder: string; error: string; host?: string; port?: number; username?: string; driver?: string; database?: string; endpoint?: string; authMethod?: string; hasCredential: boolean};
export type ResourceImportPreview = {planId: string; name: string; notice?: string; resources: ResourceImportRow[]};
export type TextFileAttachment = {sourceId: string; name: string; kind?: "file"; sizeBytes?: number; sha256?: string; mimeType?: string; preview?: "image"};
export type AIApproval = { id: string; call: { id: string; name: string; arguments: string }; target: string; risk: string; kind?: string; needsTerminal?: boolean; resourceId?: string; terminalId?: string; terminalVersion?: number; confirmation?: string; fingerprint: string; preview?: {before?: string; after?: string; resources?: ResourceImportRow[]} };
export type AIUsage = { input: number; output: number; total: number; known?: boolean; inputKnown?: boolean; outputKnown?: boolean; cachedInput?: number | null };
export type AIContextUsage = { window: number; windowSource?: string; modelId?: string; budget?: number; inputBudget?: number; maxOutput?: number; used: number; usedKnown?: boolean; estimated: boolean; estimatedUsed?: number; lastRequest?: AIUsage; lastRequestAt?: string };
export type AITodo = {content:string;status:"pending"|"in_progress"|"completed";priority?:"high"|"medium"|"low"};
export type AIQuestionOption = {label:string;description?:string;recommended?:boolean};
export type AIUserQuestion = {id:string;title:string;reason?:string;options?:Array<string|AIQuestionOption>;multi_select?:boolean};
export type PilotOperationCandidate = {id:string;title:string;tool:string;arguments:Record<string,unknown>;dependsOn?:string[];risk:string};
export type PilotDirection = {id:string;title:string;reason:string;recommended?:boolean;operations:PilotOperationCandidate[]};
export type PilotChoice = {sessionId:string;taskId:string;planRevisionId:string;stepId:string;attemptId:string;role:SREAgentRole;directions:PilotDirection[];singleDirectionReason?:string};
export type AIQuestionRequest = {id:string;questions:AIUserQuestion[];pilot?:PilotChoice;source?:{messageId:string;text:string}};
export type AIOperationOutcome = {id:string;tool:string;target:string;status:string;handle?:string;result?:string;startedAt:string};
export type ConversationMode = "default" | "plan";
export type ConversationModeUpdate = {mode:ConversationMode;cursor:number};
export type ProposedPlan = {id:string;content:string;at:string};
export type ExternalWorkWatch={adapter:string;operationId:string;handle:string;state:string;lastObservedAt?:string};
export type WorkAttemptView = {id:string; status:string; createdAt:string};
export type WorkGoal={userText?:string;id:string;sessionId:string;originRootTurnId:string;title:string;status:string;revision:number;items:{id:string;title:string;status:string;reason?:string;attempts?:WorkAttemptView[];watch?:ExternalWorkWatch}[]|null;modelRounds:number;roundLimit?:number;deadlineAt:string;updatedAt:string;summary?:string};
export type AIView = {replyTimings?:ReplyTiming[];sourceMessageIds?:string[];replyStatus?:string;workGoals?:WorkGoal[]; specialistSteps?:import('./specialist-steps').SpecialistSteps; specialistReplyPhase?:import('./specialist-steps').SpecialistReplyPhase; proposedPlan?: ProposedPlan; operationOutcomes?: AIOperationOutcome[]; todos?: AITodo[]; question?: AIQuestionRequest; session: string; status: string; cards: AICard[]; agentRuns?: AgentRun[]; rootTurnId?: string; delegatedUsage?: AIUsage; pending?: AIApproval; pendingApprovals?: AIApproval[]; usage: AIUsage; context?: AIContextUsage; profile: string; summary?: string; memoryStatus?: string; memoryAccess?: MemoryAccess[]; turns: number; cardsOffset: number; totalCards: number; startedAt?: string; turnStartedAt?: string; turnFinishedAt?: string };
export type AIPreset = { id: string; title: string; content: string };

export type AIImage = { id: string; mimeType: string; base64: string; sizeBytes: number; width: number; height: number; name?: string; url?: string };

export type WorkflowStep = {id:string; role:"host"|"application"|"data"; task:string; resourceIds:string[]};
export type WorkflowTemplate = {id:string; projectId:string; name:string; goal:string; steps:WorkflowStep[]; version:number; createdAt:string; updatedAt:string};
export type WorkflowInput = Pick<WorkflowTemplate,"name"|"goal"|"steps"> & {version?:number};
export type WorkflowRun = {id:string; workflowId:string|null; projectId:string; sessionId:string; template:WorkflowTemplate; status:"running"|"completed"|"failed"|"cancelled"|"interrupted"; error:string; createdAt:string; finishedAt:string|null; agentRuns?:AgentRun[]; waitingApproval?:boolean};
export type WorkflowCatalog = {templates:WorkflowTemplate[]; runs:WorkflowRun[]};

export type NavigationTrashItem = {kind:"project" | "resource" | "folder";id:string;projectId:string;name:string;projectName:string;deletedAt:string};

export interface MCPServerConfig {id:string;name:string;transport:"http"|"sse"|"stdio";enabled:boolean;url:string;command:string;args:string[];headersConfigured:boolean;envConfigured:boolean;timeoutMs?:number;protocolVersion?:string;workObserver?:string}
export interface MCPToolInfo {name:string;description:string;inputSchema:unknown}
export interface MCPToolCatalog {serverId:string;serverName:string;tools:MCPToolInfo[];count:number}
export interface SkillConfig {name:string;description:string;path:string;source:string;enabled:boolean;managed:boolean}
export interface SkillCatalog {skills:SkillConfig[];roots:string[];defaultRoot:string}

/** Fixed product roles; legacy AgentRole remains compatible. */
export type SREAgentRole = 'coordinator'|'investigator'|'executor'|'verifier';
export type SREAction = {tool:string;arguments:Record<string,unknown>;reason?:string;impact?:string;rollback?:string;stopCondition?:string};
export type SRECheck = {id:string;description:string;kind:'number_threshold'|'boolean_probe'|'manual_attestation';resourceId?:string;probe?:SREAction;path?:string;operator?:string;expected?:unknown;unit?:string;windowSeconds?:number;minSamples?:number};
export type SREPlanStep = {assignmentId?:string;id:string;role:SREAgentRole;kind:'observe'|'analyze'|'act'|'verify'|'summarize';description:string;capability?:string;dependsOn:string[];resourceIds:string[];completionChecks:string[];action?:SREAction};
export type SREPlanRevision = {collaborationVersion?:number;id:string;taskId:string;version:number;goal:string;taskType:'query'|'investigation'|'recovery'|'change';scope:string[];steps:SREPlanStep[];acceptance:SRECheck[];changeReason:string;createdAt:string};
export type SREOperation = {evidenceIds?:string[];risk?:string;resolutionNote?:string;resolvedBy?:string;resolvedAt?:string;id:string;call:{id:string;name:string;arguments:string};digest:string;resourceId:string;status:string;preparedAt:string;dispatchedAt?:string;finishedAt?:string;approvalId?:string;result?:string};
export type SRERoleReport = {schemaVersion:number;summary:string;facts:{statement:string;evidenceIds:string[]}[];hypotheses:string[];unknowns:string[];nextChecks:string[]};
export type PilotReadRecovery = {failedOperationId:string;replacementOperationIds:string[];reason:string;createdAt:string};
export type SREStepAttempt = {completionRepair?:{roleRunId:string;maxRounds:number;originalRemainingRounds:number;startedAt:string};readRecoveries?:PilotReadRecovery[];reusedFromAttemptId?:string;report?:SRERoleReport;id:string;planRunId:string;stepId:string;roleRunId:string;status:string;evidence:AgentEvidence[];operations:SREOperation[];result?:string;startedAt:string;finishedAt?:string};
export type SREPlanRun = {id:string;taskId:string;planRevisionId:string;profileVersion:number;status:string;resumeOfRunId?:string;startedAt:string;finishedAt?:string};
export type SRETranscriptEntry = {toRoleId?:SREAgentRole;evidenceIds?:string[];source?:string;id:string;sessionId:string;taskId:string;roleId:SREAgentRole;roleRunId:string;kind:string;body:string;revision:number;sequence:number;planVersion?:number;attemptId?:string;createdAt:string};
export type SRECheckResult = {checkId:string;status:string;reason:string;evidenceIds:string[];samples:number;value?:unknown;attestedBy?:string;checkedAt:string};
export type SREVerificationResult = {reviewSummary?:string;id:string;taskId:string;planRunId:string;checks:SRECheckResult[];verdict:string;checkedAt:string};
export type PilotSelection = {level:'step'|'direction'|'command'|'cancel';directionId?:string;operationIds?:string[]};
export type PilotDirectionBatch = {id:string;decisionId:string;directionId:string;operations:PilotOperationCandidate[];createdAt:string};
export type PilotTaskPolicy = {directionBatches?:PilotDirectionBatch[];autoAdvance:boolean;settingsRevision:number;decisions?:{requestId:string;planRevisionId:string;stepId:string;attemptId:string;direction?:PilotDirection;selection:PilotSelection;fingerprints?:string[];operations?:PilotOperationCandidate[];createdAt:string}[]};
export type SRETask = {pilot?:PilotTaskPolicy;id:string;sessionId:string;projectId:string;requestId:string;goal:string;scope:string[];mode:'assist'|'plan_only';status:string;outcome:string;recoveryStatus:string;rootCauseStatus:string;profileId:string;profileVersion:number;revision:number;tokenBudget:number;budgetPolicy?:string;budgetSpent:number;usage:AIUsage;plans:SREPlanRevision[];runs:SREPlanRun[];attempts:SREStepAttempt[];messages:SRETranscriptEntry[];verifications:SREVerificationResult[];error?:string;createdAt:string;updatedAt:string};
export type PilotSettings = {enabled:boolean;autoAdvance:boolean;revision:number};
export type SuperTaskState = 'queued'|'running'|'waiting_external'|'waiting_user'|'paused'|'blocked'|'completed'|'failed'|'cancelled';
export type SuperTaskAcceptance = 'not_evaluated'|'insufficient'|'pass'|'fail';
export type TaskParticipant = {
  workerId: string; sessionId: string; roleId: string; roleName: string;
  state: SuperTaskState; contributed: boolean;
};
export type TaskCollaboration = {
  participants: TaskParticipant[]; state: SuperTaskState; acceptanceState: SuperTaskAcceptance; acceptanceId?: string; reportId?: string;
};
export type SuperTask = {taskId:string;executionGoalId?:string;collaboration?:TaskCollaboration;sessionId:string;projectId?:string;title:string;state:SuperTaskState;acceptanceState:SuperTaskAcceptance;reportedOutcome?:'completed'|'partial';revision:number;originRootTurnId:string;deadlineAt:string;updatedAt?:string;reason?:string;summary?:string;resources?:{runtime:string;assetRef?:string;terminalId?:string}[]};
export type PilotTaskReference = Pick<SuperTask,'taskId'|'title'>;
export type SuperProject = {projectId:string;routerSessionId:string;version:number};
export type SuperWorkerActivity = {dutyProgress?:{done:number;total:number};phase:'queued'|'thinking'|'tool'|'waiting_approval'|'waiting_input'|'waiting_external';label:string;toolName?:string;updatedAt:string;sourceMessageId?:string;sourceSessionId?:string;approvalId?:string};
export type SuperWorker = {id:string;createdAt?:string;roleId:string;roleName:string;avatarId?:LakeAvatarName;sessionId:string;task:SuperTask;assignmentState:string;parentWorkerId?:string;sourceExternal?:boolean;sourceSessionId?:string;pilotSessionId?:string;pilotSourceMessageId?:string;activity?:SuperWorkerActivity;pilotReport?:{messageId:string;executionSettled:boolean};execution?:import('./external-agents').AgentExecutionSummary;localDuty?:true;dutyReport?:{messageId:string;seen:boolean}};
export type SpecialistChannelInfo = {avatarId?:import('./specialist-avatars').LakeAvatarName;execution?:AgentBackendRef;messageRead?:ConversationReadState;id:string;projectId:string;roleId:string;roleName:string;duties?:string;roleRevision?:number;sessionId:string;revision:number;createdAt:string;needsConfirmation?:boolean;running?:boolean;preparing?:boolean;completionCursor?:string;seenCompletionCursor?:string};
export type SpecialistChannelEntry = {id:string;sourceSessionId:string;taskId?:string;workerId?:string;createdAt:string;message?:Message;card?:AICard;reply?:{turnId:string;state:'working'|'settled'}};
export type SpecialistChannelPage = {replyPresentation?:'invocation';channel:SpecialistChannelInfo;entries:SpecialistChannelEntry[];nextCursor:string;workers:SuperWorker[];active:SessionSnapshot[];routing:boolean;queued:number};
export type SpecialistConversationMember = {
  id:string;roleId:string;roleName:string;sessionId:string;channelSessionId:string;
  execution?:AgentBackendRef;avatarId?:LakeAvatarName;
  state:'queued'|'running'|'replied'|'failed'|'timed_out'|'cancelled'|'interrupted';
  replyMessageId?:string;reason?:string;
};
export type SpecialistConversation = {
  id:string;projectId:string;sessionId:string;sourceMessageId:string;title:string;
  kind?:'task-summary'|'group';
  state:'queued'|'running'|'summarizing'|'completed'|'cancelled'|'interrupted'|'failed';
  createdAt:string;deadlineAt:string;members:SpecialistConversationMember[];summaryMessageId?:string;summaryRequested?:boolean;
  summary?: {id:string;taskId?:string;preview?:{seq:number;text:string}};
};
export type ChatGroupMember = {roleId:string;roleName:string;duties?:string;avatarId?:LakeAvatarName;unavailable?:boolean};
export type ChatGroup = {
  sessionId:string;
  projectId:string;
  title:string;
  description?:string;
  revision?:number;
  members:ChatGroupMember[];
  updatedAt:string;
  cursor?:number;
  latest?:{text:string;author?:string;duty?:{kind:DutyNoticeCard['kind']|'report';dutyId?:string;caseId?:string;taskId?:string;roleId?:string}};
};
export type BrowserGroupAccessState = {enabled:boolean;available:boolean;inviteUrl?:string};
export type BrowserGroupReply = {
  id?:string;
  createdAt?:string;
  author:string;
  text:string;
  specialist?:{roleId?:string;avatarId?:LakeAvatarName;agent?:import('./external-agents').StoredExternalAgentId|'native';memberId?:string};
  conversation?:Omit<NonNullable<Message['conversation']>,'sourceMessageId'>;
  durationMs?:number;
  codexActivity?:Message['codexActivity'];
};
export type BrowserGroupRound = Pick<SpecialistConversation,'id'|'state'|'createdAt'|'deadlineAt'|'summaryRequested'|'summaryMessageId'> & {
  members:Pick<SpecialistConversationMember,'id'|'roleId'|'roleName'|'avatarId'|'state'>[];
};
export type BrowserGroupProcess = Pick<AIView,'status'|'cards'|'rootTurnId'|'turnStartedAt'|'turnFinishedAt'>;
export type BrowserGroupWorker = Pick<SuperWorker,'id'|'roleId'|'roleName'|'avatarId'|'assignmentState'|'pilotReport'|'execution'> & {
  task:Pick<SuperTask,'title'|'state'|'revision'|'deadlineAt'|'updatedAt'>;
  activity?:Omit<SuperWorkerActivity,'sourceSessionId'|'sourceMessageId'>;
  process?:BrowserGroupProcess;
};
export type BrowserGroupTurn = {
  id:string;
  text:string;
  createdAt:string;
  state:'pending'|'waiting_approval'|'answered'|'failed';
  replies:BrowserGroupReply[];
  timing?:Omit<ReplyTiming,'messageId'>;
  rounds?:BrowserGroupRound[];
  pilot?:BrowserGroupProcess;
  workers?:BrowserGroupWorker[];
};
export type BrowserGroupChat = {
  threadId:string;
  title:string;
  members:string[];
  roster?:Pick<ChatGroupMember,'roleId'|'roleName'|'avatarId'>[];
  turns:BrowserGroupTurn[];
  nextCursor?:string;
};
export type SpecialistQuestion = {author:SpecialistReplyAuthor;taskTitle:string;request:AIQuestionRequest;pilotSessionId?:string};
export type SuperWorkspace = {pilotMessageRead?:ConversationReadState;active:boolean;project:SuperProject;workers:SuperWorker[];questions?:SpecialistQuestion[];channels?:SpecialistChannelInfo[];conversations?:SpecialistConversation[];chatGroups?:ChatGroup[];cursor?:number};
export type GatewayTokenView = {id:string;name:string;roles?:string[];createdAt:string};
export type GatewayCommand = {program:string;script?:string;home:string;data?:string};
export type GatewayRouting = {mode:'pilot'} | {mode:'specialist';roleId:string};
export type GatewayConnection = {id:string;name:string;projectId:string;enabled:boolean;routing:GatewayRouting;createdAt:string;updatedAt:string;lastReceivedAt?:string};
export type GatewayConnections = {connections:GatewayConnection[];command:GatewayCommand;projects:{id:string;name:string}[];specialists:GatewaySpecialistRef[];legacyTokens:GatewayTokenView[];eventSources?:LakeEventSource[]};
export type LakeEventSource = {
  id: string;
  kind: 'grafana';
  name: string;
  projectId: string;
  enabled: boolean;
  revision: number;
  webhookUrl: string;
  lastReceivedAt?: string;
  contactPoint?: GrafanaWebhookContactPoint;
  injectionPending?: boolean;
  localReceiverReady?: boolean;
};
export type GrafanaWebhookContactPoint = {uid: string; name: string; receiverBase: string; localReceiver?: true; updatedAt: string};
export type GrafanaWebhookInjectionInput = {revision: number};
export type LakeEventSourceUpdate =
  | {expectedRevision: number; enabled: boolean}
  | {expectedRevision: number; rotateCredential: true};
export type LakeEventSourceResult = {source: LakeEventSource; token?: string};
export type GrafanaDelivery = {
  id: string;
  receivedAt: string;
  status: 'firing' | 'resolved';
  title: string;
  alertCount: number;
  truncatedAlerts?: number;
};
export type GrafanaDeliveryPage = {deliveries: GrafanaDelivery[]; nextCursor?: string};
export type GrafanaDeliveryDetail = GrafanaDelivery & {payload: Record<string, unknown>};
export type GrafanaReadInput =
  | {operation:'duty-rules'}
  | {operation:'folders'|'dashboards';search?:string;page?:number}
  | {operation:'dashboard';uid:string}
  | {operation:'datasources'|'rules'|'alerts'}
  | {operation:'metrics'|'logs';datasourceUid:string;expression:string;start:number;end:number};
export type GrafanaReadResult =
  | {operation:'duty-rules';items:import('./local-duty').DutyRule[]}
  | {operation:'folders'|'dashboards';items:{uid:string;title:string;folderTitle:string}[];nextPage?:number}
  | {operation:'datasources';items:{uid:string;name:string;type:string}[]}
  | {operation:'dashboard'|'rules'|'alerts'|'metrics'|'logs';data:unknown};
export type GatewayMessageInput = {text:string;threadId:string;threadTitle?:string;clientMessageId:string;replyTo?:string};
export type GatewayMessage = GatewayInstructionStatus & {text:string;createdAt:string;connectionId:string;threadId:string;threadTitle?:string;replyTo?:string};
export type GatewayMessagePage = {messages:GatewayMessage[];nextCursor?:string};
export type GatewaySpecialistRef = {roleId:string;roleKey:string;name:string;duties:string;projectId:string;sessionId:string;revision:number;execution?:AgentBackendRef};
export type GatewayInstructionTask = {taskId:string;title:string;state:string;goalState:string;sessionId?:string;roleId?:string;roleName?:string;waitingApproval?:boolean;waitingInput?:boolean;activity?:SuperWorkerActivity;summary?:string};
export type GatewayInstructionStatus = {
  instructionId:string;eventId:string;sessionId:string;roleId?:string;roleName?:string;projectId:string;
  state:'routing'|'routed'|'running'|'waiting_approval'|'waiting_input'|'replied'|'failed'|'blocked'|'stopped';
  disposition:'pending'|'routed'|'blocked'|'stopped';
  tasks:GatewayInstructionTask[];
  conversations?:SpecialistConversation[];
  replies:{text:string;taskId?:string;conversationId?:string;roleName?:string;createdAt:string;from:'specialist'|'pilot';
    specialist?:BrowserGroupReply['specialist'];durationMs?:number;webMessage?:Pick<BrowserGroupReply,'id'|'conversation'>}[];
  error?:string;
};
export type SRESnapshot = {featureVersion:number;enabled:boolean;tasks:SRETask[];pilot?:PilotSettings};
