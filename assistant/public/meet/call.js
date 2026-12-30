/* The call itself: one direct connection from this browser to each other person's browser.
   The person who arrives makes the offers, so two browsers never offer at the same time. Every connection has one audio
   and one video slot from the start, so turning a camera on or sharing a screen just swaps what goes down the slot. */
window.Call=class{
 constructor({send,onStream,onStatus}){Object.assign(this,{send,onStream,onStatus});this.peers=new Map();this.ice=[];this.audio=null;this.video=null}
 peer(id,mine){
  const pc=new RTCPeerConnection({iceServers:this.ice});
  const p={pc,mine,queue:[],stream:new MediaStream(),slots:null};this.peers.set(id,p);
  pc.onicecandidate=e=>{if(e.candidate)this.send(id,{candidate:e.candidate})};
  pc.ontrack=e=>{p.stream.addTrack(e.track);this.onStream(id,p.stream)};
  pc.onconnectionstatechange=()=>{this.onStatus(id,pc.connectionState);
   if(pc.connectionState==='failed'&&mine&&this.peers.get(id)===p)this.offer(id,p,true).catch(()=>{})};
  return p;
 }
 async offer(id,p,restart){const o=await p.pc.createOffer({iceRestart:!!restart});await p.pc.setLocalDescription(o);this.send(id,{sdp:p.pc.localDescription})}
 async connect(id){
  const p=this.peer(id,true);
  p.slots={audio:p.pc.addTransceiver('audio',{direction:'sendrecv'}),video:p.pc.addTransceiver('video',{direction:'sendrecv'})};
  await this.fill(p);await this.offer(id,p);
 }
 async fill(p){if(!p.slots)return;await p.slots.audio.sender.replaceTrack(this.audio);await p.slots.video.sender.replaceTrack(this.video)}
 async signal(id,d){
  let p=this.peers.get(id);
  if(d.sdp){
   if(!p){if(d.sdp.type!=='offer')return;p=this.peer(id,false)}
   await p.pc.setRemoteDescription(d.sdp);
   if(d.sdp.type==='offer'){
    if(!p.slots){const[a,v]=p.pc.getTransceivers();a.direction=v.direction='sendrecv';p.slots={audio:a,video:v};await this.fill(p)}
    await p.pc.setLocalDescription(await p.pc.createAnswer());this.send(id,{sdp:p.pc.localDescription});
   }
   for(const c of p.queue.splice(0))await p.pc.addIceCandidate(c).catch(()=>{});
  }else if(d.candidate&&p){if(p.pc.remoteDescription)await p.pc.addIceCandidate(d.candidate).catch(()=>{});else p.queue.push(d.candidate)}
 }
 async use(audio,video){this.audio=audio;this.video=video;await Promise.all([...this.peers.values()].map(p=>this.fill(p)))}
 drop(id){const p=this.peers.get(id);if(p){this.peers.delete(id);p.pc.close()}}
 close(){for(const id of[...this.peers.keys()])this.drop(id)}
};
