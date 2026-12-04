export type SpecialistStep = {id:string;title:string;status:'pending'|'in_progress'|'completed'};

/** Public steps belong to a single task invocation, including on continued tasks. */
export type SpecialistSteps = {
 taskId:string;
 rootTurnId:string;
 source:'checklist'|'plan'|'explicit_plan';
 steps:SpecialistStep[];
};

export function specialistStepsForTurn(progress:SpecialistSteps|undefined,taskId:string|undefined,rootTurnId:string|undefined){
 return taskId&&rootTurnId&&progress?.taskId===taskId&&progress.rootTurnId===rootTurnId?progress:undefined;
}

export function currentSpecialistStep(progress:SpecialistSteps|undefined){
 return progress?.steps.find(step=>step.status==='in_progress');
}
