import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {DutyRailEntry} from './dutyRailModel';
import type {LakeIslandDrawerProps} from './LakeIslandDrawer';
import {AgentGraph, type AgentGraphProps} from './components/ui/agent-graph-clean';
import {Glyph} from './Icons';
import {buildLakeIslandGraph, participantPhaseLabel} from './lakeIslandGraphModel';
import {SuperRoleAvatar} from './SuperRoleAvatar';

type Props = Pick<LakeIslandDrawerProps, 'title' | 'participants' | 'stage' | 'stoppable' | 'stopping' |
  'onStop' | 'onClose' | 'onOpenSpecialist'> & {
    connected: boolean; expanded: boolean; previousAssignments?: ReadonlySet<string>;
    onProcess: (members: LakeIslandDrawerProps['participants'], initialKey?: string) => void;
  };

// The Pro renderer treats its initial snapshot as history. If the island
// was already open while the team was being assigned, pass just the history
// first, then deliver this batch through the renderer's normal update path.
function IslandGraph({previousAssignments, calls, ...rest}: AgentGraphProps & Pick<Props, 'previousAssignments'>) {
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  return <AgentGraph {...rest} calls={!mounted && previousAssignments
    ? calls?.filter(call => previousAssignments.has(call.id)) : calls}/>;
}

function IslandHeader({title, state, onClose}: {title: string; state: string; onClose: () => void}) {
  return <button type="button" className="lake-live-heading" onClick={onClose} aria-label={title + '，' + state + '，收起小岛'}>
    <strong>{title}</strong><span>{state}</span><Glyph name="chevron" size={15}/>
  </button>;
}

export function LakeIslandDuty({title, entry, onClose, onOpen}: {
  title: string; entry: DutyRailEntry; onClose: () => void; onOpen: (entry: DutyRailEntry) => void;
}) {
  const {worker, task} = entry;
  const queued = worker.activity?.phase === 'queued';
  return <section className="lake-island-drawer lake-live" aria-label="值守排查">
    <IslandHeader title={title} state={queued ? '等待排查' : '值守中'} onClose={onClose}/>
    <button type="button" className="lake-live-duty" onClick={() => {onClose(); onOpen(entry);}}>
      <SuperRoleAvatar name={worker.roleName} avatarId={worker.avatarId} roleId={worker.roleId} motion={queued ? 'still' : 'working'} size={26}/>
      <span><strong>{worker.roleName}</strong><span>{task.title}</span><small>{task.step}</small></span>
      <Glyph name="next" size={15}/>
    </button>
  </section>;
}

export function LakeIslandActivity({title, participants, previousAssignments, onProcess, connected, stage, expanded,
  onStop, stopping, stoppable, onOpenSpecialist, onClose}: Props) {
  const section = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(true);
  const [list, setList] = useState(false);
  const [selection, setSelection] = useState<string>();
  const [confirmStop, setConfirmStop] = useState(false);
  const {members, nodes, calls, edges} = buildLakeIslandGraph(participants, stage);
  const count = members.length;
  const complete = members.filter(p => p.phase === 'reported').length;
  const selected = members.find(p => p.key === selection);
  const canMap = count >= 2 && count <= 5 && room;
  const showGraph = canMap && !list;
  const summary = !connected ? '重连中' : stage === 'summarizing' ? '汇总中' :
    members.some(p => p.phase === 'incomplete') ? '有任务未完成' :
    count === 1 ? participantPhaseLabel[members[0].phase] :
    complete === count ? '已收齐' : members.every(p => p.phase === 'queued') ? '排队中' : '协作中';

  // Use the actual pane, including the room above the composer. The island
  // is an overlay and must never borrow space from the message list.
  useLayoutEffect(() => {
    const el = section.current;
    if (!expanded || !el) return;
    const composer = el.closest('.app-shell')?.querySelector<HTMLElement>('.workspace .composer-input');
    const measure = () => {
      const top = composer?.getBoundingClientRect().top;
      const limit = top && top > 0 ? Math.min(top, window.innerHeight) : window.innerHeight;
      setRoom(el.clientWidth >= 334 && limit - el.getBoundingClientRect().top >= 368);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (composer) observer.observe(composer);
    window.addEventListener('resize', measure);
    return () => {observer.disconnect(); window.removeEventListener('resize', measure);};
  }, [expanded]);

  useEffect(() => {
    if (!expanded) {
      setSelection(undefined);
      setConfirmStop(false);
      setList(false);
    }
  }, [expanded]);

  const pending = members.find(p => p.moving) ?? members.find(p => p.phase !== 'reported');
  const featured = selected ?? pending;
  return <section ref={section} className="lake-island-drawer lake-live" aria-label={title + ' 实时协同'} data-lake-island-stage={stage}>
      <IslandHeader title={title} state={summary} onClose={onClose}/>
      {showGraph ? <>
        <div className="lake-live-map">
          {expanded && <IslandGraph embedded previousAssignments={previousAssignments}
            title="专员协作图" height={200} now={Date.now()} calls={calls} edges={edges}
            nodes={nodes.map((node,i) => {
              const p = members[i - 1];
              return p ? {...node, doing: participantPhaseLabel[p.phase] + '，' + p.detail,
                icon:<SuperRoleAvatar name={p.name} roleId={p.roleId} avatarId={p.avatarId} size={23} motion="still"/>}
                : {...node, doing: summary, icon:<SuperRoleAvatar pilot size={26} motion="still"/>};
            })}
            onSelect={node => {
              const person = members[nodes.findIndex(n => n.id === node?.id) - 1];
              setSelection(person?.key === selection ? undefined : person?.key);
            }}/>}
        </div>
        <div className="lake-live-summary" aria-live="polite">
          <span><strong>{featured?.name ?? 'Lake'}</strong>
            <small title={featured?.detail}>{featured?.detail || (stage === 'summarizing' ? '正在汇总专员报告' : summary)}</small>
          </span>
          <span>{selected ? participantPhaseLabel[selected.phase] : `已返回 ${complete} / ${count}`}</span>
        </div>
      </> : <ul className="lake-island-participants" aria-label="本轮专员">
        {members.map(p => <li key={p.key}>
          <button type="button" className="lake-island-participant-row" title={p.name + ' · ' + p.detail}
            onClick={() => {
              if (canMap) {setSelection(p.key); setList(false);}
              else if (p.roleId && onOpenSpecialist) {onClose(); onOpenSpecialist(p.roleId);}
              else {onProcess(members, p.key); onClose();}
            }}>
            <SuperRoleAvatar roleId={p.roleId} name={p.name} avatarId={p.avatarId} size={20} motion={p.moving ? 'working' : 'still'}/>
            <strong className="lake-island-participant-name">{p.name}</strong>
            <span className="lake-island-participant-detail">{p.detail}</span>
            <span className="lake-island-participant-state" data-moving={p.moving || undefined}>{participantPhaseLabel[p.phase]}</span>
          </button>
        </li>)}
      </ul>}
      <footer className="lake-live-actions">
        {confirmStop && stoppable && onStop ? <>
          <strong>停止全部任务？</strong>
          <button type="button" onClick={() => setConfirmStop(false)}>取消</button>
          <button type="button" className="lake-live-stop" disabled={stopping} onClick={() => {setConfirmStop(false); onStop();}}>确认停止</button>
        </> : <>
          {canMap && <button type="button" onClick={() => setList(!list)}>
            <Glyph name={list ? 'network' : 'listTasks'} size={14}/>{list ? '协作图' : '专员列表'}
          </button>}
          <button type="button" className="lake-live-process" onClick={() => {
            onProcess(members, selected?.key ?? (count === 1 ? members[0].key : undefined));
            onClose();
          }}><Glyph name="panel" size={14}/>查看过程</button>
          {stoppable && onStop && <button type="button" className="lake-live-stop" title="停止全部任务" aria-label="停止全部任务"
            disabled={stopping} onClick={() => setConfirmStop(true)}><Glyph name="stop" size={13}/></button>}
        </>}
      </footer>
    </section>;
}
