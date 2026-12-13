import {useRef} from 'react';
import type {SshDutyMetric, SshDutySample, SshDutyScope} from '../../shared/local-duty';
import {dutyScopeName, sshMetricName, sshMetrics, sshSampleText, sshThresholdError} from './localDutyModel';
import {Glyph} from './Icons';

export const sshDutyExample='内存超过 85% 持续 5 分钟就提醒我，并分析可能原因。';

type Props = {
  scope?:SshDutyScope;
  minutes:string;
  manual:boolean;
  hint?:string;
  sample?:SshDutySample;
  error?:string;
  testing:boolean;
  disabled:boolean;
  onTest:()=>void;
  onToggle:()=>void;
  onMinutes:(minutes:string)=>void;
  onChange:(scope:SshDutyScope)=>void;
  onExample?:()=>void;
};

export function SshDutyFields({scope,minutes,manual,hint,sample,error,testing,disabled,onTest,onToggle,onMinutes,onChange,onExample}: Props) {
  // Disabled metrics leave the grant. Keep the previous threshold and comparison for re-selection.
  const removed=useRef<Partial<Record<SshDutyMetric,{value:number;strict:boolean}>>>({});
  const update=(metric:SshDutyMetric,value?:number,greater=scope?.strict?.includes(metric))=>{
    if(!scope)return;
    const thresholds={...scope.thresholds},strict=new Set(scope.strict);
    if(value===undefined){
      removed.current[metric]={value:thresholds[metric]??90,strict:strict.has(metric)};
      delete thresholds[metric];
    }else thresholds[metric]=value;
    if(value!==undefined&&greater)strict.add(metric);
    else strict.delete(metric);
    onChange({kind:'ssh',thresholds,...(strict.size?{strict:[...strict]}:{})});
  };
  const problem=scope&&sshThresholdError(scope);
  return <>
    <div className="duty-field">
      <div className="duty-line">
        <span>触发条件</span>
        <button type="button" className="duty-link" onClick={onToggle}>{manual?'按描述识别':'手动设置'}</button>
      </div>
      {!manual?<div className="duty-ssh-summary" role="status">
        {scope?<span>{dutyScopeName(scope)} · {minutes==='0'?'首次满足即触发':'持续 '+minutes+' 分钟'}</span>
          :<span className="duty-meta">{hint||'请写明指标和触发条件。'}</span>}
        {onExample&&<button type="button" className="duty-link" onClick={onExample}>填入示例</button>}
      </div>:scope&&<>
        <span className="duty-meta">仅按下方手动条件触发，职责描述用于指导排查。</span>
        <div role="group" aria-label="关注指标">
          <div className="duty-ssh-row duty-meta"><span>关注指标</span><span>当前值</span><span>触发阈值</span></div>
          <div className="duty-ssh-metrics">
            {sshMetrics.map(metric=>{
              const name=sshMetricName[metric],value=scope.thresholds[metric],selected=value!==undefined;
              const strict=scope.strict?.includes(metric),saved=removed.current[metric];
              const invalid=selected&&(!Number.isInteger(value)||value<1||value>(strict?99:100));
              const high=selected&&sample&&(strict?sample[metric]>value:sample[metric]>=value);
              return <div className="duty-ssh-row" key={metric}>
                <label><input type="checkbox" checked={selected}
                  onChange={e=>update(metric,e.target.checked?saved?.value??90:undefined,saved?.strict)}/>{name}</label>
                <span data-tone={high&&!invalid?'warning':''}>{sample?sample[metric]+'%':'—'}</span>
                {selected?<div className="duty-ssh-limit">
                  <button type="button" className="duty-link" aria-label={name+'比较符，当前'+(strict?'大于':'大于等于')}
                    title="切换大于或大于等于" onClick={()=>update(metric,value,!strict)}>{strict?'>':'≥'}</button>
                  <input aria-label={name+(metric==='cpu'?' 阈值':'阈值')} type="number" required min="1" max={strict?99:100} step="1"
                    aria-invalid={invalid} value={value||''} onChange={e=>update(metric,Number(e.target.value))}/>%
                </div>:<span className="duty-meta">不触发</span>}
              </div>;
            })}
          </div>
          {problem&&<span className="form-error" role="alert">{problem}</span>}
        </div>
        <div className="duty-time">
          <label>连续满足 <input type="number" min="0" max="1440" step="1" required aria-label="持续超限分钟数"
            value={minutes} onChange={event=>onMinutes(event.target.value)}/> 分钟后提醒并排查</label>
          <small>任一勾选指标均可触发。设为 0 时首次满足即触发。</small>
        </div>
      </>}
    </div>
    <div className="duty-receiver duty-ssh-probe" aria-busy={testing}>
      <div className="duty-receiver-status" role="status">
        <span className="duty-inline" data-tone={sample?'success':error?'warning':''}>
          <Glyph name={sample?'check':'server'} size={14}/>
          {testing?'正在读取主机指标…':sample?'巡检测试通过':error?'巡检失败 · 状态未知':'SSH 直连 · Linux 服务器'}
        </span>
        <span>{sample?manual?'确认后每分钟巡检一次。':'当前值　'+sshSampleText(sample):'只读采集 CPU、内存和根分区使用率。'}</span>
      </div>
      <button type="button" className={sample?'button secondary':'button primary'} disabled={disabled}
        onClick={onTest}>{testing?'测试中…':sample?'重新测试':'测试巡检'}</button>
      {error&&<span className="duty-receiver-note form-error" role="alert">{error}</span>}
    </div>
  </>;
}
