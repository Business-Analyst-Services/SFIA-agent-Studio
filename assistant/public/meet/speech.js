/* Ears and voices. Ears: each browser writes down its own person's words, so every line has the right name on it.
   Voices: Muster and the agents speak one at a time, in the order the server sends. */
window.Ears=(function(){
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 let rec=null,on=false,track=null,trackOk=true,level=null,loudAt=0,fails=0,cb=()=>{},problem=()=>{};
 /* Remember when this microphone last had real sound, so another person's voice from the speakers isn't written down as ours. */
 function meter(t){
  if(level){level.stop();level=null}
  if(!t)return;
  const ctx=new AudioContext(),an=ctx.createAnalyser();an.fftSize=1024;ctx.createMediaStreamSource(new MediaStream([t])).connect(an);
  const buf=new Float32Array(an.fftSize),iv=setInterval(()=>{an.getFloatTimeDomainData(buf);let s=0;for(const v of buf)s+=v*v;const rms=Math.sqrt(s/buf.length);if(rms>.012)loudAt=Date.now();api.onLevel(rms)},120);
  level={stop(){clearInterval(iv);ctx.close()}};
 }
 function begin(){
  if(!on||rec||!track||track.readyState!=='live'||!track.enabled)return;
  rec=new SR();rec.lang=navigator.language&&/^en/i.test(navigator.language)?navigator.language:'en-AU';rec.continuous=true;rec.interimResults=true;
  let began=0;
  rec.onresult=e=>{for(let i=e.resultIndex;i<e.results.length;i++){const r=e.results[i],text=r[0].transcript.trim();if(!began)began=Date.now();
   if(!r.isFinal){if(loudAt>began-2500)cb(text,false);continue}
   if(text&&loudAt>began-2500)cb(text,true);else cb('',false);began=0}};
  rec.onerror=e=>{if(e.error==='not-allowed'||e.error==='service-not-allowed'){on=false;problem('Your browser blocked speech recognition, so Muster can\'t hear you. You can still type to Muster in the chat.')}
   else if(e.error==='network'||e.error==='audio-capture'){if(++fails===4)problem('Speech recognition isn\'t working in this browser right now. Type to Muster in the chat instead.')}};
  rec.onstart=()=>{};
  rec.onend=()=>{rec=null;setTimeout(begin,fails?Math.min(15000,800*fails):250)}; // browsers stop after a pause, so start again
  try{trackOk?rec.start(track):rec.start()}catch(e){if(trackOk){trackOk=false;try{rec.start()}catch(e2){rec=null}}else rec=null}
 }
 const api={supported:!!SR,onLevel(){},
  onWords(f){cb=f},onProblem(f){problem=f},
  listen(t,want){if(t!==track){track=t;meter(t);if(rec)rec.abort()}
   on=!!(SR&&want&&t);if(on)begin();else if(rec){rec.onresult=null;rec.abort()}},
  stop(){on=false;track=null;meter(null);if(rec){rec.onresult=null;rec.abort()}}};
 return api;
})();

window.Voice=(function(){
 const queue=[];let now=null,muted=false,stamp=0;const clip=()=>document.getElementById('premium');
 const hash=s=>{let h=0;for(const c of s)h=(h*31+c.charCodeAt(0))>>>0;return h};
 const MALE=/william|russell|daniel|james|liam|lee|gordon|ryan|guy|david|mark|oliver|thomas|george|arthur|\bmale\b/i;
 const voices=()=>'speechSynthesis'in window?speechSynthesis.getVoices().filter(v=>/^en/i.test(v.lang)):[];
 function voiceFor(who){const vs=voices();if(!vs.length)return null;
  const mine=vs.find(v=>/en[-_]AU/i.test(v.lang)&&MALE.test(v.name))||vs.find(v=>/en[-_]GB/i.test(v.lang)&&MALE.test(v.name))||vs.find(v=>/en[-_]AU/i.test(v.lang))||vs[0];
  if(who==='Muster')return mine;
  const rest=vs.filter(v=>v!==mine);return rest.length?rest[hash(who)%rest.length]:mine}
 function next(){
  if(now||!queue.length)return;
  const it=now=queue.shift(),id=++stamp;let over=false;
  const done=()=>{if(over||id!==stamp)return;over=true;clearTimeout(guard);now=null;api.onEnd(it);next()};
  const guard=setTimeout(done,3500+it.text.length*110); // never let a silent browser voice hold up the queue
  api.onStart(it);
  if(muted){clearTimeout(guard);setTimeout(done,Math.min(6000,900+it.text.length*45));return}
  if(it.audio){const a=clip();a.src='/api/meet/voice/'+it.audio;a.onended=done;a.onerror=()=>browser(it,done);a.play().catch(()=>browser(it,done));return}
  browser(it,done);
 }
 function browser(it,done){
  if(!('speechSynthesis'in window)||!voices().length){setTimeout(done,Math.min(6000,900+it.text.length*45));return}
  const u=new SpeechSynthesisUtterance(it.text.replace(/[—…]/g,', ')),v=voiceFor(it.who);if(v)u.voice=v;
  u.pitch=it.who==='Muster'?.8:.85+(hash(it.who+'p')%50)/100;u.rate=1.04;u.onend=u.onerror=done;it.u=u;speechSynthesis.speak(u);
 }
 const api={onStart(){},onEnd(){},
  say(it){queue.push(it);next()},
  hush(){queue.length=0;const was=now;now=null;stamp++;if('speechSynthesis'in window)speechSynthesis.cancel();const a=clip();a.pause();a.removeAttribute('src');if(was)api.onEnd(was)},
  mute(v){muted=v;if(v){if('speechSynthesis'in window)speechSynthesis.cancel();clip().pause()}},
  /* Browsers only allow sound after a click, so call this from the Join button. */
  unlock(){if('speechSynthesis'in window){voices();const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}
   const a=clip();a.src='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';a.play().catch(()=>{})}};
 return api;
})();
