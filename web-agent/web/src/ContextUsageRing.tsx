export function ContextUsageRing({percent,size=23}:{percent?:number;size?:number}){
 const fill=Math.min(100,Math.max(0,percent??0));
 return <svg className="context-usage-ring" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  <circle className="ai-context-track" cx="12" cy="12" r="9"/>
  {fill>0&&<circle className="ai-context-fill" cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${fill} 100`}/>}
 </svg>;
}
