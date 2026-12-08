// Combine detections in the coordinate system of the first room exposure.
// A registration maps reference -> live, with translation stored as fractions.
function inReference(d,m,width,height){
  if(!m)return d;
  const det=m.a*m.a+m.b*m.b;
  if(!(det>.01))return null;
  const convert=([x,y])=>{
    x-=(.5+m.dx)*width;y-=(.5+m.dy)*height;
    return [width/2+(m.a*x+m.b*y)/det,height/2+(-m.b*x+m.a*y)/det];
  };
  const [x,y,w,h]=d.bbox;
  const corners=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]].map(convert);
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
  const left=Math.max(0,Math.min(...xs)),right=Math.min(width,Math.max(...xs));
  const top=Math.max(0,Math.min(...ys)),bottom=Math.min(height,Math.max(...ys));
  if(right-left<3||bottom-top<3)return null;
  return {...d,bbox:[left,top,right-left,bottom-top],polygon:d.polygon?.map(convert)};
}

function overlap(a,b){
  return Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]))*
    Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));
}
const area=b=>b[2]*b[3];
const valid=d=>d.bbox?.length===4&&d.bbox.every(Number.isFinite)&&d.bbox[2]>2&&d.bbox[3]>2;

export function fuseRoomDetections(exposures,width,height){
  const groups=[],reference=exposures[0]?.detections||[];
  const people=reference.filter(d=>d.class==='person'&&valid(d));
  const seenFrames=new Set();
  let usedFrames=0;
  for(const [index,sample] of exposures.entries()){
    if(index&&!sample.registration||!Array.isArray(sample.detections))continue;
    const frameId=sample.frame?.sourceFrame;
    if(frameId!=null){
      if(seenFrames.has(frameId))continue;
      seenFrames.add(frameId);
    }
    usedFrames++;
    const used=new Set();
    for(const raw of [...sample.detections].filter(d=>d.class!=='person'&&valid(d)).sort((a,b)=>b.score-a.score)){
      const d=inReference(raw,sample.registration,width,height);
      if(!d)continue;
      let best=null,bestIoU=.45;
      for(const g of groups){
        if(used.has(g)||g.d.class!==d.class)continue;
        const intersection=overlap(g.d.bbox,d.bbox);
        const iou=intersection/(area(g.d.bbox)+area(d.bbox)-intersection);
        if(iou>bestIoU){bestIoU=iou;best=g;}
      }
      if(best){
        best.hits++;
        if(!best.inReference&&d.score>best.d.score)best.d=d;
      }else{
        best={d,hits:1,inReference:index===0};
        groups.push(best);
      }
      used.add(best);
    }
  }
  const objects=[];
  for(const {d,hits,inReference} of groups){
    if(hits<2&&(!inReference||usedFrames>1&&d.score<.55))continue;
    // Objects recovered from later frames borrow depth from the reference.
    // Do not sample the torso of a person who obscures that original ray.
    if(!inReference&&people.some(p=>overlap(d.bbox,p.bbox)>.35*area(d.bbox)))continue;
    objects.push({...d,scanHits:hits,scanFrames:usedFrames});
  }
  return {objects,people,detectorFrames:usedFrames};
}

// A close-up can have walls behind the head, but no visible floor or furniture
// with which to estimate a room. Wait for a wider frame before setting scale.
export function foregroundFillsRoom(people,objects,width,height,semantic){
  const imageArea=width*height;
  const foreground=people.some(p=>valid(p)&&area(p.bbox)>.23*imageArea&&
    p.bbox[2]>.32*width&&p.bbox[3]>.50*height&&p.bbox[1]+p.bbox[3]>.91*height);
  const supports=new Set(['chair','desk','dining table','table','couch','bed']);
  if(objects.some(o=>supports.has(o.class)&&valid(o)&&area(o.bbox)>.035*imageArea))return false;
  let bareWall=false;
  if(semantic?.map?.length&&semantic.labels?.length){
    const counts=new Uint32Array(semantic.labels.length);
    for(const label of semantic.map)if(label<counts.length)counts[label]++;
    let floor=0,support=0,walls=0;
    for(let i=0;i<counts.length;i++){
      const name=semantic.labels[i].toLowerCase(),ratio=counts[i]/semantic.map.length;
      if(['floor','rug','carpet'].includes(name))floor+=ratio;
      if(supports.has(name)||['sofa','armchair','coffee table','swivel chair'].includes(name))support+=ratio;
      if(name==='wall'||name==='ceiling')walls+=ratio;
    }
    if(floor>.045||support>.05)return false;
    bareWall=walls>.94&&floor<.015;
  }
  return foreground||bareWall;
}
