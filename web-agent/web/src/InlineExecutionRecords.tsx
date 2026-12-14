import {createContext,type ReactNode} from 'react';

export const ExecutionDetailsOpen=createContext(false);

export function InlineExecutionRecords({id,open,children}:{id:string;open:boolean;children:ReactNode}){
 return <div id={id} className={`turn-execution-details${open?' is-open':''}`}
  aria-hidden={!open} inert={!open} role="region" aria-label="执行详细过程">
  <div className="turn-execution-content"><div className="turn-execution-body">
   <ExecutionDetailsOpen.Provider value={open}>{children}</ExecutionDetailsOpen.Provider>
  </div></div>
 </div>;
}
