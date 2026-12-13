import type {SshDutyMetric, SshDutyScope} from '../../shared/local-duty';

type ParsedDuty = {scope:SshDutyScope; minutes:number; error?:undefined}
  | {scope?:undefined; minutes?:undefined; error:string};

const example = '请写清指标和使用率，例如“内存超过 85% 持续 5 分钟就提醒我”。';
const alternatives = '多项指标只支持任一满足。请用“或”连接，例如“CPU 或内存达到 90%”。';
const duration = '请为所有指标写一个相同的持续时长，最多 24 小时。如需首次达到就提醒，可省略时长。';
const supported = '仅支持 CPU、内存和根分区的使用率。请去掉其他触发条件。';

function numberOf(value:string) {
  if (/^\d+$/.test(value)) return Number(value);
  const digit=(char:string)=>char?'零一二三四五六七八九'.indexOf(char):0;
  const text=value.replaceAll('两','二').replaceAll('〇','零');
  if (text==='零') return 0;
  // Reject abbreviated counts such as 一百二 (102 or 120).
  const parts=/^(一千)?(?:([一二三四五六七八九])百)?(零)?(?:([一二三四五六七八九]?)十)?([一二三四五六七八九])?$/.exec(text);
  if (!parts) return NaN;
  const [,thousand,hundred,zero,ten,unit]=parts;
  if (zero && (!thousand&&!hundred || !unit&&ten===undefined)) return NaN;
  if (!zero && (hundred || thousand) && ten===undefined && unit) return NaN;
  return (thousand?1000:0)+digit(hundred)*100+(ten===''?1:digit(ten))*10+digit(unit);
}

// Parse only explicit trigger clauses. The caller retains the complete original instruction.
export function parseSshDuty(text:string):ParsedDuty {
  let source=text.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
  if (!source || source.length>2000) return {error:example};
  if (/不(?:要|用|必|得|到|超过|高于|大于|达到|满|提醒|通知)|(?:未|没|没有)(?:超过|满|达到|高于|大于)|别(?:提醒|通知|报警)|无需|除非|忽略|\b(?:never|not|unless|without|don['’]t)\b/.test(source))
    return {error:'请直接描述需要触发提醒的条件，不支持否定或排除条件。'};

  if (/每天|每晚|每周|每隔|每小时|工作日|周末|夜间|晚上|白天|凌晨|早上|上午|下午|定时|\d{1,2}:\d{2}|[零一二两三四五六七八九十\d]点|\bevery\b/.test(source))
    return {error:'当前约每分钟巡检一次，暂不支持指定时段或频率。'};

  source=source
    .replace(/\b(?:greater than or equal to|at least|reach(?:es)?|reaching)\b|大于等于|高于等于|不低于|不少于|达到了?|达(?=\s*(?:百分之|\d+\s*%))|至少|>=/g,'≥')
    .replace(/\b(?:more than|greater than|higher than|over|above|exceeds?|exceeding)\b|超过|超出|高于|大于|突破|超(?=\s*(?:百分之|\d))/g,'>')
    .replace(/百分之\s*([零〇一二两三四五六七八九十百千\d]+)/g,'$1%')
    .replace(/\bpercent\b/g,'%')
    .replace(/(?<![\d.])([零〇一二两三四五六七八九十百千\d]{1,4})\s*%\s*(?:及)?以上/g,'≥$1%')
    .replace(/半个?小时/g,'30分钟')
    .replace(/根(?:磁盘|目录分区)|磁盘根分区|\broot (?:disk|file system|filesystem|partition)\b/g,'根分区');

  // A retrospective window can belong to the analysis request, never to the trigger.
  const times:number[]=[];
  const firstLimit=source.search(/[>≥]/);
  source=source.replace(/(持续|连续|维持|保持|回看|前后|过去|最近|近|过去的|\b(?:for|last|past|previous) )\s*([零〇一二两三四五六七八九十百千\d]+)\s*(分钟|分|个?小时|mins?\b|minutes?\b|hours?\b|hrs?\b|[mh]\b)/g,
    (match,prefix:string,count:string,unit:string,index:number)=>{
      if (/^(?:持续|连续|维持|保持|for)/.test(prefix))
        times.push(numberOf(count)*(/小时|^h/.test(unit)?60:1));
      else if (index<firstLimit) return match;
      return ' ';
    });
  const minutes=times[0]??0;
  if (!Number.isInteger(minutes)||minutes>1440||times.some(n=>n!==minutes)||
      minutes>0&&/立即|马上|立刻|immediately/.test(source)||
      /持续|连续|维持|保持|分钟|小时|秒钟?|(?:\d|[一二两三四五六七八九十])\s*(?:天|分|次|mins?\b|minutes?\b|hours?\b|hrs?\b|seconds?\b|[mhs]\b)|\bfor\b/.test(source))
    return {error:duration};

  const comparison=/([>≥])\s*([零〇一二两三四五六七八九十百千\d]+)\s*%/g;
  const clauses=[...source.matchAll(comparison)];
  const last=clauses.at(-1);
  if (!last) return {error:example};
  const conditions=source.slice(0,last.index!+last[0].length);
  if (/\/[^\s,。]|非根|所有分区|剩余|空闲|可用|负载|温度|交换|流量|平均|峰值|空余|\b(?:free|available|load|temp|swap|average|avg|inode|iops|gpu)\b/.test(conditions))
    return {error:supported};
  if (/同时|并且|且|均|都(?![≥>])|一起|&&|\band\b/.test(conditions)||/同时满足|都满足/.test(source))
    return {error:alternatives};
  if (/左右|上下|大概|大约|接近|约为|低于|小于|以下|以内|[<≤]|\b(?:below|under|about|around)\b/.test(source)||
      /[>≥%]/.test(source.replace(comparison,'')))
    return {error:example};

  if (conditions.includes('都') && (!minutes || /或|\bor\b/.test(conditions))) return {error:alternatives};
  const thresholds:SshDutyScope['thresholds']={};
  const strict:SshDutyMetric[]=[];
  let cursor=0;
  for (const clause of clauses) {
    const limit=numberOf(clause[2]);
    if (!Number.isInteger(limit)||limit<1||limit>100||limit===100&&clause[1]==='>')
      return {error:'使用率请写 1 到 100 的整数百分比，100% 只能用“达到”。'};
    const prefix=source.slice(cursor,clause.index);
    const names=[...prefix.matchAll(/(?<![a-z])(?:cpu|ram|memory|disk|root)(?![a-z])|处理器|内存|根分区|根目录|磁盘|硬盘/g)];
    if (!names.length) return {error:supported};
    const before=prefix.slice(0,names[0].index);
    if (!cursor && /或|\bor\b/.test(before)) return {error:supported};
    if (cursor && !/^[\s,]*(?:或(?:者)?|\bor\b)[\s,]*$/.test(before)) return {error:alternatives};
    for (const [i,match] of names.entries()) {
      const end=names[i+1]?.index??prefix.length;
      const after=prefix.slice(match.index!+match[0].length,end);
      const usage=after.replace(/使用率|利用率|占用率?|使用量|使用|的|如果|若|当|在|都|(?:\busage|\butili[sz]ation|\bpartition|\bfilesystem|\bis)\b|[\s,、:]/g,'');
      if (i+1<names.length) {
        if (!/^(?:或(?:者)?|\bor\b)$/.test(usage)) return {error:alternatives};
      } else if (usage) return {error:supported};
      const metric:SshDutyMetric=/cpu|处理器/.test(match[0])?'cpu':/内存|ram|memory/.test(match[0])?'memory':'disk';
      if (thresholds[metric]!==undefined) return {error:'同一指标只支持一个触发条件，请合并重复的条件。'};
      thresholds[metric]=limit;
      if (clause[1]==='>') strict.push(metric);
    }
    cursor=clause.index!+clause[0].length;
  }
  if (/^\s*[,、]?\s*(?:或|且|并且|和|\bor\b|\band\b\s*(?:cpu|memory|ram|disk))/.test(source.slice(cursor))) return {error:example};
  return {scope:{kind:'ssh',thresholds,...(strict.length?{strict}:{})},minutes};
}
