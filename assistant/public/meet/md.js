/* Shared by the meeting page and Muster's page inside an outside call. */
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
/* Markdown from the agents. Everything is escaped first, so an output can never add its own HTML. */
function md(src){
 const inline=s=>esc(s).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g,'$1<em>$2</em>').replace(/&lt;br\s*\/?&gt;/g,'<br>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
 const out=[],lines=src.replace(/\r/g,'').split('\n');let i=0;
 const cells=l=>l.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim());
 while(i<lines.length){const l=lines[i];let m;
  if(/^\s*```/.test(l)){const b=[];i++;while(i<lines.length&&!/^\s*```/.test(lines[i]))b.push(lines[i++]);i++;out.push('<pre><code>'+esc(b.join('\n'))+'</code></pre>');continue}
  if((m=l.match(/^(#{1,6})\s+(.*)/))){const n=Math.min(6,m[1].length+1);out.push(`<h${n}>${inline(m[2])}</h${n}>`);i++;continue}
  if(/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)){out.push('<hr>');i++;continue}
  if(l.includes('|')&&/^\s*\|?\s*:?-{2,}/.test(lines[i+1]||'')){const head=cells(l);i+=2;const rows=[];while(i<lines.length&&lines[i].includes('|')&&lines[i].trim())rows.push(cells(lines[i++]));
   out.push('<div class="tbl"><table><thead><tr>'+head.map(c=>`<th>${inline(c)}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>`<td>${inline(c)}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>');continue}
  if((m=l.match(/^\s*(?:([-*+])|\d+[.)])\s+/))){const tag=m[1]?'ul':'ol',b=[];
   while(i<lines.length){const x=lines[i].match(/^(\s*)(?:([-*+])|\d+[.)])\s+(.*)/);if(x){b.push([x[1].length>1,x[3]]);i++}else if(/^\s{2,}\S/.test(lines[i])&&b.length){b[b.length-1][1]+=' '+lines[i].trim();i++}else break}
   out.push(`<${tag}>`+b.map(([sub,t])=>`<li${sub?' class="sub"':''}>${inline(t).replace(/^\[( |x)\]\s/i,(_,c)=>c===' '?'☐ ':'☑ ')}</li>`).join('')+`</${tag}>`);continue}
  if(/^\s*>/.test(l)){const b=[];while(i<lines.length&&/^\s*>/.test(lines[i]))b.push(lines[i++].replace(/^\s*>\s?/,''));out.push('<blockquote>'+inline(b.join(' '))+'</blockquote>');continue}
  if(!l.trim()){i++;continue}
  const b=[l];i++;while(i<lines.length&&lines[i].trim()&&!/^\s*(#{1,6}\s|```|>|[-*+]\s|\d+[.)]\s)/.test(lines[i])&&!lines[i].includes('|'))b.push(lines[i++]);
  out.push('<p>'+inline(b.join(' '))+'</p>')}
 return out.join('')}
