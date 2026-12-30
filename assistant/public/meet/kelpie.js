/* Muster's own tile: the low-poly kelpie from the site's front page (site/index.html), as a small live camera.
   Kelpie.mount(element) puts it in a tile; Kelpie.mood is 'idle', 'listen', 'think' or 'talk'. */
window.Kelpie=(function(){
 const K={mood:'idle',mount(){}};
 if(!window.THREE)return K;
 try{
  const T=THREE,rend=new T.WebGLRenderer({antialias:true,alpha:true});
  rend.setPixelRatio(Math.min(devicePixelRatio||1,2));rend.domElement.className='kelpie';rend.domElement.setAttribute('aria-hidden','true');
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(30,1,.1,60);cam.position.set(0,2.3,7.4);cam.lookAt(0,1.78,0);
  scene.add(new T.HemisphereLight(0xffe9c9,0x2a2216,.95));
  const key=new T.DirectionalLight(0xfff2dc,1.1);key.position.set(3,5,4);scene.add(key);
  const rim=new T.DirectionalLight(0xffb15c,.6);rim.position.set(-4,2.4,-3);scene.add(rim);
  const M=c=>new T.MeshStandardMaterial({color:c,flatShading:true,roughness:.85});
  const russet=M(0xa8502a),darkR=M(0x7a3216),tan=M(0xdf9f72),black=new T.MeshStandardMaterial({color:0x17100c,roughness:.3}),teal=M(0x0f6e64),brass=new T.MeshStandardMaterial({color:0xf2c14e,roughness:.3,metalness:.55});
  const add=(geo,mat,x,y,z,g,s)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);if(s)m.scale.set(...s);g.add(m);return m};
  const S=(r,a,b)=>new T.SphereGeometry(r,a,b);
  const dog=new T.Group();scene.add(dog);
  add(S(.8,7,5),russet,0,.64,-.52,dog,[1.18,.85,1.05]);
  const chest=add(S(.62,7,5),russet,0,1.1,.14,dog,[.95,1.28,.92]);
  add(S(.4,6,4),tan,0,1,.52,dog,[.8,1.15,.6]);
  for(const x of[-.3,.3]){add(new T.CylinderGeometry(.1,.12,1.1,6),russet,x,.56,.5,dog);add(S(.16,6,4),tan,x,.09,.64,dog,[1,.5,1.55])}
  for(const x of[-.55,.55])add(S(.18,6,4),tan,x,.09,.22,dog,[1,.5,1.6]);
  const tail=new T.Group();tail.position.set(.58,.42,-1.05);dog.add(tail);
  add(new T.CylinderGeometry(.07,.11,.85,6),russet,.18,.28,0,tail).rotation.z=-.95;
  add(new T.CylinderGeometry(.035,.07,.6,6),darkR,.6,.62,0,tail).rotation.z=-1.25;
  add(new T.CylinderGeometry(.3,.44,.75,7),russet,0,1.78,.26,dog);
  add(new T.TorusGeometry(.43,.09,8,14),teal,0,1.95,.27,dog).rotation.x=1.35;
  add(new T.CylinderGeometry(.11,.11,.05,10),brass,0,1.78,.58,dog).rotation.x=1.2;
  const head=new T.Group();head.position.set(0,2.48,.3);head.scale.setScalar(.66);dog.add(head);
  add(S(1.02,7,5),russet,0,0,0,head,[1,.9,.98]);
  for(const x of[-.45,.45])add(S(.47,6,4),tan,x,-.28,.46,head,[1,.72,.8]);
  add(new T.CylinderGeometry(.21,.44,1.25,6),russet,0,.1,1.1,head).rotation.x=Math.PI/2;
  add(S(.42,6,4),tan,0,-.14,1,head,[1.02,.72,1.45]);
  add(new T.DodecahedronGeometry(.115),black,0,.12,1.8,head);
  const mouth=add(new T.BoxGeometry(.3,.22,.16),black,0,-.3,1.38,head);mouth.scale.y=.12;
  const jaw=new T.Group();jaw.position.set(0,-.3,.5);head.add(jaw);
  add(new T.CylinderGeometry(.24,.28,.14,6),tan,0,-.12,.62,jaw).rotation.y=.5;
  const eyes=[-.43,.43].map(x=>{add(new T.BoxGeometry(.32,.09,.16),darkR,x,.57,.74,head).rotation.z=x>0?-.16:.16;return add(S(.16,10,8),black,x,.34,.78,head)});
  const ears=[.46,-.46].map(x=>{const e=new T.Group();e.position.set(x,.72,-.1);head.add(e);add(new T.ConeGeometry(.37,1,4),darkR,0,.4,0,e,[1,1,.6]);add(new T.ConeGeometry(.2,.58,4),tan,0,.34,.12,e,[1,1,.5]);return e});
  const still=matchMedia('(prefers-reduced-motion:reduce)').matches;
  let home=null,size='',t=0,last=0;
  K.mount=el=>{if(el&&home!==el){home=el;el.prepend(rend.domElement);size=''}};
  (function loop(now){requestAnimationFrame(loop);
   if(!home||!home.isConnected||now-last<30)return;
   const dt=Math.min(.1,(now-last)/1000);last=now;t+=dt;
   const w=home.clientWidth,h=home.clientHeight;if(!w||!h)return;
   if(size!==w+'x'+h){size=w+'x'+h;rend.setSize(w,h,false);cam.aspect=w/h;cam.position.z=7.4*Math.max(1,.8/cam.aspect);cam.updateProjectionMatrix()}
   const m=K.mood,talk=m==='talk',go=still?0:1;
   head.rotation.y+=((go*Math.sin(t*.5)*.14)-head.rotation.y)*.1;
   head.rotation.x+=(((m==='think'?-.2:.05)+go*Math.sin(t*.9)*.03)-head.rotation.x)*.1;
   head.rotation.z+=((m==='think'?.13:0)-head.rotation.z)*.1;
   const open=talk?Math.abs(Math.sin(t*13)):0;jaw.rotation.x=open*.22;mouth.scale.y=.12+open*.8;
   chest.scale.y=1.28+go*.024*Math.sin(t*2.1);
   tail.rotation.y=go*Math.sin(t*(m==='idle'?2.2:9))*(m==='idle'?.16:.45);
   const perk=m==='listen'?.22:0;ears[0].rotation.z=-.12-perk;ears[1].rotation.z=.12+perk;
   const blink=(t%4.1)>3.97?.1:1;eyes.forEach(e=>e.scale.y=blink);
   rend.render(scene,cam);
  })(0);
 }catch(e){}
 return K;
})();
