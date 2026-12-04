import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import type {Message,SuperWorkspace} from '../../shared/contracts';
import {continuousPilotDispatchRows,pilotSpecialistBinding,type PilotSpecialistRow} from './pilotSpecialistReplies';

type PresentedReplies={sessionId:string;bindings:Set<string>;sources:Set<string>;connected:boolean};

/** Keep live slots and entrance history tied to the committed conversation. */
export function usePilotSpecialistRows(workspace:SuperWorkspace|null|undefined,sessionId:string,messages:Message[],connected:boolean){
 const previous=useRef<PilotSpecialistRow[]>([]),observedRoots=useRef(new Map<string,string>());
 const presented=useRef<PresentedReplies>(undefined);
 const [,setObservedRevision]=useState(0);
 const rows=continuousPilotDispatchRows(previous.current,workspace,sessionId,messages,observedRoots.current);
 const bindings=rows.map(row=>({row,key:pilotSpecialistBinding(row)}));
 const prior=presented.current?.sessionId===sessionId?presented.current:undefined;
 const sourceIds=messages.filter(message=>message.role==='user'&&message.sessionId===sessionId).map(message=>message.id);
 const latestSource=sourceIds.at(-1);
 // An initial snapshot or an older page can contain work already in progress.
 // Animate first appearances in an existing turn or a newly appended turn.
 const arriving=new Set<string>();
 if(connected&&prior?.connected){
  for(const {row,key} of bindings){
   const visibleTurn=prior.sources.has(row.sourceMessageId)||row.sourceMessageId===latestSource;
   if(visibleTurn&&!row.continuity&&!row.finalReport&&!prior.bindings.has(key))arriving.add(row.worker.id);
  }
 }
 const onObservedTurn=useCallback((row:PilotSpecialistRow,root:string)=>{
  const binding=pilotSpecialistBinding(row);
  if(!root||observedRoots.current.get(binding)===root)return;
  // Publish root changes once so an already-arrived report is adopted and its
  // standalone copy filtered together, without waiting for another snapshot.
  observedRoots.current.set(binding,root);setObservedRevision(revision=>revision+1);
 },[]);
 useLayoutEffect(()=>{
  previous.current=rows;
  const current=new Set(bindings.map(({key})=>key));
  for(const key of observedRoots.current.keys())if(!current.has(key))observedRoots.current.delete(key);
  if(workspace?.active&&workspace.project.routerSessionId===sessionId){
   const shown=prior?.bindings??new Set<string>();
   for(const key of current)shown.add(key);
   presented.current={sessionId,bindings:shown,sources:new Set(sourceIds),connected};
  }else if(prior){
   presented.current={...prior,connected:false};
  }
 });
 return {rows,arriving,onObservedTurn};
}
