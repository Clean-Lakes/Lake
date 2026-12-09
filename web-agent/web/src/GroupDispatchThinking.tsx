import {useState,type ReactNode} from 'react';
import {BlurCrossfade} from './components/ui/blur-crossfade';
import {ThinkingStatePending} from './components/ui/thinking-state-clean';
import {usePageVisible} from './usePageVisible';

const stageLabels={queued:'等待处理',thinking:'正在思考',dispatched:'已派单'};
export type GroupDispatchStage=keyof typeof stageLabels;

export function GroupDispatchThinking({label,animate=true}:{label:string;animate?:boolean}) {
  const visible=usePageVisible();
  return <ThinkingStatePending label={label} animate={visible&&animate} className="group-dispatch-thinking"/>;
}

export function GroupDispatchHandoff({stage,hasProgress,animate,children}:{
  stage?:GroupDispatchStage;hasProgress:boolean;animate:boolean;children:ReactNode;
}) {
  const [seen,setSeen]=useState({waiting:!!stage&&!hasProgress,progress:hasProgress});
  const indicator=hasProgress||seen.progress?undefined:stage;
  if((indicator&&!seen.waiting)||(hasProgress&&!seen.progress)){
    setSeen({waiting:seen.waiting||!!indicator,progress:seen.progress||hasProgress});
  }
  // Existing history bypasses the animation and its layout observer.
  if(!seen.waiting||(!indicator&&!hasProgress))return children;
  return <DispatchCrossfade waiting={!!indicator} animate={animate}>
    {indicator?<GroupDispatchThinking label={stageLabels[indicator]} animate={indicator==='thinking'}/>:children}
  </DispatchCrossfade>;
}

function DispatchCrossfade({waiting,animate,children}:{waiting:boolean;animate:boolean;children:ReactNode}) {
  const motion=usePageVisible()&&animate;
  return <BlurCrossfade id={waiting?'waiting':'progress'} duration={220} blur={0} disabled={!motion} inlineStyles={false}
    className={motion?'group-dispatch-handoff':'group-dispatch-handoff is-still'}>{children}</BlurCrossfade>;
}
