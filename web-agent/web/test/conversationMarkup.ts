/** Remove closed process regions while keeping the prose on either side. */
export function visibleConversationMarkup(html:string){
 const regions=html.matchAll(/<div\b[^>]*class="(?:turn-execution-details|pilot-report-body)"[^>]*aria-hidden="true"[^>]*>/g);
 const tags=/<\/?div\b[^>]*>/g;
 let visible='',end=0;
 for(const region of regions){
  if(region.index<end)continue;
  visible+=html.slice(end,region.index);
  tags.lastIndex=region.index+region[0].length;
  let depth=1;
  for(let tag=tags.exec(html);tag;tag=tags.exec(html)){
   depth+=tag[0].startsWith('</')?-1:1;
   if(depth===0){end=tags.lastIndex;break;}
  }
 }
 return visible+html.slice(end);
}
