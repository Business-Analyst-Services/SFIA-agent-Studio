/* Muster meetings: home, lobby, call and meeting record. State comes from the server (src/meet/room.ts); this page draws it. */
(function(){
'use strict';
const app=document.getElementById('app');
const store={get(k){try{return localStorage.getItem('muster-'+k)||''}catch(e){return''}},set(k,v){try{localStorage.setItem('muster-'+k,v)}catch(e){}}};
const session={get(k){try{return sessionStorage.getItem('muster-'+k)||''}catch(e){return''}},set(k,v){try{sessionStorage.setItem('muster-'+k,v)}catch(e){}}};

// ---------- small helpers ----------
function h(tag,attrs,...kids){
 const el=document.createElement(tag);
 for(const[k,v]of Object.entries(attrs||{})){if(v==null||v===false)continue;
  if(k==='class')el.className=v;else if(k==='html')el.innerHTML=v;else if(k.startsWith('on'))el.addEventListener(k.slice(2),v);
  else if(k in el&&typeof v!=='string')el[k]=v;else el.setAttribute(k,v===true?'':v)}
 el.append(...kids.flat(Infinity).filter(x=>x!=null&&x!==false));return el}
const P={
 mic:'<path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5V21"/>',
 cam:'<rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="m15.5 11 5.5-3v8l-5.5-3"/>',
 screen:'<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 13.5v-6m-2.6 2.4L12 7.3l2.6 2.6"/>',
 chat:'<path d="M4 5.5h16v11H10l-4 3.5v-3.5H4z"/>',
 people:'<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19c.4-3.4 2.8-5 6-5s5.6 1.6 6 5M16 5.8a3 3 0 0 1 0 5.6M17.5 14.4c2 .6 3.2 2.1 3.5 4.6"/>',
 work:'<rect x="5" y="4.5" width="14" height="16" rx="2"/><path d="M9 4.5V3h6v1.5M8.5 11l2 2 4-4M8.5 16.5h7"/>',
 notes:'<path d="M6 3.5h9l4 4V20.5H6z"/><path d="M15 3.5v4h4M9 12h7M9 16h5"/>',
 leave:'<path d="M3.5 14.5c-.7-4.700 3-7 8.500-7s9.200 2.300 8.500 7l-4.700-.7v-2.600a14 14 0 0 0-7.600 0v2.600z"/>',
 link:'<path d="M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1"/>',
 paw:'<ellipse cx="12" cy="16" rx="4.300" ry="3.500"/><circle cx="6.300" cy="11.500" r="1.700"/><circle cx="9.800" cy="7.500" r="1.800"/><circle cx="14.200" cy="7.500" r="1.800"/><circle cx="17.700" cy="11.500" r="1.700"/>',
 stop:'<rect x="6.500" y="6.500" width="11" height="11" rx="2"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',check:'<path d="m5 12.500 4.500 4.500L19 7.500"/>',ear:'<path d="M7 10a5 5 0 0 1 10 0c0 3.500-3 4-3 7a2.500 2.500 0 0 1-5 .3M10 10a2 2 0 0 1 4 0c0 1.500-1.500 1.800-1.500 3.500"/>'};
const icon=(n,off)=>`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n]}${off?'<path d="M4 4l16 16"/>':''}</svg>`;
const initials=n=>n.replace(/\(.*?\)/g,'').trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase()||'?';
const time=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const day=t=>new Date(t).toLocaleDateString([],{weekday:'short',day:'numeric',month:'short'});
function toast(text,ms=5000){const t=h('div',{class:'toast',role:'status'},text);document.body.append(t);setTimeout(()=>t.remove(),ms)}

async function api(path,opts={}){
 const r=await fetch(path,{...opts,headers:{'content-type':'application/json','x-team-code':store.get('code'),...opts.headers}});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||'Something went wrong. Try again.'),{status:r.status});return j}

// ---------- home ----------
function home(){
 document.title='Muster meetings';
 const err=h('p',{class:'err',role:'alert'}),list=h('div',{class:'past'});
 const code=h('input',{id:'code',type:'password',autocomplete:'current-password',value:store.get('code')});
 const title=h('input',{id:'title',maxLength:120,placeholder:'Sprint planning'}),notes=h('textarea',{id:'notes',rows:5,placeholder:'Paste a brief, user stories or last meeting\'s actions. Muster reads this before it speaks.'});
 const file=h('input',{type:'file',id:'nfile',accept:'.txt,.md,.csv,.json,text/*',multiple:true,class:'vh',onchange:async()=>{for(const f of file.files){notes.value+=(notes.value?'\n\n':'')+'# '+f.name+'\n'+await f.text()}file.value='';if(notes.value.length>60000)err.textContent='The notes are too long. Muster reads the first 60,000 characters.'}});
 const outside=h('input',{id:'outside',placeholder:'https://teams.microsoft.com/…'});
 const link=h('input',{id:'link',placeholder:'abc-defg-hij'});
 async function past(){list.replaceChildren();try{const{meetings}=await api('/api/meet');if(!meetings.length)return;
   list.append(h('h2',{},'Your team\'s meetings'),h('ul',{},meetings.map(m=>h('li',{},h('a',{href:'/meet/'+m.id},h('b',{},m.title),h('span',{},`${day(m.createdAt)}, ${time(m.createdAt)}${m.endedAt?'':' · open'}`)),
    m.review?h('span',{class:'badge warm'},`${m.review} to review`):m.working?h('span',{class:'badge'},`${m.working} working`):null))))}catch(e){}}
 const go=h('button',{class:'btn go'},'Start the meeting');
 const form=h('form',{class:'card',onsubmit:async e=>{e.preventDefault();err.textContent='';store.set('code',code.value);const b=form.querySelector('button.go');b.disabled=true;
  try{const{id}=await api('/api/meet',{method:'POST',body:JSON.stringify({title:title.value,notes:notes.value,link:outside.value})});location.href='/meet/'+id}catch(x){err.textContent=x.message;b.disabled=false;if(x.status===401)code.focus()}}},
  h('h2',{},'Start a meeting'),
  h('label',{for:'title'},'Name'),title,
  h('label',{for:'notes'},'What the team already has ',h('small',{},'(optional)')),notes,
  h('div',{class:'row'},file,h('label',{for:'nfile',class:'linkish'},'Add text files')),
  h('label',{for:'outside'},'Teams or Google Meet link ',h('small',{},'(only if the meeting is there)')),outside,
  h('label',{for:'code'},'Team code'),code,err,
  go);
 outside.oninput=()=>{go.textContent=outside.value.trim()?'Send Muster to the call':'Start the meeting'};
 /* A Teams or Google Meet link in the Join box means "bring Muster there", so move it to the right box. */
 const elsewhere=()=>{if(!/teams\.(microsoft\.com|live\.com|cloud\.microsoft)|meet\.google\.com/i.test(link.value))return false;outside.value=link.value.trim();link.value='';outside.oninput();form.scrollIntoView({block:'end'});(code.value?go:code).focus();toast('That call is in Teams or Google Meet. Press “Send Muster to the call” and Muster will join it there.',9000);return true};
 const join=h('form',{class:'card',onsubmit:e=>{e.preventDefault();if(elsewhere())return;const m=link.value.toLowerCase().match(/[a-z]{3}-[a-z]{4}-[a-z]{3}/);if(m)location.href='/meet/'+m[0];else{link.setCustomValidity('Paste a meeting link or a code like abc-defg-hij');link.reportValidity()}}},
  h('h2',{},'Join a meeting'),h('label',{for:'link'},'Link or code'),link,h('button',{class:'btn ghost'},'Join'));
 link.oninput=()=>{link.setCustomValidity('');elsewhere()};code.onchange=()=>{store.set('code',code.value);past()};
 app.replaceChildren(h('main',{class:'home'},h('header',{},h('div',{class:'hero'}),h('h1',{},'Meetings with Muster in the room'),h('p',{},'Talk with your team, say “Muster, join us”, agree a plan, and the right agents join the call and get to work.')),h('div',{class:'cols'},form,h('div',{},join,list))));
 Kelpie.mood='idle';Kelpie.mount(app.querySelector('.hero'));past()}

// ---------- the meeting ----------
const M={id:'',me:null,s:null,lines:[],outputs:{},ws:null,mic:null,cam:null,share:null,micOn:true,camOn:true,joined:false,panel:null,unread:0,tries:0,speaking:null,streams:new Map(),words:'',done:false,waiting:[]};
const call=new Call({send:(to,data)=>tx({type:'signal',to,data}),onStream:(id,s)=>{M.streams.set(id,s);tiles()},onStatus:(id,st)=>{const t=document.querySelector(`[data-p="${id}"]`);if(t)t.dataset.link=st}});
const tx=m=>{if(M.ws&&M.ws.readyState===1)M.ws.send(JSON.stringify(m))};

async function devices(kind,id){
 const want=kind==='audio'?{audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,...(id?{deviceId:{exact:id}}:{})}}:{video:{width:{ideal:960},height:{ideal:540},frameRate:{max:24},...(id?{deviceId:{exact:id}}:{})}};
 const s=await navigator.mediaDevices.getUserMedia(want);return s.getTracks()[0]}

async function lobby(id,note){
 M.id=id;let info;
 try{info=await api('/api/meet/'+id)}catch(e){return notice('That link doesn\'t work',e.message,h('a',{class:'btn',href:'/meet'},'Go to meetings'))}
 document.title='Join · Muster';const out=info.ended?null:info.platform;
 const err=h('p',{class:'err',role:'alert'},note||'');
 const name=h('input',{id:'name',maxLength:40,autocomplete:'name',required:true,value:store.get('name')}),code=h('input',{id:'code',type:'password',autocomplete:'current-password',value:store.get('code')});
 const vid=h('video',{muted:true,autoplay:true,playsInline:true}),hint=h('p',{class:'camhint'});
 const mic=h('button',{type:'button',class:'rb'}),cam=h('button',{type:'button',class:'rb'}),ms=h('select',{'aria-label':'Microphone'}),cs=h('select',{'aria-label':'Camera'});
 const draw=()=>{const a=M.mic&&M.micOn,v=M.cam&&M.camOn;mic.innerHTML=icon('mic',!a);cam.innerHTML=icon('cam',!v);mic.className='rb'+(a?'':' off');cam.className='rb'+(v?'':' off');mic.ariaLabel=a?'Mute microphone':'Unmute microphone';cam.ariaLabel=v?'Turn camera off':'Turn camera on';
  vid.srcObject=v?new MediaStream([M.cam]):null;hint.textContent=v?'':M.cam?'Camera is off':M.mic?'No camera found. You can still join.':'Allow your microphone and camera to be seen and heard.'};
 const fillSel=async()=>{const ds=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);for(const[sel,k,t]of[[ms,'audioinput',M.mic],[cs,'videoinput',M.cam]]){const o=ds.filter(d=>d.kind===k&&d.deviceId);sel.hidden=o.length<2;sel.replaceChildren(...o.map(d=>h('option',{value:d.deviceId,selected:t&&t.getSettings().deviceId===d.deviceId},d.label||'Device')))}};
 const get=async(k,dev)=>{const key=k==='audio'?'mic':'cam';try{const t=await devices(k,dev);if(M[key])M[key].stop();M[key]=t;t.enabled=key==='mic'?M.micOn:M.camOn}catch(e){}draw();fillSel()};
 mic.onclick=async()=>{if(!M.mic){M.micOn=true;return get('audio')}M.micOn=!M.micOn;M.mic.enabled=M.micOn;draw()};
 cam.onclick=async()=>{if(!M.cam){M.camOn=true;return get('video')}M.camOn=!M.camOn;M.cam.enabled=M.camOn;draw()};
 ms.onchange=()=>get('audio',ms.value);cs.onchange=()=>get('video',cs.value);
 const form=h('form',{class:'card',onsubmit:e=>{e.preventDefault();store.set('name',name.value.trim());store.set('code',code.value);Voice.unlock();M.name=name.value.trim();form.querySelector('.go').disabled=true;err.textContent='';connect()}},
  h('h1',{},info.ended?'This meeting has ended':out?`Muster in ${out}`:'Ready to join?'),out&&h('p',{},`Join the call in ${out} as usual. This page is where the team sees the plan and approves work.`),info.ended&&h('p',{},'Join with the team code to see the record and review the work.'),
  h('label',{for:'name'},'Your name'),name,info.codeNeeded&&[h('label',{for:'code'},'Team code ',h('small',{},'(guests can leave this blank)')),code],err,
  h('button',{class:'btn go'},info.ended?'Open the record':out?'Open this page':'Join the meeting'),
  out&&h('p',{class:'consent'},`Muster, an AI teammate, listens to the call. What people say is written down by Recall.ai, an outside service, and kept with this meeting. Make sure everyone on the call knows.`),
  !info.ended&&!out&&h('p',{class:'consent'},'Muster, an AI teammate, listens to this meeting. What people say is written down and kept with the meeting. Your browser may send your speech to its maker (such as Google) to turn it into text.',!Ears.supported&&h('b',{},' This browser can\'t write down speech, so Muster won\'t hear you. Use Chrome or Edge, or type in the chat.')));
 app.replaceChildren(h('main',{class:'lobby'+(info.ended||out?' solo':'')},!info.ended&&!out&&h('div',{class:'preview'},h('div',{class:'pv'},vid,hint,h('div',{class:'pvb'},mic,cam)),h('div',{class:'sel'},ms,cs)),form));
 if(!info.ended&&!out){draw();if(!M.mic)get('audio');if(!M.cam)get('video')}
 (name.value?form.querySelector('.go'):name).focus()}

function notice(title,text,...more){app.replaceChildren(h('main',{class:'notice'},h('h1',{},title),h('p',{},text),h('div',{class:'row'},more.filter(Boolean))))}

function connect(){
 const ws=M.ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws/meet`);let refused=false;
 ws.onopen=()=>tx({type:'join',meeting:M.id,name:M.name,code:store.get('code'),pass:session.get('pass-'+M.id),audio:!!M.mic&&M.micOn,video:!!M.cam&&M.camOn});
 ws.onmessage=async e=>{const m=JSON.parse(e.data);
  if(m.type==='wait')notice('Waiting to be let in','Someone from the team will let you in soon.',h('button',{class:'btn ghost',onclick:()=>location.reload()},'Cancel'));
  else if(m.type==='refused'){refused=true;if(M.joined)return bye(m.reason.replace(/\.$/,''),'Thanks for joining.',true);if(m.code==='code')store.set('code','');lobby(M.id,m.reason)}
  else if(m.type==='welcome'){M.me=m.you;session.set('pass-'+M.id,m.you.pass);M.tries=0;M.lines=m.lines;M.outputs=m.outputs;M.s=m.state;const back=M.joined;M.joined=true;
   if(m.state.endedAt)return record();
   call.close();M.streams.clear();call.ice=m.ice;await call.use(M.mic,M.share||M.cam);room();media();if(back)toast('You\'re back in the meeting.');for(const id of m.call)call.connect(id)}
  else if(m.type==='signal')call.signal(m.from,m.data).catch(x=>console.warn('call set-up',x));
  else if(m.type==='left'){call.drop(m.id);M.streams.delete(m.id);tiles()}
  else if(m.type==='state')state(m.state);
  else if(m.type==='line'){M.lines.push(m.line);newLine(m.line)}
  else if(m.type==='speak')Voice.say(m);
  else if(m.type==='hush')Voice.hush();
  else if(m.type==='output'){M.outputs[m.taskId]=m.output}
  else if(m.type==='waiting'){M.waiting=m.people;knocks()}
  else if(m.type==='problem')toast(m.text)};
 ws.onclose=()=>{if(refused||M.done||M.ws!==ws)return;
  if(!M.joined){const b=document.querySelector('.go');if(b)b.disabled=false;const er=document.querySelector('.err');if(er)er.textContent='Could not reach the meeting. Check your connection and try again.';else lobby(M.id,'The connection dropped. Please join again.');return}
  document.body.classList.add('offline');setTimeout(connect,Math.min(10000,600*2**M.tries++))};
}
function bye(title,text,over){M.done=true;if(M.ws)M.ws.close();call.close();Ears.stop();Voice.hush();for(const t of[M.mic,M.cam,M.share])if(t)t.stop();document.body.classList.remove('offline');
 notice(title,text||'',!over&&h('a',{class:'btn',href:location.pathname},'Rejoin'),h('a',{class:'btn ghost',href:'/meet'},'Go to meetings'))}

function state(s){const old=M.s;M.s=s;
 if(s.endedAt){if(!old.endedAt||!document.querySelector('.record')){call.close();Ears.stop();Voice.hush();for(const k of['mic','cam','share'])if(M[k]){M[k].stop();M[k]=null}}return record()}
 if(!document.querySelector('.call'))return;
 const planNew=s.plan&&s.plan.status==='proposed'&&(!old.plan||old.plan.id!==s.plan.id),work=s.tasks.some(t=>t.status==='review'&&!(old.tasks.find(o=>o.id===t.id)||{}).output&&(old.tasks.find(o=>o.id===t.id)||{}).status==='working');
 if((planNew||work)&&M.panel!=='work'&&innerWidth>900)panel('work');
 else if(planNew||work||s.approvals.length>old.approvals.length)M.workDot=true;
 draw();hear()}
function hear(){if(M.s&&!M.s.endedAt&&!M.s.external)Ears.listen(M.mic,M.s.listening&&M.micOn)}
function media(){if(M.s.external){draw();return}tx({type:'media',audio:!!M.mic&&M.micOn,video:!!M.share||(!!M.cam&&M.camOn),screen:!!M.share});draw();hear()}

// ---------- call screen ----------
let ui={};
function room(){
 document.title=M.s.title+' · Muster';document.body.classList.remove('offline');
 const b=(k,label,fn,cls='')=>ui[k]=h('button',{type:'button',class:'cb '+cls,onclick:fn,title:label,'aria-label':label});
 ui={};const ext=M.s.external;Voice.mute(!!ext); // Muster is heard in the outside call, not here too
 const bar=h('div',{class:'bar'},
  ext?h('div',{class:'grp'},b('share','Share Muster\'s screen',()=>tx({type:'share',on:!M.s.external.sharing}))):h('div',{class:'grp'},b('mic','Microphone',toggleMic),b('cam','Camera',toggleCam),navigator.mediaDevices&&navigator.mediaDevices.getDisplayMedia&&b('screen','Share your screen',toggleShare)),
  h('div',{class:'grp'},b('muster','Call Muster in',()=>{if(Voice.busy||M.s.thinking||M.speaking)tx({type:'stop'});else tx({type:'summon'})},'wide')),
  h('div',{class:'grp'},['work','chat','people','notes'].map(k=>b('t-'+k,{work:'Plan and work',chat:'Chat and transcript',people:'People',notes:'Team notes'}[k],()=>panel(M.panel===k?null:k)))),
  h('div',{class:'grp'},b('leave','Leave',leave,'red')));
 app.replaceChildren(h('div',{class:'call'},
  h('header',{class:'top'},h('h1',{},M.s.title),ui.ear=h('button',{type:'button',class:'chip'}),h('span',{class:'gap'}),h('button',{type:'button',class:'chip',html:icon('link')+'<span>Copy link</span>',onclick:copy})),
  h('div',{class:'mid'},h('div',{class:'floor'},ext&&(ui.out=h('div',{class:'outside','aria-live':'polite'})),ui.stage=h('div',{class:'stage'}),h('div',{class:'capw'},ui.cap=h('div',{class:'cap','aria-live':'polite'})),ui.crew=h('div',{class:'crew','aria-label':'Agents'})),ui.side=h('aside',{class:'side',hidden:true})),
  ui.knock=h('div',{class:'knocks'}),bar));
 ui.ear.onclick=()=>{if(M.me.team)tx({type:'listening',on:!M.s.listening});else toast('Someone from the team can turn this off.')};
 Voice.onStart=it=>{M.speaking=it;caption(it.who,it.text);draw()};
 Voice.onEnd=()=>{M.speaking=null;if(window.Menagerie&&Menagerie.ready)Menagerie.guest.park();draw();capOff()};
 Ears.onWords((text,final)=>{if(final){M.words='';tx({type:'utterance',text})}else M.words=text;if(!M.speaking){if(text)caption('You',text);if(final||!text)capOff()}});
 Ears.onProblem(t=>toast(t,9000));
 new ResizeObserver(fit).observe(ui.stage);
 panel(innerWidth>1100?(ext?'people':'chat'):null);draw();knocks();
 if(!M.greeted){M.greeted=true;setTimeout(()=>caption('Tip','Say “Muster, join us” when you\'re ready.'),900);setTimeout(()=>{if(!M.speaking&&!M.words)ui.cap.replaceChildren()},8000)}}
let capT;function caption(who,text){clearTimeout(capT);if(ui.cap)ui.cap.replaceChildren(h('b',{},who),' '+text)}
function capOff(){clearTimeout(capT);capT=setTimeout(()=>{if(!M.speaking&&ui.cap)ui.cap.replaceChildren()},2200)}
async function copy(){try{await navigator.clipboard.writeText(location.origin+'/meet/'+M.id);toast('Link copied. Guests wait in the lobby until you let them in.')}catch(e){prompt('Copy this link',location.href)}}
async function toggleMic(){if(!M.mic){try{M.mic=await devices('audio');M.micOn=true;await call.use(M.mic,M.share||M.cam)}catch(e){return toast('Your browser is blocking the microphone. Allow it in the address bar.')}}else{M.micOn=!M.micOn;M.mic.enabled=M.micOn}media()}
async function toggleCam(){if(!M.cam){try{M.cam=await devices('video');M.camOn=true}catch(e){return toast('No camera, or your browser is blocking it.')}}else{M.camOn=!M.camOn;M.cam.enabled=M.camOn}await call.use(M.mic,M.share||M.cam);media()}
async function toggleShare(){
 if(M.share){M.share.stop();M.share=null}
 else{try{const s=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{max:15}},audio:false});M.share=s.getVideoTracks()[0];M.share.contentHint='detail';M.share.onended=()=>{if(M.share){M.share=null;call.use(M.mic,M.cam).then(media)}}}catch(e){return}}
 await call.use(M.mic,M.share||M.cam);media()}
function leave(){
 if(!M.me.team)return bye('You\'ve left the meeting');
 const s=M.s,working=M.s.tasks.filter(t=>t.status==='working').length;
 dialog('Leave the meeting?',h('p',{},s.external?'Ending it takes Muster out of the call and writes the record. The call itself carries on.':working?`${working===1?'One agent is':working+' agents are'} still working. They carry on either way, and the work will be on this page.`:'Ending it closes the call for everyone and writes the record.'),
  [h('button',{class:'btn',onclick:()=>{shut();bye('You\'ve left the meeting')}},'Just leave'),h('button',{class:'btn danger',onclick:()=>{shut();tx({type:'end'})}},'End for everyone')])}

/* How Muster is getting on in the Teams or Google Meet call, and what to do about it. */
function outside(){const x=M.s.external,t=M.me.team;if(!x||!ui.out)return;const app=x.platform;
 const say={joining:['Muster is on its way to the call','This can take a minute.'],lobby:['Let Muster in',`Muster is waiting in the lobby. In ${app}, open the people list and admit it. If ${app} warns that it may be a bot, that's Muster.`],in:['Muster is in the call','Say “Muster, join us” in the call when you\'re ready.'],left:['Muster has left the call',x.reason||''],failed:['Muster couldn\'t join',x.reason||'']}[x.status];
 ui.out.className='outside is-'+x.status;
 ui.out.replaceChildren(...[h('div',{},h('b',{},say[0]),h('span',{},say[1]),!x.voice&&h('span',{class:'warn'},'Muster has no voice in outside calls until a voice key (MiniMax or ElevenLabs) is added on the server. Its words show on its video tile instead.')),
  t&&(x.status==='left'||x.status==='failed')&&h('button',{class:'btn sm',onclick:()=>tx({type:'resend'})},'Send Muster again')].filter(Boolean))}
function draw(){
 if(!ui.stage||!ui.stage.isConnected)return;const s=M.s;outside();
 if(ui.share){const on=s.external.sharing;ui.share.innerHTML=icon('screen')+`<span>${on?'Stop sharing':'Share Muster\'s screen'}</span>`;ui.share.title=on?'Stop sharing':'Share Muster\'s screen';ui.share.setAttribute('aria-label',ui.share.title);ui.share.classList.toggle('on',on);ui.share.disabled=!M.me.team||s.external.status!=='in'}
 const a=M.mic&&M.micOn,v=M.cam&&M.camOn,set=(k,html,off,on,label)=>{const x=ui[k];if(!x)return;x.innerHTML=html;x.classList.toggle('off',!!off);x.classList.toggle('on',!!on);if(label){x.title=label;x.setAttribute('aria-label',label)}};
 set('mic',icon('mic',!a),!a,0,a?'Mute':'Unmute');set('cam',icon('cam',!v),!v,0,v?'Turn camera off':'Turn camera on');set('screen',icon('screen'),0,M.share,M.share?'Stop sharing':'Share your screen');set('leave',icon('leave'));
 const busy=s.thinking||M.speaking;
 set('muster',busy?icon('stop')+'<span>Stop talking</span>':icon('paw')+`<span>${s.muster==='in'?'Ask Muster':'Call Muster in'}</span>`,0,s.muster==='in'&&!busy,busy?'Stop talking':s.muster==='in'?'Ask Muster to speak':'Call Muster in');
 const todo=s.tasks.filter(t=>t.status==='review').length+s.approvals.length+(s.site&&!s.site.live&&s.site.preview==='ready'?1:0)+(s.plan&&s.plan.status==='proposed'?1:0);
 set('t-work',icon('work')+(todo?`<i>${todo}</i>`:''),0,M.panel==='work');set('t-chat',icon('chat')+(M.unread?`<i>${M.unread>9?'9+':M.unread}</i>`:''),0,M.panel==='chat');set('t-people',icon('people')+(M.waiting.length&&M.me.team?`<i>${M.waiting.length}</i>`:''),0,M.panel==='people');set('t-notes',icon('notes'),0,M.panel==='notes');
 ui.ear.className='chip'+(s.listening?' live':' muted');ui.ear.innerHTML=icon('ear',!s.listening)+`<span>${s.listening?'Muster is listening':'Listening is off'}</span>`;ui.ear.title=M.me.team?(s.listening?'Turn Muster\'s listening off':'Turn Muster\'s listening on'):'';
 Kelpie.mood=M.speaking&&M.speaking.who==='Muster'?'talk':s.thinking?'think':s.muster==='in'?'listen':'idle';
 tiles();if(M.panel&&M.panel!=='notes'&&M.panel!=='chat')side()}

function tiles(){
 if(!ui.stage)return;const s=M.s,want=new Map();
 const sharer=s.people.find(p=>p.screen);
 const seen=s.external?[]:s.people;for(const p of seen)want.set(p.id,p);
 for(const el of[...ui.stage.children])if(el.dataset.p&&!want.has(el.dataset.p))el.remove();
 for(const p of seen){const me=p.id===M.me.id;let el=ui.stage.querySelector(`[data-p="${p.id}"]`);
  if(!el){el=h('div',{class:'tile','data-p':p.id},h('div',{class:'face'},initials(p.name)),h('video',{autoplay:true,playsInline:true,muted:me}),h('div',{class:'tag'}));ui.stage.append(el)}
  const vid=el.querySelector('video'),src=me?(p.video?(M.share||M.cam):null):M.streams.get(p.id);
  if(me){if(vid._t!==src){vid._t=src;vid.srcObject=src?new MediaStream([src]):null}}else if(src&&vid.srcObject!==src){vid.srcObject=src;vid.play().catch(()=>{})}
  el.classList.toggle('video',p.video);el.classList.toggle('mirror',me&&!p.screen);el.classList.toggle('screen',p.screen);
  const label=(me?'You':p.name)+(p.screen?' (sharing)':'');el.querySelector('.tag').innerHTML=(p.audio?'':icon('mic',true))+`<span>${esc(label)}</span>`}
 let mt=ui.stage.querySelector('.muster');
 if(!mt){mt=h('div',{class:'tile muster'},h('div',{class:'tag'}));ui.stage.append(mt);Kelpie.mount(mt)}
 const inn=s.muster==='in',talk=M.speaking&&M.speaking.who==='Muster';mt.classList.toggle('in',inn);mt.classList.toggle('talk',!!talk);
 mt.querySelector('.tag').innerHTML=`<span>Muster</span><em>${talk?'speaking':s.thinking?'thinking':!s.listening?'not listening':inn?'in the conversation':'listening quietly'}</em>`;
 ui.stage.append(mt);ui.stage.classList.toggle('sharing',!!sharer);
 const ids=new Set(s.tasks.map(t=>String(t.id)));for(const el of[...ui.crew.children])if(!ids.has(el.dataset.t))el.remove();
 for(const t of s.tasks){let el=ui.crew.querySelector(`[data-t="${t.id}"]`);
  if(!el){const img=window.Menagerie&&Menagerie.still(t.agentId,t.family,192);el=h('button',{type:'button',class:'mate','data-t':String(t.id),onclick:()=>openTask(t.id)},h('div',{class:'cam'},img?h('img',{src:img,alt:''}):initials(t.name),h('b',{hidden:true})),h('strong',{},t.name),h('small',{}));ui.crew.append(el)}
  const sp=M.speaking&&M.speaking.taskId===t.id;el.dataset.st=t.status;el.classList.toggle('talk',!!sp);el.querySelector('small').textContent=sp?'speaking':STAT[t.status];
  if(sp&&window.Menagerie&&Menagerie.ready&&Menagerie.guest.home!==el.firstChild){Menagerie.guest.show(el.firstChild,t.agentId,t.family);Menagerie.guest.talking=true}}
 ui.crew.hidden=!s.tasks.length;fit()}
const STAT={working:'working',review:'ready to review',approved:'approved',failed:'could not finish',interrupted:'stopped'};
/* Pick the number of columns that makes the tiles largest. */
function fit(){const g=ui.stage;if(!g||!g.isConnected||g.classList.contains('sharing'))return;const n=g.children.length,w=g.clientWidth,H=g.clientHeight,gap=10;let best=[0,1];
 for(let c=1;c<=n;c++){const r=Math.ceil(n/c),tw=Math.min((w-gap*(c-1))/c,((H-gap*(r-1))/r)*16/9);if(tw>best[0])best=[tw,c]}
 g.style.setProperty('--tw',Math.max(110,Math.floor(best[0]))+'px')}
setInterval(()=>{for(const[id,p]of call.peers){const r=p.slots&&p.slots.audio.receiver,x=r&&r.getSynchronizationSources?r.getSynchronizationSources()[0]:null;const el=document.querySelector(`[data-p="${id}"]`);if(el)el.classList.toggle('talk',!!x&&(x.audioLevel||0)>.02)}},250);
Ears.onLevel=v=>{const el=M.me&&document.querySelector(`[data-p="${M.me.id}"]`);if(el)el.classList.toggle('talk',M.micOn&&v>.02)};

function knocks(){if(!ui.knock)return;ui.knock.replaceChildren(...(M.me.team?M.waiting:[]).slice(0,3).map(p=>h('div',{class:'knock'},h('span',{},h('b',{},p.name),' wants to join'),h('button',{class:'btn sm',onclick:()=>tx({type:'admit',id:p.id})},'Let in'),h('button',{class:'btn sm ghost',onclick:()=>tx({type:'deny',id:p.id})},'No'))));draw()}

// ---------- side panel ----------
function panel(k){M.panel=k;ui.side.hidden=!k;if(k==='chat')M.unread=0;if(k)side(true);draw();fit()}
function side(fresh){
 const k=M.panel,s=M.s;if(!k||!ui.side)return;
 const head=h('div',{class:'sh'},h('h2',{},{work:'Plan and work',chat:'Chat and transcript',people:'People',notes:'Team notes'}[k]),h('button',{type:'button',class:'x','aria-label':'Close',html:icon('close'),onclick:()=>panel(null)}));
 if(k==='chat'){const log=h('div',{class:'log'},M.lines.map(lineEl)),inp=h('input',{placeholder:'Message everyone, or ask Muster',maxLength:4000,'aria-label':'Message'});
  ui.log=log;ui.side.replaceChildren(head,log,h('form',{class:'say',onsubmit:e=>{e.preventDefault();const t=inp.value.trim();if(t){tx({type:'chat',text:t});inp.value=''}}},inp,h('button',{class:'btn sm'},'Send')));log.scrollTop=log.scrollHeight}
 else if(k==='people')ui.side.replaceChildren(head,h('div',{class:'body'},M.me.team&&M.waiting.map(p=>h('div',{class:'prow'},h('span',{class:'dot'},initials(p.name)),h('span',{},p.name,h('small',{},'waiting')),h('button',{class:'btn sm',onclick:()=>tx({type:'admit',id:p.id})},'Let in'))),
  s.external&&[h('h3',{},`In the ${s.external.platform} call`),h('p',{class:'empty'},M.me.team?'Allow the people who may agree plans and approve work by voice. Names in the call aren\'t checked, so only allow people you recognise.':'The team chooses who may agree plans and approve work by voice.'),s.external.people.length?s.external.people.map(p=>h('div',{class:'prow'},h('span',{class:'dot'},initials(p.name)),h('span',{},p.name,h('small',{},p.team?'can approve':'can talk to Muster')),M.me.team&&h('button',{class:'btn sm ghost',onclick:()=>tx({type:'trust',id:p.id,on:!p.team})},p.team?'Remove':'Allow'))):h('p',{class:'empty'},'Nobody yet.'),h('h3',{},'On this page')],
  s.people.map(p=>h('div',{class:'prow'},h('span',{class:'dot'},initials(p.name)),h('span',{},p.name+(p.id===M.me.id?' (you)':''),h('small',{},p.team?'team':'guest')))),h('div',{class:'prow'},h('span',{class:'dot m'},'M'),h('span',{},'Muster',h('small',{},s.muster==='in'?'in the conversation':'listening quietly'))),s.tasks.map(t=>h('div',{class:'prow'},h('span',{class:'dot a'},initials(t.name)),h('span',{},t.name,h('small',{},'agent, '+STAT[t.status]))))));
 else if(k==='notes'){if(!fresh)return;const ta=h('textarea',{'aria-label':'Team notes',readOnly:!M.me.team,placeholder:'What the team has already written. Muster and the agents work from this.'});ta.value=s.notes;let t;const st=h('small',{class:'saved'});
  ta.oninput=()=>{st.textContent='';clearTimeout(t);t=setTimeout(()=>{tx({type:'notes',text:ta.value});st.textContent='Saved'},700)};ui.side.replaceChildren(head,h('div',{class:'body notes'},h('p',{},'Muster and the agents read these notes before they speak or start work.'),ta,st))}
 else{const y=ui.side.querySelector('.body');const top=y?y.scrollTop:0,b=h('div',{class:'body'},workEls());ui.side.replaceChildren(head,b);b.scrollTop=top}}
function workEls(){const s=M.s,p=s.plan,t=M.me.team,out=[];
 const w=s.site;if(w){const l=w.live,st=l?l.state:w.preview,link=l?l.url:w.previewUrl,busy=s.tasks.some(x=>x.build&&x.status==='working');
  out.push(h('section',{class:'box'+(!l&&st==='ready'&&!busy?' warn':'')},h('h3',{},l?{waiting:'Going live',ready:'It\'s live',failed:'The live site didn\'t build',none:'Approved, but not seen live yet'}[st]:{waiting:'Making a preview',ready:'Preview ready to try',failed:'The preview didn\'t build',none:'No preview appeared'}[st]),
   h('p',{},l?`Approved by ${l.by}.`+(st==='failed'||st==='none'?' Check the project in Vercel.':''):st==='ready'?(busy?'An agent is building a newer version.':'Not live yet. Try it first.'):st==='waiting'?'This usually takes a few minutes.':st==='failed'?'Copy the error from Vercel and send the work back with it.':'Check that Vercel is connected to the repository.'),
   h('div',{class:'row'},link&&/^https:\/\//.test(link)&&h('a',{class:'btn sm',href:link,target:'_blank',rel:'noopener'},l?'Open the site':'Open the preview'),!l&&st==='ready'&&!busy&&t&&h('button',{class:'btn sm ghost',onclick:()=>askLive(w)},'Go live'),h('a',{href:w.pr.url,target:'_blank',rel:'noopener'},'See the code'))))}
 for(const a of s.approvals){const task=s.tasks.find(x=>x.id===a.taskId);out.push(h('section',{class:'box warn'},h('h3',{},`${task?task.name:'An agent'} asks to run “${a.tool}”`),h('p',{},a.risk==='destructive'?'This can\'t be undone.':'This changes something outside the meeting.'),h('details',{},h('summary',{},'What it will send'),h('pre',{},a.input)),t?h('div',{class:'row'},h('button',{class:'btn sm',onclick:()=>tx({type:'approval',id:a.id,ok:true})},'Allow'),h('button',{class:'btn sm ghost',onclick:()=>tx({type:'approval',id:a.id,ok:false})},'Don\'t allow')):h('small',{},'Waiting for the team.')))}
 if(p&&p.status==='proposed')out.push(h('section',{class:'box plan'},h('h3',{},'Muster\'s plan'),h('p',{},p.goal),h('ul',{class:'asg'},p.assignments.map(a=>{const img=window.Menagerie&&Menagerie.still(a.agentId,a.family,192);return h('li',{},img&&h('img',{src:img,alt:''}),h('div',{},h('b',{},a.name),h('span',{},a.task),h('small',{},(a.build?'Builds: ':'Hands over: ')+a.deliverable),a.buildsOn&&h('small',{},'After: '+a.buildsOn.map(n=>p.assignments[n-1].name).join(', '))))})),
  t?h('div',{class:'row'},h('button',{class:'btn sm',onclick:()=>tx({type:'plan',id:p.id,ok:true})},'Agree and start'),h('button',{class:'btn sm ghost',onclick:()=>tx({type:'plan',id:p.id,ok:false})},'Not yet')):h('small',{},'The team agrees the plan.')));
 for(const st of['review','working','failed','interrupted','approved'])for(const x of s.tasks.filter(q=>q.status===st))out.push(h('button',{type:'button',class:'box task','data-st':st,onclick:()=>openTask(x.id)},h('b',{},x.name),h('span',{},x.deliverable),h('small',{},(x.step||STAT[st])+(st==='approved'&&x.reviewedBy?` by ${x.reviewedBy}`:'')+(x.round>1?`, version ${x.round}`:''))));
 const tr=s.traces||[],two=s.tasks.filter(x=>M.outputs[x.id]&&x.status!=='working').length>1;
 if(tr.length||two){const bad=tr.some(x=>x.gaps||x.state==='failed'),busy=tr.some(x=>x.state==='checking');
  out.push(h('section',{class:'box trace'+(bad?' warn':'')},h('h3',{},'Does the work line up?'),tr.length?h('ul',{class:'asg'},tr.map(x=>h('li',{},h('div',{},h('span',{},x.title),h('small',{},x.state==='checking'?'Checking now':x.state==='failed'?'Not checked. '+x.error:x.redoing?'Being redone, then checked again':`${x.covered} of ${x.total} items covered, ${x.gaps?x.gaps+' to look at':'no gaps'}`))))):h('p',{},'Check every finished piece of work against the first one, such as the requirements.'),
   h('div',{class:'row'},tr.length&&h('button',{class:'btn sm',onclick:openMatrix},'Open the matrix'),t&&two&&!busy&&h('button',{class:'btn sm ghost',onclick:()=>tx({type:'trace'})},tr.length?'Check again':'Check it'))))}
 if(!out.length)out.push(h('p',{class:'empty'},'No plan yet. Say “Muster, join us”, talk through what you need, and Muster will suggest which agents to bring in.'));
 return out}
function askLive(w){dialog('Put this version live?',[h('p',{},'Anyone who can open the live site will see it. This merges the code into the main branch, and any database changes run on the live database.'),h('p',{},'Only do this once you have tried the preview.')],[h('button',{class:'btn',onclick:()=>{tx({type:'golive',sha:w.sha});shut()}},'Go live'),h('button',{class:'btn ghost',onclick:shut},'Not yet')])}
function lineEl(l){if(l.kind==='note')return h('p',{class:'ln note'},l.text);return h('div',{class:'ln '+l.kind},h('div',{},h('b',{},l.who),h('time',{},time(l.at)),l.kind==='voice'&&h('small',{},'spoken')),h('p',{},l.text))}
function newLine(l){const log=ui.log;if(M.panel==='chat'&&log&&log.isConnected){const end=log.scrollHeight-log.scrollTop-log.clientHeight<80;log.append(lineEl(l));if(end)log.scrollTop=log.scrollHeight}else if(l.kind!=='note'&&ui.stage){M.unread++;draw()}
 if(l.kind==='voice'&&M.me&&l.who!==M.me.name&&!M.speaking&&ui.cap&&ui.cap.isConnected){caption(l.who,l.text);capOff()}}

// ---------- outputs ----------
let dlg=null;const shut=()=>{if(dlg){dlg.close();dlg.remove();dlg=null}};
function dialog(title,body,buttons,wide){shut();dlg=h('dialog',{class:wide?'wide':''},h('div',{class:'sh'},h('h2',{},title),h('button',{type:'button',class:'x','aria-label':'Close',html:icon('close'),onclick:shut})),h('div',{class:'body'},body),buttons&&h('div',{class:'row foot'},buttons));dlg.oncancel=e=>{e.preventDefault();shut()};document.body.append(dlg);dlg.showModal()}
const download=(name,text)=>{const u=URL.createObjectURL(new Blob([text],{type:'text/markdown'}));h('a',{href:u,download:name.replace(/[^\w -]/g,'').slice(0,80)+'.md'}).click();setTimeout(()=>URL.revokeObjectURL(u),2000)};
function openMatrix(){const text=M.outputs[0]||'',btns=[];
 if(M.me.team&&M.s.external&&M.s.external.status==='in')btns.push(h('button',{class:'btn ghost',onclick:()=>{tx({type:'share',on:true,id:0});shut()}},'Show in the call'));
 btns.push(h('button',{class:'btn ghost',onclick:()=>download('Traceability matrix - '+M.s.title,text)},'Download'));
 dialog('Does the work line up?',h('article',{class:'md sheet',html:md(text)}),btns,true)}
function openTask(id){const t=M.s.tasks.find(x=>x.id===id),text=M.outputs[id]||'';if(!t)return;
 const say=h('textarea',{rows:3,'aria-label':'What to change',placeholder:'What should change?',hidden:true});
 say.value=(M.s.traces||[]).filter(x=>x.to===id&&x.state==='done'&&!x.redoing&&x.ask).map(x=>'Fix what doesn\'t line up:\n'+x.ask).join('\n').slice(0,3900); // the gaps are a starting point the person can edit
 const back=h('button',{class:'btn ghost',onclick:()=>{if(say.hidden){say.hidden=false;say.focus();back.textContent='Send back with this comment';return}if(!say.value.trim())return say.focus();tx({type:'review',id,ok:false,comment:say.value});shut()}},'Send back');
 const btns=[];if(M.me.team&&t.status==='review')btns.push(h('button',{class:'btn',onclick:()=>{tx({type:'review',id,ok:true});shut()}},'Approve'),back);
 if(M.me.team&&(t.status==='failed'||t.status==='interrupted'))btns.push(h('button',{class:'btn',onclick:()=>{tx({type:'retry',id});shut()}},'Start again'));
 if(M.me.team&&text&&M.s.external&&M.s.external.status==='in')btns.push(h('button',{class:'btn ghost',onclick:()=>{tx({type:'share',on:true,id});shut()}},'Show in the call'));
 if(text)btns.push(h('button',{class:'btn ghost',onclick:()=>download(`${t.name} - ${t.deliverable}`,text)},'Download'));
 dialog(t.name,[h('details',{class:'ask',open:!text},h('summary',{},'What the agent was asked'),h('p',{},t.task),t.feedback.length>0&&h('p',{},h('b',{},'Sent back with: '),t.feedback[t.feedback.length-1])),t.status==='working'?h('p',{class:'empty'},text?'Working on a new version. This is the last one.':t.step?`Right now: ${t.step}.`:'Still working. The result will appear here.'):null,t.error&&h('p',{class:'err'},t.error),text&&h('article',{class:'md sheet',html:md(text)}),say],btns,true)}

// ---------- after the meeting ----------
function record(){const s=M.s;document.title=s.title+' · Muster';document.body.classList.remove('offline');ui={};
 const y=document.querySelector('.record')?scrollY:0;
 app.replaceChildren(h('main',{class:'record'},h('a',{href:'/meet',class:'linkish'},'All meetings'),h('h1',{},s.title),h('p',{class:'when'},`${day(s.createdAt)}, ${time(s.createdAt)} to ${time(s.endedAt)}`),
  h('div',{class:'cols'},h('div',{},s.summary?h('article',{class:'md card',html:md(s.summary)}):h('div',{class:'card empty'},'Muster is writing the record…'),h('details',{class:'card'},h('summary',{},'Full transcript'),M.lines.map(lineEl))),h('div',{class:'body'},h('h2',{},'Agents\' work'),s.tasks.length||s.approvals.length?workEls():h('p',{class:'empty'},'No agents were brought in.')))));scrollTo(0,y)}

const id=(location.pathname.match(/^\/meet\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/)||[])[1];
if(id)lobby(id);else if(/^\/meet\/?$/.test(location.pathname))home();else notice('That link doesn\'t work','Check the link, or ask for a new one.',h('a',{class:'btn',href:'/meet'},'Go to meetings'));
})();
