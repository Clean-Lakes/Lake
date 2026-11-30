import type { ToolEntry, ToolExecutionContext } from "./sdk";
import type { ExecutionPort, FileSystemPort, HttpClientPort, PermissionRuleset } from "./sdk";
import type {WorkerContextUsage} from '../../web-agent/shared/external-agents';
import type { LayeredMemoryActor, SessionEvent } from "../../web-agent/shared/contracts";
import type {AgentBackendRef,ExternalExecutionConfiguration} from './acp/types';

/** Host-issued child attribution; never accepted from model arguments. */
export type HostToolContext = ToolExecutionContext & {
  lakeSubagent?: { id: string; sessionId: string; toolCallId: string;agentType?:string };
  lakeExternal?: {externalRunId:string;externalSessionId?:string};
};

export type HostProfile = {
  version: string;
  runtimeMode?:"build"|"plan";
  systemPrompt: string;
  tools: ToolEntry[];
  allowlist: string[];
  subagents?: boolean;
  wrapHTTP?: (http: HttpClientPort) => HttpClientPort;
  wrapFilesystem?: (filesystem: FileSystemPort) => FileSystemPort;
  wrapExecution?: (execution: ExecutionPort) => ExecutionPort;
  taskId?: string;
  workerId?: string;
  taskDeadline?: () => string;
  execution?: AgentBackendRef;
  externalConfiguration?: ExternalExecutionConfiguration;
  /** Host-owned conversation whose model is used for a separate Pilot summary. */
  modelSessionId?: string;
  conversation?: {id:string;participantId:string;deadlineAt:string};
  validateExecution?: () => void;
  memoryActor?: LayeredMemoryActor;
  recordModel?: (stage: "start" | "success" | "error", operation?: string, usage?: {inputTokens?:number;outputTokens?:number}) => void;
  beforeModel?: () => void;
  /** Request one SDK-native, presentation-only continuation when business work lacks its public report. */
  requestFinalReport?: () => boolean;
  configureTool?: (entry: ToolEntry) => ToolEntry;
  permissionRules?: PermissionRuleset;
  projectRequest?: <T>(request: T) => T;
  invoke?: (entry: ToolEntry, input: unknown, context: HostToolContext) => Promise<unknown>;
  /** Native child controls use the task lease, without creating business evidence. */
  invokeControl?: (entry: ToolEntry, input: unknown, context: HostToolContext) => Promise<unknown>;
};
export type TurnOutcome = {
  response?: string;
  error?: string;
  failure?: import("./model-errors").TurnFailure;
  deadlineReached?: true;
  timing?: {startedAt:string;finishedAt:string;rootTurnId?:string};
  externalRunId?:string;
};
export interface AgentHost {
  profile(sessionId: string): HostProfile | undefined;
  currentTask?(sessionId:string):string|undefined;
  contextMeasured?(sessionId:string,context:WorkerContextUsage):boolean;
  /** Actual same-turn input consumption, never a steering queue acknowledgement. */
  inputsConsumed?(sessionId:string,inputIds:string[]):void;
  changed(sessionId: string, event?:SessionEvent): void;
  settled(sessionId: string, outcome?: TurnOutcome): void;
}
