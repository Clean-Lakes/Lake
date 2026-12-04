let activeSpeech: (()=>void)|undefined;
let speechReady=false;

export function prepareReplySpeech(){
 if(!speechReady&&typeof window!=='undefined'&&window.speechSynthesis){
  speechReady=true;
  window.speechSynthesis.getVoices?.();
 }
}

export function readReplyAloud(text:string,onEnd:()=>void,onError:()=>void){
 const speech=window.speechSynthesis;
 const voices=speech?.getVoices().filter(voice=>voice.localService)??[];
 const language=/[\u3400-\u9fff]/.test(text)?'zh':'en';
 const voice=voices.find(item=>item.lang.toLowerCase().startsWith(language))??voices.find(item=>item.default)??voices[0];
 const chunks=text.match(/[\s\S]{1,260}(?:[。！？；.!?\s]|$)|[\s\S]{1,260}/gu);
 if(!voice||!speech||!chunks||typeof SpeechSynthesisUtterance==='undefined')throw new Error('No local speech voice');

 activeSpeech?.();
 const finish=(cancel:boolean)=>{
  if(activeSpeech!==stop)return;
  activeSpeech=undefined;
  if(cancel)speech.cancel();
  onEnd();
 };
 const stop=()=>finish(true);
 const fail=()=>{
  if(activeSpeech!==stop)return;
  finish(false);
  onError();
 };
 let index=0;
 const next=()=>{
  if(activeSpeech!==stop)return;
  const chunk=chunks[index++];
  if(!chunk){finish(false);return;}
  const utterance=new SpeechSynthesisUtterance(chunk);
  utterance.voice=voice;
  utterance.lang=voice.lang;
  utterance.onend=next;
  utterance.onerror=fail;
  try { speech.speak(utterance); } catch { fail(); }
 };
 activeSpeech=stop;
 next();
 return stop;
}
