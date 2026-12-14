import type {AIView} from '../../web-agent/shared/contracts';
import {currentSpecialistStep,specialistReplyPhaseForTurn,specialistStepsForTurn,type SpecialistReplyPhase,type SpecialistStep,type SpecialistSteps} from '../../web-agent/shared/specialist-steps';
import {publicSpecialistChecklist,readCodexChecklist} from './acp/codex-activity';

export function recordSpecialistReplyPhase(view:AIView,taskId:string|undefined,rootTurnId:string|undefined,phase:SpecialistReplyPhase['phase']){
 if(!taskId||!rootTurnId||view.rootTurnId!==rootTurnId||specialistReplyPhaseForTurn(view.specialistReplyPhase,taskId,rootTurnId)===phase)return;
 view.specialistReplyPhase={taskId,rootTurnId,phase};
}

/** A saved Lake checklist takes precedence over an executor's local plan. */
export function commitSpecialistSteps(view:AIView,progress:SpecialistSteps){
 if(view.rootTurnId!==progress.rootTurnId)return;
 const previous=specialistStepsForTurn(view.specialistSteps,progress.taskId,progress.rootTurnId);
 if(previous?.source==='explicit_plan'&&progress.source!=='explicit_plan'||previous?.source==='checklist'&&progress.source==='plan')return;
 if(previous?.source===progress.source&&JSON.stringify(previous.steps)===JSON.stringify(progress.steps))return;
 view.specialistSteps=progress;
 const active=currentSpecialistStep(progress);
 if(active&&active.id!==currentSpecialistStep(previous)?.id)recordSpecialistReplyPhase(view,progress.taskId,progress.rootTurnId,'working');
 return progress;
}

export function specialistChecklistResult(content:string,input:unknown,redact:(text:string)=>string):SpecialistStep[]|undefined{
 let result:unknown;
 try{result=(JSON.parse(content) as {todos?:unknown}|null)?.todos;}catch{ /* Older results use the saved call arguments. */ }
 const list=readCodexChecklist(result??(input as {todos?:unknown}|undefined)?.todos,'content');
 return list&&publicSpecialistChecklist(list).map(step=>({...step,title:redact(step.title)}));
}
