import type {ReactNode} from 'react';

export function SpecialistConclusionPending({children,animate=true}:{children:ReactNode;animate?:boolean}){
 return <div className="lake-concise-pending-row" data-paused={!animate||undefined}>
  <svg viewBox="0 0 16 16" className="lake-conclusion-sparkle" aria-hidden="true" focusable="false">
   <path className="lake-conclusion-sparkle__big" d="M6.5 2.2c.2 0 .36.14.4.33.53 2.6 1.4 3.48 4 4.02a.4.4 0 0 1 0 .79c-2.6.53-3.47 1.4-4 4a.4.4 0 0 1-.8 0c-.53-2.6-1.4-3.47-4-4a.4.4 0 0 1 0-.79c2.6-.54 3.47-1.42 4-4.02a.4.4 0 0 1 .4-.33Z"/>
   <path className="lake-conclusion-sparkle__small" d="M12 9.6c.12 0 .22.08.25.2.28 1.3.72 1.75 2.03 2.03a.25.25 0 0 1 0 .49c-1.31.28-1.75.72-2.03 2.03a.25.25 0 0 1-.5 0c-.28-1.31-.72-1.75-2.03-2.03a.25.25 0 0 1 0-.49c1.31-.28 1.75-.73 2.03-2.03a.25.25 0 0 1 .25-.2Z"/>
  </svg>
  <p className="lake-concise-pending" role="status">{children}</p>
 </div>;
}
