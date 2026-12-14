import {useId,useRef,useState} from 'react';
import type {CitedSource,CitedSourceControls} from './components/ui/cited-answer-clean';
import {NavigationMenu} from './NavigationDelete';

const visibleLimit=3;

export function UnifiedSpecialistSources({sources,controls}:{
 sources:readonly CitedSource[];
 controls:CitedSourceControls;
}) {
 const [moreOpen,setMoreOpen]=useState(false);
 const moreButton=useRef<HTMLButtonElement>(null);
 const menuId=useId();
 const overflow=sources.slice(visibleLimit);
 return <div className="lake-unified-source-avatars chat-group-avatars" data-multiple={sources.length>1||undefined}
  data-cited-source-controls="" role="group" aria-label="参与专员依据">
  {sources.slice(0,visibleLimit).map((source,index)=><button
   key={source.id} type="button" className="chat-group-avatar-chip"
   aria-expanded={controls.openSourceId===source.id} aria-controls={controls.previewId}
   aria-label={`${index+1}: ${source.site}`} title={source.site}
   onKeyDown={controls.onKeyDown} onClick={event=>controls.toggleSource(source.id,event.currentTarget)}>
   {source.icon}
  </button>)}
  {overflow.length>0&&<>
   <button type="button" className="chat-group-avatar-overflow" ref={moreButton}
    aria-label={`查看其余 ${overflow.length} 位专员依据`}
    aria-haspopup="menu" aria-controls={moreOpen?menuId:undefined} aria-expanded={moreOpen}
    onKeyDown={controls.onKeyDown} onClick={()=>setMoreOpen(open=>!open)}>
    +{overflow.length}
   </button>
   {moreOpen&&<NavigationMenu id={menuId} title="其余专员依据" anchor={moreButton} placement="beside" width={220}
    onClose={()=>setMoreOpen(false)} actions={overflow.map((source,index)=>({
     label:`${visibleLimit+index+1}. ${source.site}`,
     checked:controls.openSourceId===source.id,
     run:()=>{if(moreButton.current)controls.toggleSource(source.id,moreButton.current);},
    }))}/>}
  </>}
 </div>;
}
