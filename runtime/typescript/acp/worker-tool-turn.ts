import {hasReportedExecution} from '../joint-tasks';
import type {LakeStore} from '../store';
import {digest,type Goal} from '../tasks';
import type {ExternalRun} from './types';

const nextAction='The original report was submitted. End this turn now. Do not call more tools or resubmit the report.';

/** One root prompt owns one bridge. External CLIs do not implement the SDK's
 * stopTurnOnSuccess, and may issue several MCP requests in parallel. */
export class WorkerToolTurn {
  private readonly active=new Set<Promise<unknown>>();
  private finishing?:Promise<void>;
  private submitted=false;
  constructor(private readonly store:LakeStore,private readonly run:Pick<ExternalRun,'taskId'|'generation'|'workerId'|'sessionId'|'projectId'>,
    private readonly guard:()=>void){}

  get closed(){return this.submitted;}

  async invoke(name:string,execute:()=>Promise<unknown>){
    // A failed/deferred submission does not close this prompt. Re-check the
    // worker binding after waiting, even when returning a no-op receipt.
    while(this.finishing)await this.finishing;
    this.guard();
    if(this.submitted)return {executed:false,reportAlreadySubmitted:true,nextAction};
    if(name!=='work_finish'){
      const call=execute();
      this.active.add(call);
      try{return await call;}finally{this.active.delete(call);}
    }
    // Drain only the calls already admitted. No new I/O can slip between
    // the ledger commit and the tool executor returning its receipt.
    const finish=Promise.allSettled(this.active).then(async()=>{
      this.guard();
      const output=await execute();
      const receipt=output as {id?:string;completionDeferred?:boolean;completionReportId?:string}|undefined;
      const {taskId,generation,workerId,sessionId,projectId}=this.run;
      if(!taskId||receipt?.completionDeferred||receipt?.id!==taskId||receipt.completionReportId!==digest([taskId,generation]))return output;
      const goal=this.store.get<Goal>('superGoals',taskId);
      if(!goal||goal.workerId!==workerId||goal.sessionId!==sessionId||goal.projectId!==projectId||
        goal.completionReportId!==receipt.completionReportId||!hasReportedExecution(this.store,goal))return output;
      this.submitted=true;
      return {...receipt,nextAction};
    });
    this.finishing=finish.then(()=>{},()=>{});
    try{return await finish;}finally{this.finishing=undefined;}
  }
}
