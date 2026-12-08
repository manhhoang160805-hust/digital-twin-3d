// Shared world-space primitives for the WebGL view, software renderer and PLY.
const plus=(a,b)=>a.map((v,i)=>v+b[i]);
const minus=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,k)=>a.map(v=>v*k);
const dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>scale(a,1/(Math.hypot(...a)||1));
const DEG=Math.PI/180;

function roundMesh(sphere){
  const vertices=[],faces=[],segments=16,rings=sphere?10:1;
  const first=sphere?1:0,last=sphere?rings-1:rings;
  for(let j=first;j<=last;j++){
    const angle=Math.PI*j/rings,y=sphere?-.5*Math.cos(angle):j-.5,r=sphere?.5*Math.sin(angle):.5;
    for(let i=0;i<segments;i++){
      const a=2*Math.PI*i/segments;
      vertices.push([r*Math.cos(a),y,r*Math.sin(a)]);
    }
  }
  for(let j=0;j<last-first;j++)for(let i=0;i<segments;i++){
    const a=j*segments+i,b=j*segments+(i+1)%segments;
    faces.push([a,a+segments,b],[b,a+segments,b+segments]);
  }
  if(sphere){
    const bottom=vertices.length,top=bottom+1,upper=(last-first)*segments;
    vertices.push([0,-.5,0],[0,.5,0]);
    for(let i=0;i<segments;i++){
      const next=(i+1)%segments;
      faces.push([bottom,i,next],[upper+i,top,upper+next]);
    }
  }else for(let i=1;i<segments-1;i++)faces.push([0,i,i+1],[segments,segments+i+1,segments+i]);
  return {vertices,faces};
}

const unitMeshes={
  box:{
    vertices:[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],
      [-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]],
    faces:[[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,4,7],[0,7,3],
      [1,2,6],[1,6,5],[0,1,5],[0,5,4],[3,7,6],[3,6,2]]
  },
  ellipsoid:roundMesh(true),limb:roundMesh(false)
};
const shapeOf=p=>p.start&&p.end?'limb':p.shape==='ellipsoid'?'ellipsoid':'box';
const owner=p=>p.entityId??p.id;

function matrixFor(p){
  let center=p.center,x,y,z;
  if(p.start&&p.end){
    y=minus(p.end,p.start);
    const direction=unit(y),reference=Math.abs(direction[2])>.9?[1,0,0]:[0,0,1];
    const radius=p.radius??.04;
    const right=unit(cross(direction,reference));
    x=scale(right,2*radius);z=scale(cross(right,direction),2*radius);
    center=scale(plus(p.start,p.end),.5);
  }else{
    const [w,h,d]=p.size,a=p.yaw||0,c=Math.cos(a),s=Math.sin(a);
    x=[w*c,0,-w*s];y=[0,h,0];z=[d*s,0,d*c];
  }
  return [...x,0,...y,0,...z,0,...center,1];
}
export function volumePartMesh(p){
  const m=matrixFor(p),shape=unitMeshes[shapeOf(p)];
  const vertices=shape.vertices.map(([x,y,z])=>[
    m[12]+x*m[0]+y*m[4]+z*m[8],m[13]+x*m[1]+y*m[5]+z*m[9],m[14]+x*m[2]+y*m[6]+z*m[10]
  ]);
  return {vertices,faces:shape.faces};
}

export function volumeFrame(room,kind,aspect,orbit=null){
  if(kind==='camera'&&room.camera){
    const c=room.camera;
    // The full source image fits in the viewport at the original aspect ratio.
    const vfov=2*Math.atan(Math.tan(c.horizontalFov*DEG/2)/Math.min(aspect,c.aspect||room.aspect||16/9))/DEG;
    return {position:c.position,target:c.target,up:c.up||[0,1,0],vfov};
  }
  const b=room.bounds,center=[(b.leftX+b.rightX)/2,(b.floorY+b.ceilY)/2,(b.frontZ+b.backZ)/2];
  let yaw=.62,pitch=.54;
  if(kind==='top'){yaw=0;pitch=Math.PI/2-.001;}
  if(kind==='left'||kind==='right'){yaw=kind==='left'?-Math.PI/2:Math.PI/2;pitch=.055;}
  if(kind==='back'){yaw=Math.PI;pitch=.055;}
  if(orbit){yaw=orbit.yaw;pitch=orbit.pitch;}
  const direction=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
  const right=[Math.cos(yaw),0,-Math.sin(yaw)],up=cross(direction,right);
  const vfov=34,tanV=Math.tan(vfov*DEG/2)*.88,tanH=tanV*aspect;
  let distance=.5;
  for(const x of [b.leftX,b.rightX])for(const y of [b.floorY,b.ceilY])for(const z of [b.backZ,b.frontZ]){
    const p=minus([x,y,z],center);
    distance=Math.max(distance,dot(p,direction)+Math.abs(dot(p,right))/tanH,
      dot(p,direction)+Math.abs(dot(p,up))/tanV);
  }
  return {position:plus(center,scale(direction,distance/(orbit?.zoom||1))),target:center,up:[0,1,0],vfov};
}

function boundaryVisible(boundary,b,eye){
  if(boundary==='ceiling')return eye[1]<b.ceilY-.02&&eye[0]>=b.leftX&&eye[0]<=b.rightX&&eye[2]>=b.backZ&&eye[2]<=b.frontZ;
  if(boundary==='back')return eye[2]>b.backZ+.01;
  if(boundary==='front')return eye[2]<b.frontZ-.01;
  if(boundary==='left')return eye[0]>b.leftX+.01;
  if(boundary==='right')return eye[0]<b.rightX-.01;
  return true;
}

// Instance identical solids by boundary and primitive. Turning the view can then
// cut a wall away without rebuilding its geometry or touching the static transforms.
export function createVolumeScene(T,scene){
  const group=new T.Group();scene.add(group);
  // Exterior lights are occluded by the closed room in the source view.
  // Approximate diffuse indoor bounce on ceilings and the backs of desks.
  group.add(new T.AmbientLight(0xf5faff,1.65));
  const geometries=new Map(),material=new T.MeshStandardMaterial({roughness:.78,metalness:.03});
  const matrix=new T.Matrix4(),color=new T.Color(),selectionTint=new T.Color(0xd0e78c);
  const layers={room:new Map(),people:new Map()};
  let previousRoom,previousPeople,selectionKey;
  function clear(layer){
    for(const batch of layer.values()){group.remove(batch.mesh);batch.mesh.dispose();}
    layer.clear();
  }
  function geometry(shape){
    if(!geometries.has(shape)){
      const {vertices,faces}=unitMeshes[shape];
      let g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(vertices.flat(),3));g.setIndex(faces.flat());
      if(shape!=='ellipsoid'){const flat=g.toNonIndexed();g.dispose();g=flat;}
      g.computeVertexNormals();geometries.set(shape,g);
    }
    return geometries.get(shape);
  }
  function fill(layer,parts,opts){
    const groups=new Map();
    for(const p of parts||[]){
      if(opts.isolate&&opts.selected!=null&&owner(p)!==opts.selected)continue;
      const key=shapeOf(p)+'|'+(p.boundary||'');
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(p);
    }
    for(const [key,batch] of layer)if(!groups.has(key)){
      group.remove(batch.mesh);batch.mesh.dispose();layer.delete(key);
    }
    for(const [key,parts] of groups){
      let batch=layer.get(key);
      if(!batch||batch.mesh.instanceMatrix.count<parts.length){
        if(batch){group.remove(batch.mesh);batch.mesh.dispose();}
        const mesh=new T.InstancedMesh(geometry(shapeOf(parts[0])),material,parts.length);
        mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
        batch={mesh,boundary:parts[0].boundary};layer.set(key,batch);
      }
      const mesh=batch.mesh;mesh.count=parts.length;mesh.userData.parts=parts;
      parts.forEach((p,i)=>{
        mesh.setMatrixAt(i,matrix.fromArray(matrixFor(p)));
        color.set(p.color||'#84949b');
        if(opts.wire&&owner(p)===opts.selected)color.lerp(selectionTint,.42);
        mesh.setColorAt(i,color);
      });
      mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;mesh.computeBoundingSphere();
    }
  }
  return {
    set(room,people,opts){
      group.visible=opts.depthMode==='volume'&&Boolean(room);
      if(!group.visible){if(!room){clear(layers.room);clear(layers.people);previousRoom=previousPeople=null;}return;}
      const key=JSON.stringify([opts.isolate,opts.wire,opts.selected]);
      if(room!==previousRoom||selectionKey!==key)fill(layers.room,room.parts,opts);
      if(people!==previousPeople||selectionKey!==key)fill(layers.people,people?.parts,opts);
      previousRoom=room;previousPeople=people;selectionKey=key;
    },
    updateVisibility(room,opts,eye){
      if(!group.visible||!room)return;
      for(const batch of layers.room.values())batch.mesh.visible=opts.roomShell!==false&&boundaryVisible(batch.boundary,room.bounds,eye);
      for(const batch of layers.people.values())batch.mesh.visible=opts.models!==false;
    },
    pick(ray){
      const hit=ray.intersectObjects(group.children.filter(m=>m.visible),false)[0];
      return hit?owner(hit.object.userData.parts[hit.instanceId]):null;
    }
  };
}

// Depth-buffered Canvas fallback. Back walls and large desk tops cross the depth
// of many smaller parts, so sorting whole faces by their centres is insufficient.
export function createVolumeCanvas(){
  const surface=document.createElement('canvas'),ctx=surface.getContext('2d');
  let roomRef,roomParts=[],peopleRef,peopleParts=[],baseKey='',baseImage,baseDepth,baseIds;
  let ids=[],pixelIds=null,displayW,displayH;
  function prepare(parts){
    return (parts||[]).map(p=>{
      const mesh=volumePartMesh(p),hex=Number.parseInt((p.color||'#84949b').slice(1),16);
      const rgb=[hex>>16,(hex>>8)&255,hex&255];
      const faces=mesh.faces.map(indices=>{
        const [a,b,c]=indices.map(i=>mesh.vertices[i]),normal=unit(cross(minus(b,a),minus(c,a)));
        const shade=Math.min(1.12,.63+.37*Math.max(0,dot(normal,[-.38,.77,.50]))+.1*Math.max(0,normal[1]));
        return {indices,normal,rgb:rgb.map(v=>Math.min(255,Math.round(v*shade)))};
      });
      return {vertices:mesh.vertices,faces,part:p};
    });
  }
  function draw(target,W,H,room,people,opts,frame){
    if(!room){pixelIds=null;return;}
    if(roomRef!==room){roomRef=room;roomParts=prepare(room.parts);baseKey='';}
    if(peopleRef!==people){peopleRef=people;peopleParts=prepare(people?.parts);}
    displayW=W;displayH=H;
    const ratio=Math.min(1,760/W,650/H),w=Math.max(1,Math.round(W*ratio)),h=Math.max(1,Math.round(H*ratio));
    if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h;baseKey='';}
    const forward=unit(minus(frame.target,frame.position)),right=unit(cross(forward,frame.up)),up=cross(right,forward);
    const f=h*.5/Math.tan(frame.vfov*DEG/2),near=.07;
    const image=ctx.createImageData(w,h),depth=new Float32Array(w*h),hitIds=new Uint32Array(w*h);
    function triangle(a,b,c,color,id){
      const area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      if(Math.abs(area)<.0001)return;
      const minX=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))),maxX=Math.min(w-1,Math.ceil(Math.max(a[0],b[0],c[0])));
      const minY=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))),maxY=Math.min(h-1,Math.ceil(Math.max(a[1],b[1],c[1])));
      const xB=(c[1]-a[1])/area,xC=(a[1]-b[1])/area,yB=(a[0]-c[0])/area,yC=(b[0]-a[0])/area;
      for(let y=minY;y<=maxY;y++){
        let B=xB*(minX+.5-a[0])+yB*(y+.5-a[1]),C=xC*(minX+.5-a[0])+yC*(y+.5-a[1]);
        for(let x=minX;x<=maxX;x++,B+=xB,C+=xC){
          if(B<-.00001||C<-.00001||B+C>1.00001)continue;
          const i=y*w+x,z=a[2]+B*(b[2]-a[2])+C*(c[2]-a[2]);
          if(z<=depth[i])continue;
          depth[i]=z;hitIds[i]=id;
          const j=i*4;image.data[j]=color[0];image.data[j+1]=color[1];image.data[j+2]=color[2];image.data[j+3]=255;
        }
      }
    }
    const project=([x,y,z])=>[w/2+x*f/z,h/2-y*f/z,1/z];
    function paint(parts){
      for(const {part,vertices,faces} of parts){
        const entity=owner(part);
        if(opts.isolate&&opts.selected!=null&&entity!==opts.selected)continue;
        if(!boundaryVisible(part.boundary,room.bounds,frame.position))continue;
        const id=ids.push(entity);
        const eye=vertices.map(v=>{
          const offset=minus(v,frame.position);return [dot(offset,right),dot(offset,up),dot(offset,forward)];
        });
        const projected=eye.map(v=>v[2]>=near?project(v):null);
        for(const {indices,normal,rgb} of faces){
          const [ia,ib,ic]=indices;
          if(dot(normal,minus(frame.position,vertices[ia]))<=0)continue;
          if(projected[ia]&&projected[ib]&&projected[ic]){
            triangle(projected[ia],projected[ib],projected[ic],rgb,id);continue;
          }
          const clipped=[];
          for(let i=0;i<3;i++){
            const a=eye[indices[i]],b=eye[indices[(i+1)%3]];
            if(a[2]>=near)clipped.push(project(a));
            if((a[2]>=near)!==(b[2]>=near)){
              const t=(near-a[2])/(b[2]-a[2]);clipped.push(project([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,near]));
            }
          }
          for(let j=1;j+1<clipped.length;j++)triangle(clipped[0],clipped[j],clipped[j+1],rgb,id);
        }
      }
    }
    const key=JSON.stringify([frame,w,h,opts.roomShell,opts.isolate,opts.selected]);
    if(key!==baseKey){
      ids=[];if(opts.roomShell!==false)paint(roomParts);
      baseKey=key;baseImage=image.data.slice();baseDepth=depth.slice();baseIds={pixels:hitIds.slice(),list:ids.slice()};
    }else{
      image.data.set(baseImage);depth.set(baseDepth);hitIds.set(baseIds.pixels);ids=baseIds.list.slice();
    }
    if(opts.models!==false)paint(peopleParts);
    pixelIds=hitIds;
    ctx.putImageData(image,0,0);target.drawImage(surface,0,0,W,H);
  }
  return {draw,pick(x,y){
    if(!pixelIds||x<0||y<0||x>=displayW||y>=displayH)return null;
    const i=Math.floor(y*surface.height/displayH)*surface.width+Math.floor(x*surface.width/displayW);
    return ids[pixelIds[i]-1]??null;
  }};
}
