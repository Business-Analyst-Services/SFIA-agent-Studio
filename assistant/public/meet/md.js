/* Shared by the meeting page and Muster's page inside an outside call. */
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
/* Words in a status, priority or result column get a colour. The first match wins, so "not met" is red before "met" is green. */
const PILL_COLUMN=/\b(status|state|priority|severity|impact|likelihood|result|rag|confidence|coverage|criticality|rating)\b/i;
/* A column under any other heading gets colours too when every cell is one of these, as in a traceability matrix. */
const PILL_WORD=/^(covered|partial|partly|missing|extreme|severe|critical|high|major|medium|moderate|minor|low|pass(ed)?|fail(ed)?|met|not met|partly met|blocked|done|in progress|not started|not aligned|checking|not checked)$/i,PILL_BLANK=/^(|-|–|—|n\/a|none|to confirm|tbc)$/i;
const PILLS=[['grey',/\b(not started|not run|n\/a|won'?t|none|to do|backlog)\b/i],['amber',/\b(part(ly|ial|ially)?|to confirm|tbc)\b/i],['red',/\b(must|high|critical|severe|extreme|major|fail(ed|ing|s)?|blocked|overdue|at risk|off track|red|not \w+|missing|rejected|breach(ed)?|sev(erity)? ?1|p1|urgent)\b/i],
 ['amber',/\b(should|medium|moderate|amber|in progress|in review|pending|draft|open|proposed|waiting|needs \w+|flaky|sev(erity)? ?2|p2)\b/i],['green',/\b(could|low|minor|done|pass(ed|es|ing)?|met|approved|complete(d)?|closed|resolved|green|on track|covered|agreed|ready|live|yes)\b/i]];
const pill=t=>`<span class="pill ${(PILLS.find(([,re])=>re.test(t))||['grey'])[0]}">${esc(t)}</span>`;
const CALLOUT={NOTE:['note','Next'],WARNING:['warning','Watch'],CAUTION:['caution','Risk'],IMPORTANT:['caution','Important'],TIP:['tip','Recommended']};
/* Blocks agents use besides plain Markdown. src/meet/formats.ts tells them how to write these. */
const BLOCK={
 tiles:(b,inline)=>'<div class="tiles">'+b.map(l=>l.split('|').map(c=>c.trim())).map(([label,value,note])=>`<div><small>${inline(label)}</small><b>${inline(value||'')}</b>${note?`<span>${inline(note)}</span>`:''}</div>`).join('')+'</div>',
 board:(b,inline)=>'<div class="board">'+b.map(l=>{const i=l.indexOf('|');return i<0?['',l]:[l.slice(0,i),l.slice(i+1)]}).map(([t,x])=>`<div>${t.trim()?`<b>${inline(t.trim())}</b>`:''}<span>${inline(x.trim())}</span></div>`).join('')+'</div>',
 flow:(b,inline)=>{const steps=[];for(const l of b){const br=l.match(/^\s*[-*]\s+(.*)/);if(br&&steps.length)steps[steps.length-1].br.push(br[1]);else{const m=l.trim().match(/^(start|end):\s*(.*)/i);steps.push({kind:m?m[1].toLowerCase():/\?$/.test(l.trim())?'decide':'',text:m?m[2]:l.trim(),br:[]})}}
  return '<ol class="flow">'+steps.map(s=>`<li class="${s.kind}"><div>${inline(s.text)}${s.br.length?'<ul>'+s.br.map(x=>`<li>${inline(x.replace(/^([^:]{1,24}):/,'**$1:**'))}</li>`).join('')+'</ul>':''}</div></li>`).join('')+'</ol>'},
 gherkin:b=>'<pre class="gherkin"><code>'+b.map(l=>esc(l).replace(/^(\s*)(Feature|Background|Scenario(?: Outline)?|Examples|Given|When|Then|And|But)\b/,'$1<b>$2</b>')).join('\n')+'</code></pre>',
 diff:b=>'<pre class="diff"><code>'+b.map(l=>/^\+/.test(l)?`<ins>${esc(l)}</ins>`:/^-/.test(l)?`<del>${esc(l)}</del>`:esc(l)).join('\n')+'</code></pre>'};
/* Markdown from the agents. Everything is escaped first, so an output can never add its own HTML. */
function md(src){
 const inline=s=>esc(s).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g,'$1<em>$2</em>').replace(/&lt;br\s*\/?&gt;/g,'<br>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
 const out=[],lines=src.replace(/\r/g,'').split('\n');let i=0;
 const cells=l=>l.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim());
 while(i<lines.length){const l=lines[i];let m;
  if(/^\s*```/.test(l)){const b=[],kind=l.trim().slice(3).trim().toLowerCase();i++;while(i<lines.length&&!/^\s*```/.test(lines[i]))b.push(lines[i++]);i++;
   if(Object.hasOwn(BLOCK,kind)){const f=/gherkin|diff/.test(kind)?b:b.filter(x=>x.trim());if(f.length)out.push(BLOCK[kind](f,inline));continue}
   out.push('<pre><code>'+esc(b.join('\n'))+'</code></pre>');continue}
  if((m=l.match(/^(#{1,6})\s+(.*)/))){const n=Math.min(6,m[1].length+1);const title=!out.length&&m[1].length===1;i++;let badge='',about='';
   if(title){const skip=()=>{while(i<lines.length&&!lines[i].trim())i++};let x;skip();if((x=(lines[i]||'').match(/^\**Status:\**\s*(.{1,40})$/i))){badge=pill(x[1].replace(/\*/g,'').trim());i++;skip()}
    const ds=(lines[i]||'').split('|').map(d=>d.replace(/\*\*/g,'').trim().match(/^([A-Z][^:|]{0,30}):\s+(.+)$/));if(badge&&ds.every(Boolean)){about='<p class="about">'+ds.map(d=>`<span><b>${esc(d[1])}</b> ${inline(d[2])}</span>`).join('')+'</p>';i++}}
   out.push(badge?`<div class="title"><h${n}>${inline(m[2])}</h${n}>${badge}</div>${about}`:`<h${n}>${inline(m[2])}</h${n}>`);continue}
  if(/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)){out.push('<hr>');i++;continue}
  if(l.includes('|')&&/^\s*\|?\s*:?-{2,}/.test(lines[i+1]||'')){const head=cells(l);i+=2;const rows=[];while(i<lines.length&&lines[i].includes('|')&&lines[i].trim())rows.push(cells(lines[i++]));
   const plain=c=>(c||'').replace(/\*/g,'').trim(),tint=head.map((c,n)=>PILL_COLUMN.test(c)||(rows.some(r=>PILL_WORD.test(plain(r[n])))&&rows.every(r=>PILL_WORD.test(plain(r[n]))||PILL_BLANK.test(plain(r[n]))))),cell=(c,n)=>tint[n]&&c&&c.length<=24&&!/[`\[<]/.test(c)?pill(c.replace(/\*/g,'')):inline(c);
   out.push(`<div class="tbl${head.length>6?' many':''}"><table><thead><tr>`+head.map(c=>`<th>${inline(c)}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map((c,n)=>`<td>${cell(c,n)}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>');continue}
  if((m=l.match(/^\s*(?:([-*+])|\d+[.)])\s+/))){const tag=m[1]?'ul':'ol',b=[];
   while(i<lines.length){const x=lines[i].match(/^(\s*)(?:([-*+])|\d+[.)])\s+(.*)/);if(x){b.push([x[1].length>1,x[3]]);i++}else if(/^\s{2,}\S/.test(lines[i])&&b.length){b[b.length-1][1]+=' '+lines[i].trim();i++}else break}
   out.push(`<${tag}>`+b.map(([sub,t])=>`<li${sub?' class="sub"':''}>${inline(t).replace(/^\[( |x)\]\s/i,(_,c)=>c===' '?'☐ ':'☑ ')}</li>`).join('')+`</${tag}>`);continue}
  if(/^\s*>/.test(l)){const b=[];while(i<lines.length&&/^\s*>/.test(lines[i]))b.push(lines[i++].replace(/^\s*>\s?/,''));const k=(b[0]||'').match(/^\[!(\w+)\]\s*(.*)/),c=k&&CALLOUT[k[1].toUpperCase()];if(c){b[0]=k[2];out.push(`<div class="callout ${c[0]}"><b>${c[1]}</b><span>${inline(b.join(' ').trim())}</span></div>`);continue}
   out.push('<blockquote>'+inline(b.join(' '))+'</blockquote>');continue}
  if(!l.trim()){i++;continue}
  const b=[l];i++;while(i<lines.length&&lines[i].trim()&&!/^\s*(#{1,6}\s|```|>|[-*+]\s|\d+[.)]\s)/.test(lines[i])&&!lines[i].includes('|'))b.push(lines[i++]);
  out.push('<p>'+inline(b.join(' '))+'</p>')}
 return out.join('')}
