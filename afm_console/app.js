"use strict";
const $=id=>document.getElementById(id);
const form=$("settings"), fields=form.elements;
let key, n, state, pending, scores, maps, low, high, busy=false;
function status(value,mode=state){
  $("status").textContent=value;
  $("status").dataset.state=mode;
}
function reset(){
  key=null;n=0;state="ready";pending=null;scores=[];
  maps={raw:new Float32Array(512*1024)};
  low=Infinity;high=-Infinity;
  for(const id of ["raw","other","signal","radius"]){
    const c=$(id);c.getContext("2d").clearRect(0,0,c.width,c.height);
  }
  $("progress").value=0;
  $("events").replaceChildren();
  $("count").textContent="0 / 1,024 lines";
  $("blank").hidden=false;
  $("view").value="diagnostic";
  $("rawScale").textContent="Height in nm";
  $("simulated").textContent=$("truth").textContent="After completion";
  $("stage").textContent="Provisional";
  $("radiusNote").textContent="Estimated after completion for wear and fracture.";
  for(const id of ["alertLine","score","className","delay","rms"])$(id).textContent="—";
  compare();
}
function controls(){
  const active=["running","paused","diagnostic","starting"].includes(state);
  for(const input of form.elements)input.disabled=active;
  fields.tolerance.disabled=active||!fields.auto.checked;
  $("pause").disabled=pending!==null||!["running","paused"].includes(state);
  $("pause").textContent=state==="paused"?"Resume":"Pause";
  $("stop").disabled=!active||state==="starting"||pending==="stop";
  $("export").disabled=busy||!n||!["paused","complete","stopped"].includes(state);
}
function decode(s){
  const bytes=Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  return new Float32Array(bytes.buffer);
}
function drawMap(id,a,rows,stride,min,max){
  const ctx=$(id).getContext("2d"),im=ctx.createImageData(512,512);
  for(let y=0;y<rows;y++){
    for(let x=0;x<512;x++){
      const v=Math.max(0,Math.min(1,(a[y*512*stride+x]-min)/(max-min||1)));
      const i=4*(y*512+x);
      im.data[i]=16+239*Math.min(1,v*1.6);
      im.data[i+1]=12+228*Math.pow(v,1.3);
      im.data[i+2]=36+130*v*v*v;
      im.data[i+3]=255;
    }
  }
  ctx.putImageData(im,0,0);
}
function range(min,max){return min.toFixed(2)+" to "+max.toFixed(2)+" nm";}
function compare(){
  const layer=$("view").value,a=maps[layer],isScan=layer==="diagnostic";
  $("waiting").hidden=!!a;
  $("waiting").textContent=isScan?(fields.auto.checked?(["complete","stopped"].includes(state)?"No rescan requested":"Waiting for the first alert"):"Auto rescan off"):"Available after a complete scan";
  let min=low,max=high;
  if(a)for(const v of a){min=Math.min(v,min);max=Math.max(v,max);}
  if(n){
    drawMap("raw",maps.raw,Math.ceil(n/2),2,min,max);
    $("rawScale").textContent=range(min,max);
  }
  if(!a){
    $("other").getContext("2d").clearRect(0,0,512,512);
    $("otherScale").textContent=isScan?"Aligned to the original scan":"Estimated height in nm";
    return;
  }
  drawMap("other",a,512,1,min,max);
  $("otherScale").textContent=range(min,max)+(isScan?" · aligned 90°":" · estimated");
}
function plot(id,data,max,marker){
  const canvas=$(id),ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);
  ctx.strokeStyle="#b7c8ce";ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();
  ctx.strokeStyle="#086c68";ctx.lineWidth=2;ctx.beginPath();
  data.forEach((v,i)=>ctx.lineTo(i*(w-1)/1023,h-3-(h-6)*v/max));
  ctx.stroke();
  if(marker!==null){
    ctx.strokeStyle="#bd4715";ctx.beginPath();
    const x=marker*(w-1)/1023;ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
  }
}
function update(r){
  if(r.start!==n||r.n-n!==r.scores.length)throw Error("Unexpected line sequence.");
  key=r.key;state=r.state;
  if(r.image){
    const block=decode(r.image);
    maps.raw.set(block,n*512);
    for(const v of block){low=Math.min(low,v);high=Math.max(high,v);}
    $("blank").hidden=true;
  }
  n=r.n;scores.push(...r.scores);
  $("progress").value=n;
  $("count").textContent=n.toLocaleString("en-US")+" / 1,024 lines";
  $("alertLine").textContent=r.alert??"—";
  $("score").textContent=n?scores.at(-1).toFixed(3):"—";
  $("className").textContent=r.condition??"No alert";
  $("rms").textContent=r.rms==null?"—":r.rms.toFixed(3)+" nm";
  if(r.diagnostic){maps.diagnostic=decode(r.diagnostic);$("view").value="diagnostic";}
  if(r.surface){
    maps.surface=decode(r.surface);$("view").value="surface";
    $("stage").textContent="Final class";
    $("simulated").textContent=r.simulated;
    $("truth").textContent=r.onset<0?"Clean":r.onset;
    $("delay").textContent=r.onset<0?(r.alert===null?"No alert":"False alarm"):r.alert===null?"Missed":r.alert<r.onset?"Early alert":(r.alert-r.onset)+" lines";
    if(["Gradual wear","Fracture"].includes(r.condition)){
      const max=Math.max(...r.radius);
      plot("radius",r.radius,max,r.alert);
      $("radiusNote").textContent="Lines 0–1023 · 0 to "+max.toFixed(2)+" nm";
    }else $("radiusNote").textContent="Radius interpretation is limited to wear and fracture.";
  }
  plot("signal",scores,1,r.alert);
  compare();
  for(const e of r.log.slice($("events").children.length)){
    const li=document.createElement("li"),idx=document.createElement("b");
    idx.textContent=e.line??"—";li.append(idx,e.message);$("events").append(li);
    $("events").scrollTop=$("events").scrollHeight;
  }
  status(({running:"Scanning at 0°",diagnostic:"Acquiring 90° rescan…",paused:"Paused for review",complete:"Scan complete",stopped:"Scan stopped"})[state]);
}
async function request(action,settings){
  const res=await fetch("/scan",{method:"POST",headers:{"X-Local-App":"1","Content-Type":"application/json"},body:JSON.stringify({action,key,offset:n,settings})});
  if(!res.ok)throw Error((await res.json()).error||"Request failed.");
  return action==="export"?res.blob():res.json();
}
async function drive(action,settings){
  if(busy){pending=action;controls();return;}
  busy=true;
  try{
    do{
      controls();
      if(action==="next"&&n===992)status("Finishing scan and reconstructing…");
      update(await request(action,settings));settings=undefined;
      const moving=state==="running"||state==="diagnostic";
      if(pending==="stop"&&(moving||state==="paused"))action="stop";
      else if(pending==="pause"&&state==="running")action="pause";
      else action=moving?"next":null;
      if(state!=="diagnostic"||pending!=="pause")pending=null;
    }while(action);
  }catch(e){state="error";status(e.message);pending=null;}
  finally{busy=false;controls();}
}
form.onsubmit=e=>{
  e.preventDefault();if(busy)return;
  reset();state="starting";status("Preparing simulation…");
  drive("start",{sample:fields.sample.value,fault:fields.fault.value,pitch:+fields.pitch.value,seed:+fields.seed.value,auto:fields.auto.checked,tolerance:fields.auto.checked?+fields.tolerance.value:2});
};
fields.auto.onchange=()=>{controls();compare();};
$("pause").onclick=()=>drive(state==="paused"?"resume":"pause");
$("stop").onclick=()=>drive("stop");
$("view").onchange=compare;
$("export").onclick=async()=>{
  $("export").disabled=true;
  try{
    const url=URL.createObjectURL(await request("export"));
    const link=document.createElement("a");link.href=url;link.download="afm-"+key.slice(0,8)+".npz";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){status(e.message,"error");}finally{controls();}
};
reset();controls();
