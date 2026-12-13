import {useRef} from 'react';
import type {SshDutyMetric, SshDutySample, SshDutyScope} from '../../shared/local-duty';
import {sshMetricName, sshMetrics, sshThresholdError} from './localDutyModel';
import {Glyph} from './Icons';

type Props = {
  scope:SshDutyScope;
  sample?:SshDutySample;
  error?:string;
  testing:boolean;
  disabled:boolean;
  onTest:()=>void;
  onChange:(scope:SshDutyScope)=>void;
};

export function SshDutyFields({scope,sample,error,testing,disabled,onTest,onChange}: Props) {
  // Turning a metric off excludes it from the grant, but keep its draft for re-selection.
  const draft=useRef({...scope.thresholds});
  const update=(metric:SshDutyMetric,value?:number)=>{
    const thresholds={...scope.thresholds};
    if(value===undefined)delete thresholds[metric];
    else draft.current[metric]=thresholds[metric]=value;
    onChange({kind:'ssh',thresholds});
  };
  const problem=sshThresholdError(scope);
  return <>
    <div className="duty-receiver duty-ssh-probe" aria-busy={testing}>
      <div className="duty-receiver-status" role="status">
        <span className="duty-inline" data-tone={sample?'success':error?'warning':''}>
          <Glyph name={sample?'check':'server'} size={14}/>
          {testing?'正在读取主机指标…':sample?'巡检测试通过':error?'巡检失败 · 状态未知':'SSH 直连 · Linux 服务器'}
        </span>
        <span>{sample?'使用率来自本次测试，确认后每分钟巡检一次。':'只读采集 CPU、内存和根分区使用率。'}</span>
      </div>
      <button type="button" className={sample?'button secondary':'button primary'} disabled={disabled}
        onClick={onTest}>{testing?'测试中…':sample?'重新测试':'测试巡检'}</button>
      {error&&<span className="duty-receiver-note form-error" role="alert">{error}</span>}
    </div>
    {sample&&<div className="duty-field" role="group" aria-label="关注指标">
      <div className="duty-ssh-row duty-meta"><span>关注指标</span><span>当前值</span><span>触发阈值</span></div>
      <div className="duty-ssh-metrics">
        {sshMetrics.map(metric=>{
          const name=sshMetricName[metric],value=scope.thresholds[metric],selected=value!==undefined;
          const invalid=selected&&(!Number.isInteger(value)||value<1||value>100);
          return <div className="duty-ssh-row" key={metric}>
            <label><input type="checkbox" checked={selected}
              onChange={e=>update(metric,e.target.checked?draft.current[metric]??90:undefined)}/>{name}</label>
            <span data-tone={selected&&!invalid&&sample[metric]>=value?'warning':''}>{sample[metric]}%</span>
            {selected?<label>≥ <input aria-label={name+(metric==='cpu'?' 阈值':'阈值')} type="number" required min="1" max="100" step="1"
              aria-invalid={invalid} value={value||''} onChange={e=>update(metric,Number(e.target.value))}/>%</label>
              :<span className="duty-meta">不触发</span>}
          </div>;
        })}
      </div>
      {problem&&<span className="form-error" role="alert">{problem}</span>}
    </div>}
  </>;
}
