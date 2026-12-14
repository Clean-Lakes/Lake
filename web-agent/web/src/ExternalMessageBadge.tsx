import type {ExternalMessageOrigin} from '../../shared/contracts';
import {Glyph} from './Icons';

export function ExternalMessageBadge({origin}:{origin:ExternalMessageOrigin}){
 const web=origin.kind==='web';
 const source=origin.connectionName;
 const title=web?'来自群组浏览器邀请':source
  ?`接入渠道：${source}${origin.threadTitle?` · 会话：${origin.threadTitle}`:''}（MCP）`
  :'来自外部 Agent 的消息（MCP）';
 return <small className="external-origin-badge" title={title}>
  <Glyph name={web?'link':'plug'} size={12}/>{source||(web?'浏览器访客':'外部 Agent')}
 </small>;
}
