import {ThinkingStatePending} from './components/ui/thinking-state-clean';
import {usePageVisible} from './usePageVisible';

export function GroupDispatchThinking({label,animate=true}:{label:string;animate?:boolean}) {
  const visible=usePageVisible();
  return <ThinkingStatePending label={label} animate={visible&&animate} className="group-dispatch-thinking"/>;
}
