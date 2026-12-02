// Coordinates on the image are fractions of its original width and height.
// Coordinates on the floor start at the near-left corner of a measured rectangle.
export function fitFloor(corners,width,depth){
  if(corners.length!==4||![width,depth].every(v=>Number.isFinite(v)&&v>0))return null;
  if(!corners.flat().every(v=>Number.isFinite(v)&&v>=0&&v<=1))return null;
  const turns=corners.map(([x,y],i)=>{
    const [u,v]=corners[(i+1)%4],[a,b]=corners[(i+2)%4];
    return (u-x)*(b-v)-(v-y)*(a-u);
  });
  if(!turns.every(t=>t<-.001))return null;
  const targets=[[0,0],[1,0],[1,1],[0,1]];
  const rows=corners.flatMap(([u,v],i)=>{
    const [x,z]=targets[i];
    return [[u,v,1,0,0,0,-x*u,-x*v,x],[0,0,0,u,v,1,-z*u,-z*v,z]];
  });
  for(let col=0;col<8;col++){
    let pivot=col;
    for(let i=col+1;i<8;i++)if(Math.abs(rows[i][col])>Math.abs(rows[pivot][col]))pivot=i;
    [rows[col],rows[pivot]]=[rows[pivot],rows[col]];
    const divisor=rows[col][col];
    if(Math.abs(divisor)<1e-9)return null;
    rows[col]=rows[col].map(v=>v/divisor);
    for(let i=0;i<8;i++){
      if(i===col)continue;
      const factor=rows[i][col];
      for(let j=col;j<=8;j++)rows[i][j]-=factor*rows[col][j];
    }
  }
  return {width,depth,h:rows.map(r=>r[8])};
}

export function projectFloor(model,u,v){
  const [a,b,c,d,e,f,g,h]=model.h,scale=g*u+h*v+1;
  if(!Number.isFinite(scale)||Math.abs(scale)<1e-8)return null;
  const x=(a*u+b*v+c)/scale,z=(d*u+e*v+f)/scale;
  if(!(x>=-1e-7&&x<=1.0000001&&z>=-1e-7&&z<=1.0000001))return null;
  return {x:x*model.width,z:z*model.depth};
}

export function standingPosition(person,model,w,h){
  if(person.stale||person.predicting||person.proxy||person.posture?.support!=='standing')return null;
  const hits=[15,16].map(i=>person.keypoints?.[i])
    .filter(p=>p&&p.score>=.55&&!p.inferred&&p.inFrame!==false&&p.y<h-5)
    .map(p=>projectFloor(model,p.x/w,p.y/h));
  if(!hits.length||hits.some(p=>!p))return null;
  return {x:hits.reduce((n,p)=>n+p.x,0)/hits.length,z:hits.reduce((n,p)=>n+p.z,0)/hits.length};
}
