import type {WorkerContextUsage} from '../../web-agent/shared/external-agents';

export type ContextMeasurement = Omit<WorkerContextUsage,'measuredAt'>;

export function tokenCount(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0;
}

export function contextMeasurement(basis:ContextMeasurement['basis'],used:unknown,window?:unknown,output?:unknown):ContextMeasurement|undefined {
  if (!tokenCount(used)) return;
  return {basis,usedTokens:used,
    ...(tokenCount(window)&&window>0?{windowTokens:window}:{}),
    ...(tokenCount(output)?{outputTokens:output}:{})};
}
