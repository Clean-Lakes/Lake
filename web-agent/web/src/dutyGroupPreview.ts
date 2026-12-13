import type {ChatGroup} from '../../shared/contracts';
import type {DutyWorkspace} from './useLocalDuties';
import {dutyPreviewStatus} from './dutyChat';
import {sshMetricName} from './localDutyModel';

// Preserve the group's actual message order. A newer sample updates the current
// duty row, but cannot turn an unrelated last message back into a duty row.
export function dutyGroupPreviews(groups:ChatGroup[],workspace?:DutyWorkspace):ChatGroup[] {
  if(!workspace?.duties.length)return groups;
  return groups.map(group=>{
    const {latest}=group;
    const link=latest?.duty;
    if(!link||(!link.caseId&&!link.taskId)||group.projectId!==workspace.projectId)return group;
    const revision=group.revision??1;
    for(const duty of workspace.duties){
      if(duty.groupSessionId!==group.sessionId||duty.groupRevision!==revision||
        (link.dutyId&&link.dutyId!==duty.id)||(link.roleId&&link.roleId!==duty.roleId))continue;
      const member=group.members.find(row=>row.roleId===duty.roleId&&!row.unavailable);
      if(!member)continue;
      const item=duty.cases.find(row=>!row.inactive&&row.notifiedAt&&row.groupSessionId===group.sessionId&&
        row.groupRevision===revision&&(!link.caseId||row.id===link.caseId)&&(!link.taskId||row.taskId===link.taskId));
      if(!item||link.kind==='recovered'&&!item.resolvedAt)continue;
      const resource=workspace.resources.find(row=>row.projectId===group.projectId&&row.id===duty.resourceId);
      if(!resource)continue;
      const status=dutyPreviewStatus(duty,item,workspace);
      const metric=item.sshMetric;
      const value=metric&&item.sshSample?.[metric];
      const reading=metric?sshMetricName[metric]+(status!=='状态未知'&&Number.isFinite(value)?' '+value+'%':''):item.title;
      const text=[resource.name,reading,status,member.roleName].join(' · ').replace(/\s+/g,' ').trim();
      return {...group,latest:{...latest,author:undefined,text}};
    }
    return group;
  });
}
