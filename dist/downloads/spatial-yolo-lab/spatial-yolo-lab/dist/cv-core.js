/* Pure geometry, tracking and posture logic; no browser dependencies. */
(function(root){
const EDGES=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16]];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const valid=(p,t=.35)=>p&&p.inFrame!==false&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.score??0)>=t;
function angle(a,b,c){if(![a,b,c].every(p=>valid(p)))return null;const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y];const d=Math.hypot(...u)*Math.hypot(...v);return d<1e-6?null:Math.acos(clamp((u[0]*v[0]+u[1]*v[1])/d,-1,1))*180/Math.PI}
function posture2D(k){const legs=[];for(const [s,h,n,a] of [[5,11,13,15],[6,12,14,16]]){if(![k[s],k[h],k[n],k[a]].every(p=>valid(p,.4)))continue;const knee=angle(k[h],k[n],k[a]);const hip=angle(k[s],k[h],k[n]);const thigh=dist(k[h],k[n]);const shin=dist(k[n],k[a]);const upright=k[h].y>k[s].y&&Math.abs(k[h].x-k[s].x)<Math.abs(k[h].y-k[s].y)*1.3;const down=k[a].y>k[n].y&&k[n].y>=k[h].y-thigh*.3;const horizontal=Math.abs(k[n].y-k[h].y)<thigh*.72;const reliable=thigh>8&&shin>8;legs.push({knee,hip,upright,down,horizontal,reliable})}
if(!legs.length)return {label:'Chưa rõ',reason:'Cần thấy vai, hông, gối và cổ chân đủ rõ.',angles:[]};
const stand=legs.filter(l=>l.reliable&&l.upright&&l.down&&l.knee>153&&l.hip>148);
const sit=legs.filter(l=>l.reliable&&l.upright&&l.down&&l.knee>55&&l.knee<135&&l.hip>45&&l.hip<130&&l.horizontal);
const angles=legs.map(l=>Math.round(l.knee));if(stand.length&&sit.length)return{label:'Chưa rõ',reason:'Hai chân cho dấu hiệu khác nhau.',angles};
if(stand.length===legs.length)return{label:'Đứng',reason:'Thân tương đối thẳng, gối và hông duỗi.',angles};
if(sit.length===legs.length)return{label:'Có vẻ ngồi',reason:'Đùi gần ngang, hông và gối gập. Có thể nhầm với ngồi xổm/nhấc chân.',angles};
return{label:'Chưa rõ',reason:'Góc chiếu hoặc tư thế chưa đủ để kết luận đứng/ngồi.',angles}}
function bboxFromPose(k){const ps=k.filter(p=>valid(p,.25));if(ps.length<5)return null;const xs=ps.map(p=>p.x),ys=ps.map(p=>p.y);return[Math.min(...xs),Math.min(...ys),Math.max(8,Math.max(...xs)-Math.min(...xs)),Math.max(8,Math.max(...ys)-Math.min(...ys))]}
function iou(a,b){const w=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0])),h=Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));return w*h/(a[2]*a[3]+b[2]*b[3]-w*h||1)}
function samePerson(p,b){if(iou(p.bbox,b.bbox)<.1)return false;const head=p.keypoints?.[0],box=b.bbox;if(valid(head,.35))return head.x>=box[0]-.1*box[2]&&head.x<=box[0]+box[2]*1.1&&head.y>=box[1]-.1*box[3]&&head.y<=box[1]+box[3]*.65;return iou(p.bbox,box)>.55}
function poseAgreement(a,b){const pairs=[0,5,6,7,8,9,10,11,12].filter(i=>valid(a[i],.45)&&valid(b[i],.4));if(pairs.length<4)return Infinity;const bb=bboxFromPose(b);if(!bb)return Infinity;const scale=Math.max(25,Math.hypot(bb[2],bb[3])*.25,...[[5,6],[5,11],[6,12]].filter(([i,j])=>valid(b[i],.4)&&valid(b[j],.4)).map(([i,j])=>dist(b[i],b[j])));const errors=pairs.map(i=>dist(a[i],b[i])/scale).sort((a,b)=>a-b);return errors[Math.floor(errors.length/2)]}
function nms(items,threshold=.45){const out=[];for(const item of [...items].sort((a,b)=>b.score-a.score)){if(!out.some(o=>o.class===item.class&&iou(o.bbox,item.bbox)>threshold))out.push(item)}return out}
// Match all candidate pairs before updating any track. Use the last measured
// box for motion prediction so display smoothing cannot move the association gate.
function matchTracks(items, tracks, now) {
  const pairs = [];
  for (const item of items) {
    for (const track of tracks) {
      if (item.class !== track.class) continue;
      const moving = item.class === 'person' && track.motion;
      const horizon = Math.min(500, Math.max(0, now - track.seen));
      const box = moving ? [...track.motion.box] : track.bbox;
      if (moving) {
        box[0] += moving.vx * horizon;
        box[1] += moving.vy * horizon;
      }
      const delta = [0, 1].map(i => item.bbox[i] + item.bbox[i+2]/2 - box[i] - box[i+2]/2);
      const distance = Math.hypot(...delta) / Math.max(20, Math.hypot(box[2], box[3]));
      const score = iou(item.bbox, box) + Math.max(0, 1 - distance / .35) * .18;
      if (score > .13) pairs.push({item, track, score});
    }
  }
  const matches = new Map(), used = new Set();
  for (const {item, track} of pairs.sort((a,b) => b.score-a.score)) {
    if (matches.has(item) || used.has(track)) continue;
    matches.set(item, track);
    used.add(track);
  }
  return matches;
}

function updateMotion(track, box, now) {
  const previous = track.motion;
  const dt = now - track.seen;
  let vx = 0, vy = 0;
  if (previous && dt >= 10 && dt <= 1000) {
    const velocity = i => (box[i] + box[i+2]/2 - previous.box[i] - previous.box[i+2]/2) / dt;
    vx = .8 * velocity(0) + .2 * previous.vx;
    vy = .8 * velocity(1) + .2 * previous.vy;
  }
  track.motion = {box:[...box], vx, vy};
}

class Tracker{
 constructor(prefix,ttl){this.prefix=prefix;this.ttl=ttl;this.next=1;this.tracks=[]}
 clear(){this.tracks=[];this.next=1}
 update(items,now,{still=false,smooth=.55,partial=false}={}){this.expire(now);const used=new Set();const matches=matchTracks(items,this.tracks,now);
for(const item of items){let best=matches.get(item);
if(!best){best={...item,bbox:[...item.bbox],keypoints:item.keypoints?.map(p=>({...p})),id:this.prefix+this.next++,seen:now,count:0,posture:item.keypoints?{label:'Chưa rõ',reason:'Đang xác nhận tư thế.',angles:[]}:undefined};this.tracks.push(best)}else{const a=still?1:smooth;best.bbox=best.bbox.map((v,i)=>v*(1-a)+item.bbox[i]*a);if(item.keypoints)best.keypoints=item.keypoints.map((p,i)=>{const old=best.keypoints?.[i];return smoothPoint(old,p,a)});best.score=item.score;best.tile=item.tile;best.has3D=item.has3D;best.engine=item.engine;best.validation=item.validation||null;best.landmarks33=item.landmarks33?.map((p,i)=>smoothPoint(best.landmarks33?.[i],p,a))}
if(item.class==='person')updateMotion(best,item.bbox,now);best.seen=now;best.count++;best.missed=false;used.add(best.id);if(item.keypoints){const vote=posture(item.keypoints);if(vote.label==='Chưa rõ'||vote.support==='unknown'){best.candidate='';best.votes=0;best.posture=vote}else{if(best.candidate===vote.label)best.votes++;else{best.candidate=vote.label;best.votes=1}best.posture=still||best.votes>=3?vote:{label:'Chưa rõ',reason:'Đang xác nhận tư thế qua nhiều khung hình.',angles:vote.angles}}}}
if(!partial)for(const t of this.tracks)if(!used.has(t.id))t.missed=true;if(still&&!partial)this.tracks=this.tracks.filter(t=>used.has(t.id));return this.tracks}
 expire(now){this.tracks=this.tracks.filter(t=>now-t.seen<=this.ttl)}
}
const HEIGHTS={chair:.9,laptop:.32,bottle:.25,cup:.12,'dining table':.75,couch:.85,tv:.65,book:.24,'cell phone':.15,'potted plant':.55,backpack:.45,person:1.7,bus:3.1,car:1.5,truck:2.8,bicycle:1.1,motorcycle:1.1,dog:.5,cat:.3,bed:.65,refrigerator:1.7,oven:.8,keyboard:.04,mouse:.035};
function estimateDepth(track,cfg){const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));let pixels=track.bbox[3],height=track.heightOverride||(track.class==='person'?cfg.humanHeight:HEIGHTS[track.class])||.5,method='Chiều cao loại vật giả định';if(track.keypoints){const k=track.keypoints;const torsos=[[5,11],[6,12]].filter(([a,b])=>valid(k[a])&&valid(k[b])).map(([a,b])=>dist(k[a],k[b]));if(torsos.length){pixels=torsos.reduce((a,b)=>a+b,0)/torsos.length;height=cfg.humanHeight*.29;method='Tỉ lệ thân vai–hông giả định'}else if([5,6].every(i=>valid(k[i],.45))){pixels=dist(k[5],k[6]);height=cfg.humanHeight*.235;method='Bề rộng vai giả định · người trong khung một phần'}else if([3,4].every(i=>valid(k[i],.45))&&dist(k[3],k[4])>10){pixels=dist(k[3],k[4]);height=cfg.humanHeight*.09;method='Bề rộng đầu giả định · chỉ có mặt, độ sâu chưa đo'}else if([1,2].every(i=>valid(k[i],.45))&&dist(k[1],k[2])>10){pixels=dist(k[1],k[2]);height=cfg.humanHeight*.037;method='Khoảng mắt giả định · cận cảnh, độ sâu chưa đo'}else{height=cfg.humanHeight;method='Hộp người, độ sâu kém tin cậy'}}return {depth:clamp(f*height/Math.max(8,pixels),.45,15),f,method}}
function smoothPoint(old,p,a){if(!old||!valid(p,.25)||!valid(old,.25))return {...p};return{...p,x:old.x*(1-a)+p.x*a,y:old.y*(1-a)+p.y*a,local3D:finite3(p.local3D)&&finite3(old.local3D)?{x:old.local3D.x*(1-a)+p.local3D.x*a,y:old.local3D.y*(1-a)+p.local3D.y*a,z:old.local3D.z*(1-a)+p.local3D.z*a}:p.local3D}}
function lift(track,cfg,groundOffset=0,field=null){const estimate=estimateDepth(track,cfg),f=estimate.f,b=track.bbox;let depth=sampleDepth(field,b,cfg)||estimate.depth,method=field?'Depth Anything V2 · sâu tương đối':estimate.method;
const project=(p,z=depth)=>[(p.x-cfg.width/2)*z/f,cfg.cameraHeight-(p.y-cfg.height/2)*z/f-groundOffset,-z];let points,landmarks;const scale=cfg.humanHeight/1.7;
if(track.has3D&&track.keypoints){const k=track.keypoints,anchorIds=[11,12].every(i=>valid(k[i],.35))?[11,12]:[5,6];const anchors=anchorIds.map(i=>k[i]).filter(p=>finite3(p?.local3D));if(anchors.length){const pixel={x:anchors.reduce((s,p)=>s+p.x,0)/anchors.length,y:anchors.reduce((s,p)=>s+p.y,0)/anchors.length},local=mean3(anchors.map(p=>p.local3D));if(field)depth=sampleDepth(field,[pixel.x-8,pixel.y-8,16,16],cfg)||depth;const origin=project(pixel);const place=p=>({...p,inferred:(p.score||0)<.45,world:project(p,finite3(p.local3D)?Math.max(.2,depth+(p.local3D.z-local.z)*scale):depth)});points=k.map(place);landmarks=track.landmarks33?.map(place);method+=' + khớp GHUM 3D'} }
if(!points)points=track.keypoints?.map(p=>({...p,world:project(p),inferred:(p.score||0)<.45}));const bottom=project({x:b[0]+b[2]/2,y:b[1]+b[3]});let x=bottom[0],y=bottom[1],z=bottom[2],w=clamp(b[2]*depth/f,.06,5),h=clamp(b[3]*depth/f,.05,4),d=track.class==='person'?.3:clamp(w*.65,.06,1.6);if(track.has3D&&points){const ps=points.filter(p=>valid(p,.45)).map(p=>p.world);if(ps.length){const low=[0,1,2].map(i=>Math.min(...ps.map(p=>p[i]))),high=[0,1,2].map(i=>Math.max(...ps.map(p=>p[i])));x=(low[0]+high[0])/2;y=low[1];z=(low[2]+high[2])/2;w=Math.max(.12,high[0]-low[0]);h=Math.max(.15,high[1]-low[1]);d=Math.max(.15,high[2]-low[2])}}
for(const ps of [points,landmarks])ps?.forEach(p=>p.inFrame=Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.y>=0&&p.x<=cfg.width&&p.y<=cfg.height);return {...track,x,y,z,w,h,d,points,landmarks,depth,depthMethod:method,approximate:true}}
// Body-relative 3D, relative monocular depth and uncertainty-aware scene geometry.
const EDGES33=[[0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],[11,12],[11,13],[13,15],[15,17],[15,19],[15,21],[17,19],[12,14],[14,16],[16,18],[16,20],[16,22],[18,20],[11,23],[12,24],[23,24],[23,25],[25,27],[27,29],[29,31],[27,31],[24,26],[26,28],[28,30],[30,32],[28,32]];
const finite3=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);
const vector=(a,b)=>[a.x-b.x,a.y-b.y,a.z-b.z];
const length=v=>Math.hypot(...v);
function angle3(a,b,c){if(![a,b,c].every(p=>valid(p,.45)&&finite3(p.local3D)))return null;const u=vector(a.local3D,b.local3D),v=vector(c.local3D,b.local3D);return Math.acos(clamp(u.reduce((s,n,i)=>s+n*v[i],0)/(length(u)*length(v)||1),-1,1))*180/Math.PI}
const mean3=ps=>({x:ps.reduce((s,p)=>s+p.x,0)/ps.length,y:ps.reduce((s,p)=>s+p.y,0)/ps.length,z:ps.reduce((s,p)=>s+p.z,0)/ps.length});
function bodyPosture(k){
 if(!k.some(p=>finite3(p.local3D)))return posture2D(k);
 const angles=[],hips=[],legs=[];let support='unknown',base='Chưa rõ',reason='Chưa đủ khớp rõ để xác định tư thế chân.';
 for(const [s,h,n,a]of [[5,11,13,15],[6,12,14,16]]){const knee=angle3(k[h],k[n],k[a]),hip=angle3(k[s],k[h],k[n]);if(knee==null||hip==null)continue;const H=k[h].local3D,N=k[n].local3D,A=k[a].local3D;const thigh=length(vector(N,H)),shin=length(vector(A,N));if(thigh<.08||shin<.08)continue;legs.push({knee,hip,horizontal:Math.abs(N.y-H.y)/thigh<.68,down:A.y>H.y+.1,low:Math.abs(A.y-H.y)<shin*.9});angles.push(Math.round(knee));hips.push(Math.round(hip))}
 if(legs.length){if(legs.every(l=>l.knee>151&&l.hip>145&&l.down)){support='standing';base='Đứng';reason='Gối và hông tương đối duỗi theo khớp 3D.'}else if(legs.every(l=>l.knee<100&&l.hip<115&&l.low)){support='crouching';base='Có vẻ ngồi xổm';reason='Hông thấp gần cổ chân và đầu gối gập mạnh; chưa xác nhận điểm tựa.'}else if(legs.every(l=>l.knee>50&&l.knee<148&&l.hip>45&&l.hip<155&&l.horizontal)){support='sitting';base='Có vẻ ngồi';reason='Đùi gần ngang, gối và hông gập theo 3D; chưa xác nhận mặt ghế.'}}
 const goodTorso=[5,6,11,12].every(i=>valid(k[i],.45)&&finite3(k[i].local3D));let tilt=null,trunk='Chưa rõ thân',signedLean=null;
 if(goodTorso){const S=mean3([k[5].local3D,k[6].local3D]),H=mean3([k[11].local3D,k[12].local3D]),v=vector(S,H);tilt=Math.round(Math.acos(clamp(-v[1]/(length(v)||1),-1,1))*180/Math.PI);const r=vector(k[6].local3D,k[5].local3D),rl=Math.hypot(r[0],r[2]);const forward=rl>.05?(-r[2]*v[0]+r[0]*v[2])/rl:0,side=rl>.05?(r[0]*v[0]+r[2]*v[2])/rl:0;signedLean=Math.round(Math.atan2(forward,Math.max(.01,-v[1]))*180/Math.PI);trunk=tilt<18?'Thân thẳng':Math.abs(side)>Math.abs(forward)*1.15?'Nghiêng bên':forward>.07?'Cúi người':forward<-.07?'Ngả sau':'Nghiêng/ngả';
  const ankles=[15,16].filter(i=>valid(k[i],.5)&&finite3(k[i].local3D));if(tilt>68&&ankles.length&&legs.length){const A=mean3(ankles.map(i=>k[i].local3D)),axis=vector(S,A);if(Math.abs(axis[1])/(length(axis)||1)<.45&&legs.every(l=>l.knee>135)){support='lying';base='Có vẻ nằm';reason='Trục từ vai đến cổ chân gần ngang trong hệ camera.'}}
 }
 if(support==='unknown'&&legs.length===2){reason='Các góc chân chưa khớp mẫu đứng/ngồi; có thể đang bước hoặc chuyển tư thế.';if(Math.min(...angles)<135&&Math.max(...angles)>140&&legs.every(l=>l.down)){support='lunge';base='Có vẻ chùng chân';reason='Một gối gập rõ, chân còn lại duỗi hơn; có thể đang bước rộng hoặc chùng chân.'}}
 const visibleLower=[11,12,13,14,15,16].filter(i=>valid(k[i],.45)).length,occluded=visibleLower<5;
 let label=base;if(tilt!=null&&tilt>=18&&support!=='lying')label=(support==='unknown'?'':base+' · ')+trunk.toLowerCase();if(support==='unknown'&&occluded)label=tilt!=null?trunk+' · chân chưa rõ':'Nửa thân · chưa rõ';
 return {label,reason,angles,hips,support,trunk,tilt,signedLean,occluded,visibleLower,method:'3D joint geometry; heuristic, not ground truth',confidence:goodTorso&&legs.length===2?'khớp khá rõ':goodTorso?'một phần':'thấp'};
}
function analyzeOcclusion(person,objects){if(!person.keypoints)return null;const k=person.keypoints,hidden=[13,14,15,16].filter(i=>!valid(k[i],.45));if(!hidden.length)return null;const b=person.bbox,lower=[b[0],b[1]+b[3]*.4,b[2],b[3]*.6];const seat=objects.find(o=>['chair','couch','dining table'].includes(o.class)&&overlapFraction(lower,o.bbox)>.12);return {hiddenJoints:hidden,overlapId:seat?.id||null,description:seat?`Vùng chân chồng ảnh với ${seat.class==='chair'?'ghế':seat.class==='couch'?'sofa':'bàn'} ${seat.id}. Chân chưa rõ; chưa kết luận bị che hay ngồi.`:'Khớp chân thiếu rõ hoặc ngoài khung hình; không suy ra tư thế từ phần bị che.'}}
function overlapFraction(a,b){const w=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0])),h=Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));return w*h/Math.max(1,a[2]*a[3])}
function normalizeDepth(values,width,height,near=1.2,far=8){if(values.length!==width*height)throw Error('Kích thước bản đồ độ sâu không hợp lệ');const sorted=Array.from(values).filter(Number.isFinite).sort((a,b)=>a-b);if(sorted.length<values.length*.95)throw Error('Bản đồ độ sâu chứa quá nhiều giá trị không hợp lệ');const lo=sorted[Math.floor(sorted.length*.02)],hi=sorted[Math.floor(sorted.length*.98)],range=hi-lo;if(range<1e-6)throw Error('Ảnh không có đủ tương phản độ sâu để dựng cảnh');const relative=new Float32Array(values.length),depths=new Float32Array(values.length);for(let i=0;i<values.length;i++){const q=Number.isFinite(values[i])?clamp((values[i]-lo)/range,0,1):0;relative[i]=q;depths[i]=1/(1/far+q*(1/near-1/far))}return {width,height,relative,depths,near,far,rawMin:lo,rawMax:hi,metric:false}}
function sampleDepth(field,bbox,cfg){if(!field)return null;const [x,y,w,h]=bbox,values=[];for(let j=0;j<5;j++)for(let i=0;i<5;i++){const u=clamp(Math.round((x+w*(.3+i*.1))/cfg.width*(field.width-1)),0,field.width-1),v=clamp(Math.round((y+h*(.3+j*.1))/cfg.height*(field.height-1)),0,field.height-1);values.push(field.depths[v*field.width+u])}values.sort((a,b)=>a-b);return values[12]}
function buildCloud(field,rgba,imageWidth,imageHeight,cfg,maxWidth=160){const scale=Math.min(1,maxWidth/Math.max(field.width,field.height)),w=Math.max(2,Math.round(field.width*scale)),h=Math.max(2,Math.round(field.height*scale));const positions=new Float32Array(w*h*3),colors=new Float32Array(w*h*3),uvs=new Float32Array(w*h*2),depths=new Float32Array(w*h),indices=[];const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));for(let y=0;y<h;y++)for(let x=0;x<w;x++){const u=x/(w-1),v=y/(h-1),fi=Math.round(v*(field.height-1))*field.width+Math.round(u*(field.width-1)),z=field.depths[fi],i=y*w+x,ci=(Math.round(v*(imageHeight-1))*imageWidth+Math.round(u*(imageWidth-1)))*4;positions.set([(u*cfg.width-cfg.width/2)*z/f,cfg.cameraHeight-(v*cfg.height-cfg.height/2)*z/f-(cfg.groundOffset||0),-z],i*3);colors.set([rgba[ci]/255,rgba[ci+1]/255,rgba[ci+2]/255],i*3);uvs.set([u,v],i*2);depths[i]=z}
 const tri=(a,b,c)=>{const ds=[depths[a],depths[b],depths[c]];if(Math.max(...ds)-Math.min(...ds)<Math.min(...ds)*.13)indices.push(a,b,c)};for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){const a=y*w+x;tri(a,a+w,a+1);tri(a+1,a+w,a+w+1)}return{positions,colors,uvs,indices:new Uint32Array(indices),width:w,height:h,count:w*h,depths};}
function cloudPLY(cloud,box=null,cfg=null){const ids=[];for(let i=0;i<cloud.count;i++){if(cloud.hidden?.[i])continue;const u=cloud.uvs[i*2],v=cloud.uvs[i*2+1];if(box&&cfg&&(u*cfg.width<box[0]||u*cfg.width>box[0]+box[2]||v*cfg.height<box[1]||v*cfg.height>box[1]+box[3]))continue;ids.push(i)}const lines=['ply','format ascii 1.0','comment Spatial Lab relative monocular depth, not metric','comment Visible surface only; bbox crop is not semantic segmentation',`element vertex ${ids.length}`,'property float x','property float y','property float z','property uchar red','property uchar green','property uchar blue','end_header'];for(const i of ids)lines.push([...cloud.positions.slice(i*3,i*3+3)].map(n=>n.toFixed(5)).concat([...cloud.colors.slice(i*3,i*3+3)].map(n=>Math.round(n*255))).join(' '));return lines.join('\n')}
function sceneRelations(items,field){const list=[];for(const p of items.filter(o=>o.class==='person')){if(p.occlusion?.overlapId)list.push(`${p.id}: ${p.occlusion.description}`);for(const o of items.filter(o=>o.class!=='person').slice(0,12)){const overlap=overlapFraction(p.bbox,o.bbox);if(overlap>.08&&field){const delta=p.depth-o.depth;list.push(`${p.id} ${Math.abs(delta)<.25?'gần cùng lớp sâu với':delta>0?'có vẻ xa camera hơn':'có vẻ gần camera hơn'} ${o.name} ${o.id} tại vùng chồng ảnh.`)}}}if(field&&items.length){const sorted=[...items].sort((a,b)=>a.depth-b.depth);list.push(`Thứ tự gần → xa ước lượng: ${sorted.slice(0,8).map(o=>o.id).join(' → ')}.`)}return list.slice(0,6)}

function posture(k){return bodyPosture(k)}

function cameraPlanes(cfg){const tx=Math.tan(cfg.fov*Math.PI/360),ty=tx*cfg.height/cfg.width,cy=cfg.cameraHeight-(cfg.groundOffset||0);return [p=>p[0]-p[2]*tx,p=>-p[0]-p[2]*tx,p=>p[1]-cy-p[2]*ty,p=>cy-p[1]-p[2]*ty,p=>-p[2]-.1]}
function clipCameraPolygon(points,cfg){let out=points.map(p=>[...p]);for(const plane of cameraPlanes(cfg)){const input=out;out=[];for(let i=0;i<input.length;i++){const a=input[i],b=input[(i+1)%input.length],da=plane(a),db=plane(b);if(da>=0)out.push(a);if((da>=0)!==(db>=0)){const t=da/(da-db);out.push(a.map((v,j)=>v+(b[j]-v)*t))}}}return out}
function clipCameraBone(a,b,cfg){let lo=0,hi=1;for(const plane of cameraPlanes(cfg)){const da=plane(a),db=plane(b);if(da<0&&db<0)return null;if((da>=0)!==(db>=0)){const t=da/(da-db);if(da<0)lo=Math.max(lo,t);else hi=Math.min(hi,t)}}return lo>hi?null:[lo,hi].map(t=>a.map((v,j)=>v+(b[j]-v)*t))}

root.CVCore={clipCameraPolygon,clipCameraBone,EDGES,EDGES33,valid,angle,angle3,posture,bboxFromPose,iou,samePerson,poseAgreement,nms,Tracker,lift,estimateDepth,HEIGHTS,analyzeOcclusion,normalizeDepth,sampleDepth,buildCloud,cloudPLY,sceneRelations};if(typeof module!=='undefined')module.exports=root.CVCore;
})(typeof self!=='undefined'?self:globalThis);
