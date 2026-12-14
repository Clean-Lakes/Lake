import {useEffect, useId, useRef, useState} from 'react';
import type {ChatGroup, SuperWorkspace} from '../../shared/contracts';
import {Glyph} from './Icons';
import {InlineExecutionRecords} from './InlineExecutionRecords';
import {participantPhaseLabel} from './lakeIslandGraphModel';
import {workerInspectionTarget, type SpecialistInspectionTarget} from './specialistInspection';
import {pilotWorkerAssignmentId, type PilotParticipant} from './superPilotActivity';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {ReplyExecutionSource, TaskExecutionRecords} from './TaskExecutionRecords';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';
import './lakeIslandProcess.css';

// Roles can be reused across conversations and assignments. A status from a
// conversation round alone never grants access to that role's latest task.
function inspectionTarget(workspace: SuperWorkspace, group: ChatGroup | undefined, person: PilotParticipant) {
  const {assignment, roleId} = person;
  if (!assignment?.workerId || !roleId) return;
  const worker = workspace.workers.find(item => item.id === assignment.workerId && item.roleId === roleId &&
    item.pilotSessionId === group?.sessionId && pilotWorkerAssignmentId(item) === assignment.id);
  if (!worker || worker.localDuty || worker.parentWorkerId ||
    worker.assignmentState === 'archived' || worker.assignmentState === 'stopped') return;
  const sessionId = workspace.project.routerSessionId;
  if (worker.sourceSessionId && worker.sourceSessionId !== sessionId ||
    worker.activity?.sourceSessionId && worker.activity.sourceSessionId !== sessionId) return;
  return workerInspectionTarget(worker, workspace.project.projectId);
}

function ProcessMember({person, target, connected, current, expanded, onToggle}: {
  person: PilotParticipant;
  target?: SpecialistInspectionTarget;
  connected: boolean;
  current: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const phase = connected ? person.phase : 'reconnecting';
  if (!phase) return null;
  const label = !current && connected ? '任务记录' : participantPhaseLabel[phase];
  const detail = current && connected && person.detail !== label ? person.detail : '';
  const identity = <>
    <SuperRoleAvatar name={person.name} roleId={person.roleId} avatarId={person.avatarId}
      size={24} motion={current && connected && person.moving ? 'working' : 'still'}/>
    <span className="island-process-identity">
      <strong title={person.name}>{person.name}</strong>
      {detail && <span title={detail}>{detail}</span>}
    </span>
    <span className="island-process-phase" data-phase={phase}>{label}</span>
  </>;
  if (!target) return <div className="island-process-row">{identity}</div>;
  return <div className="island-process-member">
    <button type="button" className="island-process-row" aria-expanded={expanded} aria-controls={id} onClick={onToggle}>
      {identity}
      <Glyph className="island-process-chevron" name="next" size={13}/>
    </button>
    <InlineExecutionRecords id={id} open={expanded}>
      {expanded && <TaskExecutionRecords target={target} workerId={person.assignment?.workerId} live chronological/>}
    </InlineExecutionRecords>
  </div>;
}

export function LakeIslandProcess({workspace, connected, members, live, initialKey, onClose}: {
  workspace: SuperWorkspace;
  connected: boolean;
  members: readonly PilotParticipant[];
  live: readonly PilotParticipant[];
  initialKey?: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(document.querySelector<HTMLElement>('.island-expand-trigger'));
  const {projectId, routerSessionId} = workspace.project;
  const group = workspace.chatGroups?.find(item => item.projectId === projectId && item.sessionId === routerSessionId);
  const [scope] = useState({projectId, routerSessionId, groupId: group?.sessionId});
  const active = workspace.active && !!projectId && !!routerSessionId && scope.projectId === projectId &&
    scope.routerSessionId === routerSessionId && scope.groupId === group?.sessionId;
  const [selected, setSelected] = useState(() => members.find(member => member.key === initialKey)?.assignment?.id);
  useEffect(() => {
    if (!active) onClose();
  }, [active, onClose]);
  if (!active) return null;
  const people = members.flatMap(original => {
    const update = live.find(member => member.roleId === original.roleId && original.assignment &&
      member.assignment?.id === original.assignment.id);
    const person = update ?? original;
    if (!person.phase || person.roleId === 'pilot' ||
      group && !group.members.some(member => member.roleId === person.roleId && !member.unavailable)) return [];
    const target = inspectionTarget(workspace, group, person);
    if (person.assignment?.workerId && !target) return [];
    return [{person, current: !!update, target: connected ? target : undefined}];
  });
  return <WorkbenchModalDialog className="lake-island-process" labelledBy={titleId}
    returnFocus={returnFocus} initialFocus={closeButton} onClose={onClose}>
    {requestClose => <>
      <header className="workbench-dialog-header">
        <h2 id={titleId}>协作过程</h2>
        <button type="button" className="icon-button" aria-label="关闭协作过程"
          ref={closeButton} onClick={() => requestClose()}><Glyph name="close" size={16}/></button>
      </header>
      <div className="workbench-dialog-body">
        <div className="island-process-summary">
          <SuperRoleAvatar pilot name="Lake" size={22} motion="still"/>
          <strong title={group?.title}>{group?.title || 'Lake'}</strong>
          <span>{people.length} 位专员</span>
        </div>
        {/* Omit the actionable workspace. Records can follow this one task, but cannot issue task controls. */}
        <ReplyExecutionSource.Provider value={{projectId, connected}}>
          {people.map(({person, target, current}) => {
            const id = person.assignment?.id;
            const expanded = !!target && !!id && selected === id;
            return <ProcessMember key={person.key} person={person} target={target} connected={connected} current={current}
              expanded={expanded} onToggle={() => setSelected(expanded ? undefined : id)}/>;
          })}
        </ReplyExecutionSource.Provider>
        {!people.length && <p className="execution-detail-note">本轮暂无专员记录。</p>}
      </div>
    </>}
  </WorkbenchModalDialog>;
}
