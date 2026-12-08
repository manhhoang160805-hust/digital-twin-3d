const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];

// In camera coordinates, floor pixels satisfy y/z = tan(pitch) -
// cameraHeight/(cos(pitch)*z). The initial near/far ratio is a prior.
export function fitVisibleFloor(field,semantic,config){
  if(!field||!semantic?.map||!(config.cameraHeight>0))return null;
  const ids=new Set(semantic.labels.flatMap((s,i)=>['floor','rug','carpet'].includes(s.toLowerCase())?[i]:[]));
  const rows=[],tanV=Math.tan(config.fov*Math.PI/360)*config.height/config.width;
  for(let j=1;j<40;j++){
    const v=j/40,depths=[];
    for(let i=1;i<64;i++){
      const u=i/64,sx=Math.floor(u*semantic.width),sy=Math.floor(v*semantic.height);
      if(!ids.has(semantic.map[sy*semantic.width+sx]))continue;
      const d=field.depths[Math.floor(v*field.height)*field.width+Math.floor(u*field.width)];
      if(d>0&&Number.isFinite(d))depths.push(1/d);
    }
    if(depths.length>=4)rows.push({v,inv:median(depths),y:(1-2*v)*tanV});
  }
  if(rows.length<6||rows.at(-1).v-rows[0].v<.16)return null;
  const slopes=[];
  for(let i=0;i<rows.length;i++)for(const b of rows.slice(i+1)){
    const a=rows[i];
    if(b.v-a.v>=.10&&Math.abs(b.inv-a.inv)>.012)slopes.push((b.y-a.y)/(b.inv-a.inv));
  }
  if(slopes.length<7)return null;
  const slope=median(slopes),intercept=median(rows.map(r=>r.y-slope*r.inv));
  const pitch=Math.atan(intercept),length=-slope*Math.cos(pitch),scale=config.cameraHeight/length;
  const errors=rows.map(r=>Math.abs(r.y-intercept-slope*r.inv)/r.inv/length);
  if(!(scale>.35&&scale<5&&pitch>-.27&&pitch<1.12)||median(errors)>.075||
    errors.filter(e=>e<.13).length<rows.length*.75)return null;
  return {pitch,scale,rows:rows.length,medianHeightErrorFraction:median(errors)};
}

// Align an independently predicted inverse-depth image to the locked room.
// Compare static points outside current person boxes in the two exposures.
export function alignRoomDepth(current,reference,transform,boxes,config){
  if(!transform||!reference)return null;
  const points=[],ar=config.width/config.height;
  for(let j=1;j<13;j++)for(let i=1;i<19;i++){
    const u=i/19,v=j/13,x=u-.5,y=v-.5;
    const U=.5+transform.a*x-transform.b*y/ar+transform.dx;
    const V=.5+transform.b*x*ar+transform.a*y+transform.dy;
    if(U<=0||U>=1||V<=0||V>=1||boxes.some(({bbox:[l,t,w,h]})=>
      U*config.width>=l&&U*config.width<=l+w&&V*config.height>=t&&V*config.height<=t+h))continue;
    const p=current.relative[Math.floor(V*current.height)*current.width+Math.floor(U*current.width)];
    const z=reference.depths[Math.floor(v*reference.height)*reference.width+Math.floor(u*reference.width)];
    if(p>.015&&p<.985&&z>0)points.push({p,q:1/z});
  }
  if(points.length<22)return null;
  const slopes=[];
  for(let i=0;i<points.length;i+=2)for(let j=i+1;j<points.length;j+=3){
    const a=points[i],b=points[j];
    if(Math.abs(a.p-b.p)>.13)slopes.push((a.q-b.q)/(a.p-b.p));
  }
  if(slopes.length<12)return null;
  const slope=median(slopes),offset=median(points.map(o=>o.q-o.p*slope));
  if(!(slope>0&&offset>0))return null;
  const error=median(points.map(o=>Math.abs(offset+o.p*slope-o.q)/o.q));
  if(error>.12)return null;
  return {depths:Float32Array.from(current.relative,p=>1/(offset+p*slope)),
    width:current.width,height:current.height};
}
