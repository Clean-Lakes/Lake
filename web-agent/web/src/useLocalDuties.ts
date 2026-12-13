import {useCallback, useEffect, useRef, useState} from 'react';
import type {ChatGroup, PilotTaskReference, Resource, SpecialistChannelInfo} from '../../shared/contracts';
import type {LocalDuty} from '../../shared/local-duty';
import {api, readableError} from './api';
import {usePageVisible} from './usePageVisible';
import {dutyPending} from './localDutyModel';

type DutyList = {projectId: string; duties: LocalDuty[]; error?: string};
export type DutyRailTarget = {
  sessionId: string; roleId: string; dutyId: string; caseId: string; reportId?: string;
} | {projectId: string; sessionId: string; noticeId: string; reportId?: never};
export type DutyWorkspace = DutyList & {
  railTarget?: DutyRailTarget;
  unreadReports?: ReadonlyMap<string,string>;
  onRailTargetHandled?: (target: DutyRailTarget) => void;
  onRailTargetMissing?: (target: DutyRailTarget) => void;
  onReportSeen?: (reportId: string) => void | Promise<void>;
  groups: ChatGroup[]; openGroup: (groupSessionId: string, task?: PilotTaskReference) => void;
  resources: Resource[]; channels: SpecialistChannelInfo[]; connected: boolean; loading: boolean;
  openResource: (resourceId: string) => void; refresh: () => void;
};

export function useLocalDuties(projectId: string | undefined, connected: boolean, notify: (text: string) => void,
  channels?: readonly SpecialistChannelInfo[]) {
  const currentChannels=useRef(channels);
  useEffect(()=>{currentChannels.current=channels;},[channels]);
  const [result, setResult] = useState<DutyList>();
  const [epoch, setEpoch] = useState(0);
  const refresh = useCallback(() => setEpoch(n => n + 1), []);
  const visible = usePageVisible();
  const previous = useRef<{projectId: string; notices: Map<string, string>} | undefined>(undefined);
  useEffect(() => {
    if (!projectId || !connected || !visible) return;
    const controller = new AbortController();
    const {signal} = controller;
    let timer: number;
    const read = async () => {
      try {
        const {duties} = await api.localDuties(projectId, signal);
        if (signal.aborted) return;
        const notices = new Map<string, string>();
        const changes: string[] = [];
        const last = previous.current;
        for (const duty of duties) {
          for (const item of duty.cases) {
            if (!item.notifiedAt) continue;
            const stamp = item.resolvedAt ?? item.notifiedAt;
            notices.set(item.id, stamp);
            if (duty.enabled && last?.projectId === projectId && last.notices.get(item.id) !== stamp &&
              (dutyPending(item) || (item.resolvedAt && last.notices.has(item.id)))) {
              const roleName=currentChannels.current?.find(c=>c.projectId===projectId&&c.roleId===duty.roleId)?.roleName;
              changes.push([roleName,item.resolvedAt?'值守已恢复':'值守提醒',item.title].filter(Boolean).join(' · '));
            }
          }
        }
        previous.current = {projectId, notices};
        if (changes.length) notify(changes.length === 1 ? changes[0] : '有 ' + changes.length + ' 条值守更新，请到专员的值守页查看。');
        setResult(old => old?.projectId === projectId && !old.error && JSON.stringify(old.duties) === JSON.stringify(duties)
          ? old : {projectId, duties});
      } catch (reason) {
        if (!signal.aborted) setResult(old => ({projectId, duties: old?.projectId === projectId ? old.duties : [], error: readableError(reason)}));
      } finally {
        if (!signal.aborted) timer = window.setTimeout(read, 10000);
      }
    };
    void read();
    return () => {controller.abort();window.clearTimeout(timer);};
  }, [projectId, connected, visible, notify, epoch]);
  const current = result?.projectId === projectId ? result : undefined;
  return {duties: current?.duties ?? [], error: current?.error, loading: !current, refresh};
}
