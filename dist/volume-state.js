import {projectVolumePoint} from './volume-room.js';
import {volumePartMesh} from './volume-render.js';

export function checkVolumeLayout(room,layout,field){
  if(!layout||!field)return null;
  const [width,height]=layout.imageSize,errors=[],depths=[];
  for(const bank of layout.banks){
    bank.panels.forEach((panel,index)=>{
      if(panel.partial)return;
      const part=room.parts.find(p=>p.entityId===`screen-${bank.name}${index+1}`&&p.role==='case');
      if(!part)return;
      const [x,y,z]=part.center,[w,h]=part.size;
      const ends=[-.5,.5].map(s=>projectVolumePoint([x+s*w,y+h/2,z],room.camera,width/height));
      ends.sort((a,b)=>a[0]-b[0]);
      ends.forEach(([u,v],i)=>errors.push(Math.hypot(u*width-panel.edge[i*2],v*height-panel.edge[i*2+1])));
      const [u,v,d]=projectVolumePoint(part.center,room.camera,width/height),samples=[];
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        const sx=Math.round(u*(field.width-1))+dx,sy=Math.round(v*(field.height-1))+dy;
        if(sx>=0&&sy>=0&&sx<field.width&&sy<field.height)samples.push(field.depths[sy*field.width+sx]);
      }
      if(samples.length){samples.sort((a,b)=>a-b);depths.push([d,samples[samples.length>>1]]);}
    });
  }
  let agree=0,pairs=0;
  for(let i=0;i<depths.length;i++)for(let j=0;j<i;j++){
    const a=depths[i][0]-depths[j][0],b=depths[i][1]-depths[j][1];
    if(Math.abs(a)<1e-6||Math.abs(b)<1e-6)continue;
    pairs++;if(a*b>0)agree++;
  }
  return {endpointCount:errors.length,screenCount:depths.length,
    reprojectionRmsPx:errors.length?Math.sqrt(errors.reduce((sum,e)=>sum+e*e,0)/errors.length):null,
    depthOrderAgree:agree,depthOrderCompared:pairs};
}

export function volumeRows(room,people,config,observations){
  if(!room)return [];
  const raw=new Map(observations.map(o=>[o.id,o]));
  return [...room.entities,...people.entities].map(entity=>{
    const source=raw.get(entity.id),[x,y,z]=entity.center,[w,h,d]=entity.size;
    const depth=projectVolumePoint(entity.center,room.camera,config.width/config.height)[2];
    return {...source,...entity,volumeEntity:true,x,y:y-h/2,z,w,h,d,depth,
      bbox:source?.bbox||entity.bbox,score:source?.score??entity.score,
      keypoints:source?.keypoints,landmarks33:source?.landmarks33};
  });
}

export function checkObservedFurniture(room,width,height){
  const observations=[];
  for(const o of room.entities){
    if(!['chair','desk','monitor','laptop','couch'].includes(o.class)||!o.observation?.bbox||!o.bbox)continue;
    const [x,y,w,h]=o.bbox,[u,v,a,b]=o.observation.bbox;
    const intersection=Math.max(0,Math.min(x+w,u+a)-Math.max(x,u))*Math.max(0,Math.min(y+h,v+b)-Math.max(y,v));
    observations.push({id:o.id,centerErrorPx:Math.hypot(x+w/2-u-a/2,y+h/2-v-b/2),
      iou:intersection/Math.max(1,w*h+a*b-intersection)});
  }
  if(!observations.length)return null;
  function median(key){
    const values=observations.map(o=>o[key]).sort((a,b)=>a-b),mid=Math.floor(values.length/2);
    return values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
  }
  return {width,height,count:observations.length,medianCenterErrorPx:median('centerErrorPx'),
    medianIoU:median('iou'),observations};
}

export function volumeGraph(rows){
  const nodes=rows.map(o=>({id:o.id,class:o.class,position:o.center}));
  const byId=new Map(rows.map(o=>[o.id,o])),edges=[];
  for(const o of rows){
    const references=o.class==='person'?[[o.seatId,'seat','Ngồi trên']]:[[o.deskId,'support','Thuộc bàn']];
    for(const [id,kind,label] of references){
      const target=byId.get(id);
      if(target)edges.push({from:o.id,to:id,kind,label,fromPos:o.center,toPos:target.center});
    }
  }
  return {nodes,edges};
}

export function volumePLY(parts){
  const vertices=[],faces=[];
  for(const part of parts){
    const geometry=volumePartMesh(part),start=vertices.length;
    const color=parseInt((part.color||'#81909a').slice(1),16);
    const rgb=[(color>>16)&255,(color>>8)&255,color&255].join(' ');
    for(const v of geometry.vertices)vertices.push(v.map(x=>x.toFixed(5)).join(' ')+' '+rgb);
    for(const face of geometry.faces)faces.push(face.length+' '+face.map(i=>i+start).join(' '));
  }
  return ['ply','format ascii 1.0','comment Estimated solid room model; metric scale unverified',
    'element vertex '+vertices.length,'property float x','property float y','property float z',
    'property uchar red','property uchar green','property uchar blue','element face '+faces.length,
    'property list uchar int vertex_indices','end_header',...vertices,...faces].join('\n');
}
