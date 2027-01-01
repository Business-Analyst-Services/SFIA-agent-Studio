/* What a Teams or Google Meet call sees of Muster. A Recall.ai bot opens this page and streams it into the call:
   ?view=camera is Muster's video tile and its voice; ?view=screen is its shared screen, which is silent.
   The bot's browser has no 3D graphics, so Muster is drawn from two pictures (mouth shut and open). */
(function(){
'use strict';
const q=new URLSearchParams(location.search),screen=q.get('view')==='screen',id=location.pathname.split('/')[2],root=document.getElementById('stage');
let S=null,out={},now=null,tries=0;
const el=(tag,cls,...kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;e.append(...kids.filter(Boolean));return e};
const STAT={working:'working',review:'ready to review',approved:'approved',failed:'could not finish',interrupted:'stopped'};
const pic=n=>{const i=el('img',n);i.src=`/meet-assets/muster-${n}.png`;i.alt='';return i};
const state=el('p'),dog=el('div','dog',pic('shut'),pic('open'),state),side=el('div','side2'),show=el('div','show',dog,side),words=el('div','words'),paper=el('div','paper'),head=el('div','head');
let shown='';

function list(){const p=S.plan;
 if(p&&p.status==='proposed'){side.replaceChildren(el('h1','','The plan'),el('p','',p.goal),el('ul','',...p.assignments.slice(0,5).map(a=>el('li','',el('b','',a.name),el('span','',a.deliverable))),p.assignments.length>5&&el('li','',el('span','',`and ${p.assignments.length-5} more`))));return true}
 if(!S.tasks.length)return false;
 const order=['review','working','failed','interrupted','approved'],ts=[...S.tasks].sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status));
 side.replaceChildren(el('h1','','The crew'),el('ul','',...ts.slice(0,7).map(t=>el('li',now&&now.taskId===t.id?'talk':'',el('b','',t.name),el('span','',now&&now.taskId===t.id?'speaking':STAT[t.status]))),ts.length>7&&el('li','',el('span','',`and ${ts.length-7} more`))));return true}

function draw(){if(!S)return;
 const talk=now&&now.who==='Muster';
 state.textContent=S.endedAt?'finished':talk?'speaking':S.thinking?'thinking':!S.listening?'not listening':S.muster==='in'?'in the conversation':'listening quietly';
 dog.classList.toggle('talk',!!talk);side.hidden=!list();show.classList.toggle('split',!side.hidden);
 if(!now)words.replaceChildren(S.muster==='in'||S.tasks.length?'':'Say “Muster, join us” to bring me in.');
 if(!screen)return;
 const t=S.showing!=null&&!(S.plan&&S.plan.status==='proposed')?(S.showing===0?{id:0,name:'Traceability matrix',deliverable:'how the work lines up'}:S.tasks.find(x=>x.id===S.showing)):null,text=t&&out[t.id];
 if(text){const key=t.id+text;if(key!==shown){shown=key;const a=el('article','md sheet');a.innerHTML=md(text);paper.replaceChildren(a);paper.scrollTop=0;pause=Date.now()+12000;root.replaceChildren(head,paper)}
  head.replaceChildren(el('b','',t.name),t.deliverable+(t.status?', '+STAT[t.status]:''))}
 else if(shown||!show.isConnected){shown='';root.replaceChildren(show)}}
/* Long work scrolls by itself, about a screen every 25 seconds, then starts again. */
let pause=0;
if(screen)setInterval(()=>{if(!shown||Date.now()<pause)return;const end=paper.scrollHeight-paper.clientHeight;if(end<=0)return;
 if(paper.scrollTop>=end-1){if(pause){pause=Date.now()+12000;paper.scrollTop=0}}else{paper.scrollTop+=2;if(paper.scrollTop>=end-1)pause=Date.now()+12000}},100);
setInterval(()=>dog.classList.toggle('gape'),160);

Voice.onStart=it=>{now=it;words.replaceChildren(el('b','',it.who+': '),it.text);draw()};
Voice.onEnd=()=>{now=null;draw()};
function connect(){
 const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws/meet`);
 ws.onopen=()=>ws.send(JSON.stringify({type:'stage',meeting:id,key:q.get('key')}));
 ws.onmessage=e=>{const m=JSON.parse(e.data);
  if(m.type==='welcome'){tries=0;S=m.state;out=m.outputs;draw()}
  else if(m.type==='state'){S=m.state;draw()}
  else if(m.type==='output'){out[m.taskId]=m.output;draw()}
  else if(m.type==='speak'&&!screen)Voice.say(m);
  else if(m.type==='hush')Voice.hush()};
 ws.onclose=()=>setTimeout(connect,Math.min(10000,600*2**tries++))}
root.append(show);if(!screen)root.append(words);
connect();
})();
