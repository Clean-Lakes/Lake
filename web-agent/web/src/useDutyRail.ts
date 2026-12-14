import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {SessionSnapshot, SuperWorkspace} from '../../shared/contracts';
import type {DutyRailTarget, DutyWorkspace} from './useLocalDuties';
import {api} from './api';
import {dutyRailEntries} from './dutyRailModel';

export function useDutyRail(local: DutyWorkspace | undefined, workspace: SuperWorkspace | null,
  snapshot: SessionSnapshot | null | undefined, sessionId: string | null) {
  const project = local?.projectId;
  const [target, setTarget] = useState<DutyRailTarget>();
  const onRailTargetHandled = useCallback((request: DutyRailTarget) => {
    setTarget(old => old === request ? undefined : old);
  }, []);
  useEffect(() => {
    if (target && target.sessionId !== sessionId) onRailTargetHandled(target);
  }, [sessionId, target, onRailTargetHandled]);
  useEffect(() => {
    if (!target || !('noticeId' in target) || snapshot?.session.id !== target.sessionId) return;
    // The first snapshot may be cached. Allow the live stream to catch up,
    // but don't pull the reader back later if the card is no longer available.
    const timer = setTimeout(() => onRailTargetHandled(target), 5000);
    return () => clearTimeout(timer);
  }, [snapshot?.session.id, target, onRailTargetHandled]);

  // The host persists receipts. Bridge only the gap until the next workspace poll.
  const [recent, setRecent] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(new Map<string, Promise<void>>());
  const steps = snapshot?.ai?.specialistSteps && snapshot.session.projectId === project ? snapshot : undefined;
  const entries = useMemo(() => dutyRailEntries(local, workspace, recent,
    steps ? new Map([[steps.session.id, steps]]) : undefined),
    [workspace, local?.duties, local?.resources, project, local?.connected, local?.error, recent, steps]);
  const unread = useMemo(() => {
    const reports = new Map<string, string>();
    for (const rows of entries.values()) for (const row of rows) {
      if (row.reportId) reports.set(row.reportId, row.worker.id);
    }
    return reports;
  }, [entries]);
  const onReportSeen = useCallback((id: string) => {
    const workerId = unread.get(id);
    if (!project || !workerId) return;
    const reading = pending.current.get(id);
    if (reading) return reading;
    const request = api.readDutyReport(project, workerId, id).then(() => {
      setRecent(old => new Set([...old, id].slice(-64)));
    }).finally(() => pending.current.delete(id));
    pending.current.set(id, request);
    return request;
  }, [project, unread]);
  return {entries, unread, setTarget, onReportSeen, onRailTargetHandled, railTarget: target};
}
