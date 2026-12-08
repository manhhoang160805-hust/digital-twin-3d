// Both detectors see the same exposure. A pose box can include inferred legs
// behind a desk while a segmentation box contains only head and shoulders.
export function fusePersonObservations(poses,boxes,core){
  const pairs=[];
  const valid=p=>p&&p.score>=.42&&p.inFrame!==false&&!p.inferred;
  for(const p of poses)for(const b of boxes){
    const [x,y,w,h]=b.bbox,pts=p.keypoints||[];
    const face=pts.slice(0,5).filter(valid),shoulders=pts.slice(5,7).filter(valid);
    const inside=(q,bottom)=>q.x>=x-.045*w&&q.x<=x+1.045*w&&q.y>=y-.08*h&&q.y<=y+bottom*h;
    const heads=face.filter(q=>inside(q,.67)).length,arms=shoulders.filter(q=>inside(q,.92)).length;
    const agrees=core.samePerson(p,b)||core.duplicatePerson(p,b);
    if(!agrees&&!(heads>=1&&arms>=1)&&!(face.length>=2&&heads===face.length))continue;
    const center=face.length?face.reduce((s,q)=>s+q.x,0)/face.length:x+w*.5;
    pairs.push({p,b,score:(heads?2:0)+arms*.3+core.iou(p.bbox,b.bbox)-Math.abs(center-x-w/2)/w});
  }
  const assigned=new Map(),used=new Set();
  for(const {p,b} of pairs.sort((a,b)=>b.score-a.score)){
    if(!assigned.has(b)&&!used.has(p)){assigned.set(b,p);used.add(p);}
  }
  const rows=boxes.map(b=>assigned.has(b)?{...assigned.get(b),...b,proxy:false}:b);
  for(const p of poses){
    if(used.has(p)||pairs.some(pair=>pair.p===p))continue;
    rows.push(p);
  }
  return rows;
}
