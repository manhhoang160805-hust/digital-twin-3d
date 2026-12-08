import {createVolumeScene,createVolumeCanvas,volumeFrame} from './volume-render.js';

const body=o=>o.landmarks||o.points;
const boneEdges=o=>o.landmarks?CVCore.EDGES33.filter(([i,j])=>i>=11||j>=11):CVCore.EDGES;
const inside=p=>p.score>=.45&&p.inFrame!==false;
const torsoIds=o=>o.landmarks?[11,12,23,24]:[5,6,11,12];
const COLORS={person:0x6ed8dc,object:0xb7a2ed,semanticObj:0x8ec5b6};

function equalValues(a,b){
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}

// Keep a renderer-owned copy so even in-place edits to the input are detected.
// A layout change replaces the geometry while its old GPU buffers are still attached.
export function syncSurfaceLayout(T,mesh,surface,useColors){
  const {indices,positions,colors}=surface;
  let g=mesh.geometry;
  if(g.index&&(g.index.array.constructor!==indices.constructor||
      g.index.array.length!==indices.length||g.attributes.position?.array.length!==positions.length||
      Boolean(g.attributes.color)!==Boolean(useColors))){
    g.dispose();
    g=mesh.geometry=new T.BufferGeometry();
  }
  const indexChanged=!g.index||!equalValues(g.index.array,indices);
  if(!g.index)g.setIndex(new T.BufferAttribute(indices.slice(),1));
  else if(indexChanged){
    g.index.array.set(indices);
    g.index.needsUpdate=true;
  }
  if(useColors){
    if(!g.attributes.color)g.setAttribute('color',new T.BufferAttribute(colors.slice(),3));
    else if(!equalValues(g.attributes.color.array,colors)){
      g.attributes.color.array.set(colors);
      g.attributes.color.needsUpdate=true;
    }
  }
  return indexChanged;
}

export async function createRenderer(vp,onSelect,onStats){
  try{
    const THREE=await import('three');
    const {OrbitControls}=await import('three/addons/controls/OrbitControls.js');
    return webgl(THREE,OrbitControls,vp,onSelect,onStats);
  }catch(e){
    console.warn('Canvas fallback:',e.message);
    return canvasRenderer(vp,onSelect,onStats);
  }
}

function webgl(T,OrbitControls,vp,onSelect,onStats){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  renderer.setClearColor(0x0f161d,0);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.06;
  vp.append(renderer.domElement);

  const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.08,90),controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;controls.maxDistance=32;controls.minDistance=.5;controls.maxPolarAngle=Math.PI*.88;
  controls.autoRotate=false;controls.autoRotateSpeed=1.6;
  scene.add(new T.HemisphereLight(0xe4f3ff,0x2a3542,1.45));
  const light=new T.DirectionalLight(0xfffaf0,1.95);
  light.position.set(-2.5,7.8,4.2);
  light.castShadow=true;
  light.shadow.mapSize.set(1024,1024);
  light.shadow.camera.near=.5;light.shadow.camera.far=24;
  light.shadow.camera.left=-7.5;light.shadow.camera.right=7.5;
  light.shadow.camera.top=7.5;light.shadow.camera.bottom=-7.5;
  light.shadow.bias=-.0005;light.shadow.normalBias=.024;light.shadow.radius=2.5;
  scene.add(light,light.target);
  const fillLight=new T.DirectionalLight(0xcbe4ff,.85);fillLight.position.set(4.5,4.8,-3.5);scene.add(fillLight);
  const rimLight=new T.DirectionalLight(0xffe9d2,.42);rimLight.position.set(0,3.2,-7.5);scene.add(rimLight);
  const grid=new T.GridHelper(24,48,0x49616a,0x22303a);scene.add(grid);

  // Offline procedural PBR canvas textures (0 KB network overhead)
  function makeProceduralTex(kind){
    const c=document.createElement('canvas');
    const sz=kind==='floor'?256:kind==='shadow'?64:128;
    c.width=sz;c.height=sz;
    const ctx=c.getContext('2d');
    if(kind==='floor'){
      ctx.fillStyle='#e5e9ed';ctx.fillRect(0,0,sz,sz);
      for(let y=0;y<sz;y+=4)for(let x=0;x<sz;x+=4){
        const n=(((x*37+y*73)%29)-14)*.55;
        const v=Math.max(210,Math.min(242,228+n));
        ctx.fillStyle=`rgb(${v},${v+2},${v+4})`;ctx.fillRect(x,y,4,4);
      }
      ctx.strokeStyle='rgba(80,96,112,0.28)';ctx.lineWidth=2;
      ctx.strokeRect(1,1,sz-2,sz-2);
      ctx.beginPath();ctx.moveTo(sz/2,0);ctx.lineTo(sz/2,sz);ctx.moveTo(0,sz/2);ctx.lineTo(sz,sz/2);ctx.stroke();
    }else if(kind==='wall'){
      ctx.fillStyle='#eef1f4';ctx.fillRect(0,0,sz,sz);
      for(let y=0;y<sz;y+=2)for(let x=0;x<sz;x+=2){
        const v=235+(((x*19+y*43)%13)-6);
        ctx.fillStyle=`rgb(${v},${v},${v+1})`;ctx.fillRect(x,y,2,2);
      }
    }else if(kind==='wood'){
      ctx.fillStyle='#bfa082';ctx.fillRect(0,0,sz,sz);
      for(let y=0;y<sz;y++){
        const wave=Math.sin(y*.22)*7+Math.sin(y*.07)*10;
        const v=Math.max(150,Math.min(220,188+wave));
        ctx.fillStyle=`rgb(${Math.round(v*1.02)},${Math.round(v*.86)},${Math.round(v*.69)})`;
        ctx.fillRect(0,y,sz,1);
      }
      ctx.strokeStyle='rgba(92,64,42,0.14)';ctx.lineWidth=1;
      for(let k=12;k<sz;k+=24){ctx.beginPath();ctx.moveTo(0,k);ctx.lineTo(sz,k);ctx.stroke();}
    }else if(kind==='shadow'){
      const g=ctx.createRadialGradient(sz/2,sz/2,sz*.06,sz/2,sz/2,sz*.5);
      g.addColorStop(0,'rgba(5,10,16,0.46)');
      g.addColorStop(.55,'rgba(5,10,16,0.22)');
      g.addColorStop(1,'rgba(5,10,16,0.0)');
      ctx.fillStyle=g;ctx.fillRect(0,0,sz,sz);
    }
    const tex=new T.CanvasTexture(c);
    tex.colorSpace=T.SRGBColorSpace;
    if(kind!=='shadow'){tex.wrapS=T.RepeatWrapping;tex.wrapT=T.RepeatWrapping;}
    return tex;
  }
  const floorTex=makeProceduralTex('floor'),wallTex=makeProceduralTex('wall'),woodTex=makeProceduralTex('wood'),shadowDiscTex=makeProceduralTex('shadow');
  const shadowDiscGeo=new T.PlaneGeometry(1,1);
  const shadowDiscMat=new T.MeshBasicMaterial({map:shadowDiscTex,transparent:true,depthWrite:false,opacity:.85});

  const boxGeo=new T.BoxGeometry(1,1,1),sphereGeo=new T.SphereGeometry(1,14,12),cylGeo=new T.CylinderGeometry(1,1,1,14),edgeGeo=new T.EdgesGeometry(boxGeo);
  const mats={
    person:new T.MeshStandardMaterial({color:COLORS.person,roughness:.60,metalness:.04}),
    proxyPerson:new T.MeshStandardMaterial({color:0x6bc4cc,roughness:.68,side:T.DoubleSide,transparent:true,opacity:.92}),
    object:new T.MeshStandardMaterial({color:COLORS.object,roughness:.64,metalness:.06,transparent:true,opacity:.94,depthWrite:true}),
    semanticObj:new T.MeshStandardMaterial({color:COLORS.semanticObj,roughness:.70,metalness:.05,transparent:true,opacity:.90,depthWrite:true}),
    inferredSeat:new T.MeshStandardMaterial({color:0x6fa6b8,roughness:.76,transparent:true,opacity:.72,depthWrite:true}),
    inferredTable:new T.MeshStandardMaterial({color:0xa8927a,map:woodTex,roughness:.76,transparent:true,opacity:.78,depthWrite:true}),
    wood:new T.MeshStandardMaterial({color:0xc9b095,map:woodTex,roughness:.72,metalness:.04}),
    dark:new T.MeshStandardMaterial({color:0x1e2c36,roughness:.46,metalness:.18}),
    screenGlass:new T.MeshStandardMaterial({color:0x162430,emissive:0x102230,emissiveIntensity:.35,roughness:.18,metalness:.35}),
    whiteboard:new T.MeshStandardMaterial({color:0xeef4f8,roughness:.38,metalness:.05}),
    metal:new T.MeshStandardMaterial({color:0x8294a2,roughness:.36,metalness:.55}),
    foliage:new T.MeshStandardMaterial({color:0x529c6e,roughness:.76}),
    pot:new T.MeshStandardMaterial({color:0xb57c5e,roughness:.74}),
    glass:new T.MeshStandardMaterial({color:0x9bd6ee,emissive:0x3f6e86,emissiveIntensity:.45,roughness:.18,metalness:.10,transparent:true,opacity:.58}),
    baseboard:new T.MeshStandardMaterial({color:0xd8e0e6,roughness:.72}),
    ceilLight:new T.MeshStandardMaterial({color:0xf6fbff,emissive:0xd9eeff,emissiveIntensity:.75,roughness:.25}),
    ghost:new T.LineDashedMaterial({color:0xf2b76b,dashSize:.045,gapSize:.03,transparent:true,opacity:.65}),
    wire:new T.LineBasicMaterial({color:0xbcaee5,transparent:true,opacity:.45}),
    roomEdge:new T.LineBasicMaterial({color:0x5d8c9e,transparent:true,opacity:.42})
  };

  let records=new Map(),data=[],selection=null,settings={},active=true,lastFrame=0,frames=0,fpsStart=performance.now();
  let depthScene=null,depthPoints=null,depthMesh=null,occludedMeshObj=null,roomShellMesh=null,roomShellEdges=null,archRoomGroup=null,planarProjMesh=null,linksGroup=null,linksKey='',cropKey='',viewMode='camera',roomTexture=null,cleanPlateTexture=null,hdMapActive=false;
  const solidScene=createVolumeScene(T,scene);
  const currentVolume=()=>settings.volumeRoom||depthScene?.volumeRoom;
  let framedVolume=null;
  const LINK_COLORS={seat:0x74d9dd,work:0xc9f77a,use:0xffe27a,support:0xb7a1f5,gaze:0xff9b6a};
  const linkMats={
    seat:new T.LineBasicMaterial({color:LINK_COLORS.seat,transparent:true,opacity:.78}),
    work:new T.LineBasicMaterial({color:LINK_COLORS.work,transparent:true,opacity:.78}),
    use:new T.LineBasicMaterial({color:LINK_COLORS.use,transparent:true,opacity:.86}),
    support:new T.LineBasicMaterial({color:LINK_COLORS.support,transparent:true,opacity:.72}),
    gaze:new T.LineDashedMaterial({color:LINK_COLORS.gaze,dashSize:.08,gapSize:.05,transparent:true,opacity:.72})
  };
  const linkDotMats=Object.fromEntries(Object.entries(LINK_COLORS).map(([k,hex])=>[k,new T.MeshBasicMaterial({color:hex})]));

  const bgCanvas=document.createElement('canvas');bgCanvas.width=480;bgCanvas.height=360;
  const bgCtx=bgCanvas.getContext('2d');
  const bgTexture=new T.CanvasTexture(bgCanvas);bgTexture.colorSpace=T.SRGBColorSpace;
  const bgMesh=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:bgTexture,side:T.DoubleSide,transparent:true,opacity:.58,depthWrite:false}));
  bgMesh.position.z=-8;bgMesh.visible=false;scene.add(bgMesh);

  function mesh(g,geo,mat,x,y,z,sx,sy,sz){
    const m=new T.Mesh(geo,mat);
    m.position.set(x,y,z);m.scale.set(sx,sy,sz);
    m.castShadow=mat!==mats.glass&&mat!==mats.ceilLight;
    m.receiveShadow=mat!==mats.glass;
    g.add(m);return m;
  }
  function label(){
    const c=document.createElement('canvas');c.width=512;c.height=72;
    const tex=new T.CanvasTexture(c),mat=new T.SpriteMaterial({map:tex,depthTest:false,transparent:true});
    const sprite=new T.Sprite(mat);sprite.scale.set(.35,.05,1);
    return {c,tex,sprite,text:''};
  }
  function updateSpriteScale(r){
    const isPerson=r.kind==='person';
    const labelWidth=isPerson
      ?Math.min(148,Math.max(96,vp.clientWidth*.18))
      :(r.id===selection?Math.min(110,Math.max(72,vp.clientWidth*.13)):Math.min(94,Math.max(64,vp.clientWidth*.11)));
    const distCam=Math.max(.32,r.label.sprite.position.distanceTo(camera.position));
    const perPixel=2*distCam*Math.tan(camera.fov*Math.PI/360)/Math.max(1,vp.clientHeight);
    r.label.sprite.scale.set(labelWidth*perPixel,labelWidth*perPixel*72/512,1);
  }

  function objectShape(g,type,isSemantic=false,isInferred=false,shapeHint=''){
    const m=type==='person'?mats.person:isInferred?mats.inferredSeat:isSemantic?mats.semanticObj:mats.object;
    const tagPrimary=(obj,mat)=>{obj.userData.tintRole='primary';obj.userData.defaultMat=mat;return obj;};
    const b=(x,y,z,w,h,d,mat=m,primary=false)=>{
      const obj=mesh(g,boxGeo,mat,x,y,z,w,h,d);
      return primary?tagPrimary(obj,mat):obj;
    };
    const c=(x,y,z,sx,sy,sz,mat=m,primary=false)=>{
      const obj=mesh(g,cylGeo,mat,x,y,z,sx,sy,sz);
      return primary?tagPrimary(obj,mat):obj;
    };
    const s=(x,y,z,sx,sy,sz,mat=m,primary=false)=>{
      const obj=mesh(g,sphereGeo,mat,x,y,z,sx,sy,sz);
      return primary?tagPrimary(obj,mat):obj;
    };
    if(type==='chair'||type==='bench'||type==='toilet'){
      b(0,.46,0,.92,.085,.92,m,!isInferred);
      b(0,.41,0,.86,.03,.86,mats.dark);
      if(type!=='bench'){
        b(0,.74,-.42,.86,.44,.075,m,!isInferred);
        b(0,.54,-.42,.12,.18,.045,mats.metal);
        if(type==='chair'){
          for(const x of [-.43,.43]){
            b(x,.61,-.04,.055,.045,.72,isInferred?m:mats.metal);
            b(x,.53,-.34,.045,.16,.045,mats.metal);
          }
        }
      }
      for(const x of [-.38,.38])for(const z of [-.38,.38])b(x,.22,z,.048,.44,.048,isInferred?m:mats.metal);
      b(0,.16,-.38,.76,.03,.03,mats.metal);
    }else if(type==='dining table'||type==='desk'){
      const topMat=isInferred?mats.inferredTable:mats.wood;
      b(0,.95,0,1,.075,1,topMat,!isInferred);
      b(0,.88,0,.94,.06,.92,mats.dark);
      if(type==='desk')b(0,.62,-.40,.92,.46,.04,topMat,!isInferred);
      for(const x of [-.44,.44])for(const z of [-.42,.42])b(x,.46,z,.05,.92,.05,isInferred?mats.inferredTable:mats.metal);
      for(const x of [-.44,.44])b(x,.08,0,.04,.04,.84,mats.metal);
    }else if(type==='laptop'){
      b(0,.045,0,1,.07,1,mats.metal,true);
      b(0,.085,.06,.86,.012,.56,mats.dark);
      const lid=new T.Group();lid.position.set(0,.07,-.45);lid.rotation.x=-.24;g.add(lid);
      tagPrimary(mesh(lid,boxGeo,mats.metal,0,.46,0,1,.92,.055),mats.metal);
      mesh(lid,boxGeo,mats.screenGlass,0,.46,.032,.91,.80,.02);
    }else if(type==='couch'){
      b(0,.28,0,1,.42,1,m,!isInferred);b(0,.46,.06,.94,.12,.84,m,!isInferred);
      b(0,.72,-.38,1,.52,.22,m,!isInferred);
      for(const x of [-.44,.44])b(x,.52,0,.13,.40,1,m,!isInferred);
      for(const x of [-.44,.44])for(const z of [-.42,.42])b(x,.04,z,.07,.08,.07,mats.wood);
    }else if(type==='bed'){
      b(0,.22,0,1,.34,1,mats.wood);b(0,.41,0,.95,.14,.95,m,!isInferred);
      b(0,.64,-.46,1,.56,.08,mats.wood);
      b(-.22,.50,-.30,.38,.10,.24,mats.whiteboard);b(.22,.50,-.30,.38,.10,.24,mats.whiteboard);
    }else if(type==='cabinet'||type==='refrigerator'){
      b(0,.5,0,1,1,1,m,!isInferred);b(0,.52,.505,.94,.92,.02,mats.dark);
      b(0,.52,.518,.018,.90,.02,mats.metal);
      b(.05,.54,.53,.026,.18,.024,mats.metal);b(-.05,.54,.53,.026,.18,.024,mats.metal);
    }else if(type==='shelf'||type==='bookcase'){
      b(-.46,.5,0,.06,1,1,mats.wood,!isInferred);b(.46,.5,0,.06,1,1,mats.wood,!isInferred);
      b(0,.5,-.47,.94,1,.04,mats.dark);
      for(const y of [.06,.36,.66,.96])b(0,y,0,.94,.05,1,mats.wood,!isInferred);
    }else if(type==='door'){
      b(0,.98,0,1.06,.05,.24,mats.dark);b(-.51,.5,0,.05,1,.24,mats.dark);b(.51,.5,0,.05,1,.24,mats.dark);
      b(0,.5,0,.96,.96,.14,mats.wood,!isInferred);
      b(0,.70,.08,.68,.34,.02,mats.dark);b(0,.28,.08,.68,.34,.02,mats.dark);
      b(.36,.48,.11,.12,.03,.05,mats.metal);
    }else if(type==='windowpane'){
      b(0,.5,0,.96,.96,.08,mats.glass);
      b(0,.97,0,1.02,.06,.18,mats.metal);b(0,.03,0,1.02,.06,.18,mats.metal);
      b(-.48,.5,0,.06,1,.18,mats.metal);b(.48,.5,0,.06,1,.18,mats.metal);
      b(0,.5,0,.04,1,.14,mats.metal);b(0,.5,0,1,.04,.14,mats.metal);
    }else if(type==='clock'){
      const rim=mesh(g,cylGeo,mats.dark,0,.5,0,.50,.40,.50);rim.rotation.x=Math.PI/2;
      const face=mesh(g,cylGeo,mats.whiteboard,0,.5,.16,.44,.16,.44);face.rotation.x=Math.PI/2;
      b(0,.62,.26,.04,.24,.04,mats.dark);
      b(.11,.50,.26,.22,.035,.04,mats.dark);
    }else if(type==='painting'||type==='screen'){
      const frameMat=type==='painting'?mats.wood:mats.metal;
      b(0,.5,0,1,1,.32,frameMat);
      b(0,.5,.22,.92,.88,.18,type==='screen'?mats.whiteboard:m,!isInferred&&type==='painting');
      if(type==='screen')b(0,.04,.38,.78,.04,.18,mats.metal);
    }else if(type==='lamp'){
      c(0,.04,0,.28,.08,.28,mats.metal);c(0,.40,0,.05,.64,.05,mats.metal);c(0,.82,0,.44,.32,.44,m,!isInferred);
    }else if(type==='bottle'||type==='cup'||type==='vase'){
      c(0,.42,0,.45,.82,.45,m,!isInferred);
      if(type==='bottle'||type==='vase')c(0,.90,0,.22,.20,.22,m,!isInferred);
    }else if(type==='potted plant'){
      c(0,.18,0,.30,.36,.30,mats.pot);
      c(0,.35,0,.27,.04,.27,mats.dark);
      c(0,.48,0,.05,.26,.05,mats.wood);
      s(0,.66,0,.36,.20,.36,mats.foliage,!isInferred);
      s(-.16,.78,.12,.24,.18,.24,mats.foliage,!isInferred);
      s(.16,.80,-.10,.24,.18,.24,mats.foliage,!isInferred);
      s(0,.90,.02,.20,.15,.20,mats.foliage,!isInferred);
    }else if(type==='tv'){
      b(0,.62,0,1,.74,.08,mats.dark);b(0,.62,.048,.94,.66,.02,mats.screenGlass);
      b(0,.16,-.02,.08,.30,.08,mats.metal);b(0,.025,0,.48,.05,.38,mats.metal);
    }else if(type==='pillow'){
      s(0,.5,0,.5,.48,.5,m,!isInferred);
    }else if(type==='keyboard'||type==='book'||type==='cell phone'){
      b(0,.5,0,1,1,1,type==='book'?mats.wood:mats.dark,!isInferred);
    }else if(type==='mouse'){
      s(0,.45,0,.48,.45,.52,mats.dark,!isInferred);
    }else if(type==='backpack'||type==='handbag'){
      b(0,.48,0,.88,.92,.76,m,!isInferred);b(0,.32,.40,.68,.48,.18,mats.dark);
    }else if(type==='box'){
      b(0,.03,0,.96,.06,.96,mats.dark);b(0,.48,0,1,.84,1,m,!isInferred);b(0,.94,0,1.02,.08,1.02,mats.wood,!isInferred);
    }else if(type==='partition'){
      b(0,.5,0,.96,.94,.96,mats.glass);
      b(0,.98,0,1,.04,1,mats.metal);b(0,.02,0,1,.04,1,mats.metal);
      b(-.48,.5,0,.04,.94,1,mats.metal);b(.48,.5,0,.04,.94,1,mats.metal);
    }else if(type==='unknown_obj'){
      if(shapeHint==='partition'){
        b(0,.5,0,.94,.92,.94,m,!isInferred);
        b(0,.98,0,1,.04,1,mats.metal);b(0,.02,0,1,.04,1,mats.metal);
      }else if(shapeHint==='tall_block'){
        b(0,.03,0,.96,.06,.96,mats.dark);b(0,.52,0,1,.92,1,m,!isInferred);
        b(0,.52,.51,.88,.84,.02,mats.dark);
      }else if(shapeHint==='counter'){
        b(0,.94,0,1,.08,1,mats.wood,!isInferred);b(0,.45,0,.92,.90,.92,m,!isInferred);
      }else if(shapeHint==='panel'){
        b(0,.5,0,1,1,1,m,!isInferred);b(0,.5,.52,.90,.88,.03,mats.dark);
      }else{
        b(0,.03,0,.96,.06,.96,mats.dark);b(0,.52,0,1,.92,1,m,!isInferred);
      }
    }else{
      b(0,.5,0,1,1,1,m,!isInferred);
    }
  }

  function create(o){
    const group=new T.Group();group.userData.id=o.id;scene.add(group);
    const shape=new T.Group();group.add(shape);
    const rec={group,shape,kind:o.class,shapeHint:o.shapeHint||'',semantic:!!o.semanticSource,inferred:!!(o.inferredSeat||o.inferredTable),proxy:!!o.proxy,id:o.id,label:label(),nodes:[],bones:[],points:[],target:o};
    group.add(rec.label.sprite);
    if(o.points){
      rec.torsoGeometry=new T.SphereGeometry(1,12,10);
      rec.torso=new T.Mesh(rec.torsoGeometry,new T.MeshStandardMaterial({color:COLORS.person,side:T.DoubleSide,roughness:.8,transparent:true,opacity:.85}));
      shape.add(rec.torso);
      rec.neck=mesh(shape,cylGeo,mats.person,0,0,0,.045,.1,.045);
      for(let i=0;i<body(o).length;i++)rec.nodes.push(mesh(shape,sphereGeo,mats.person,0,0,0,i===0?.095:.043,i===0?.095:.043,i===0?.095:.043));
      for(const edge of boneEdges(o)){
        const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(new Float32Array(6),3));
        const ghost=new T.Line(geo,mats.ghost);shape.add(ghost);
        rec.bones.push({edge,ghost,mesh:mesh(shape,cylGeo,mats.person,0,0,0,.025,1,.025)});
      }
    }else if(o.class!=='person'){
      objectShape(shape,o.class,!!o.semanticSource,!!(o.inferredSeat||o.inferredTable),o.shapeHint||'');
    }
    rec.wire=new T.LineSegments(edgeGeo,mats.wire);group.add(rec.wire);
    const hasContactShadow=o.class==='person'||CVCore.FLOOR_CLASSES.has(o.class);
    if(hasContactShadow){
      const sd=new T.Mesh(shadowDiscGeo,shadowDiscMat);
      sd.rotation.x=-Math.PI/2;
      sd.renderOrder=-1;
      group.add(sd);
      rec.shadowDisc=sd;
    }
    return rec;
  }

  function disposeRecord(r){
    scene.remove(r.group);
    r.label.tex.dispose();r.label.sprite.material.dispose();
    r.surfaceMesh?.geometry.dispose();
    if(r.surfaceMesh?.material&&r.surfaceMesh.material!==mats.proxyPerson)r.surfaceMesh.material.dispose();
    r.sampledMat?.dispose();
    r.torsoGeometry?.dispose();r.torso?.material.dispose();
    r.bones.forEach(b=>b.ghost.geometry.dispose());
  }

  function updateLinks(opts){
    const edges=(opts.showLinks!==false&&opts.models!==false?opts.links||[]:[]).filter(e=>e.kind!=='mount'&&e.fromPos?.length===3&&e.toPos?.length===3);
    const key=edges.map(e=>`${e.from}>${e.to}:${e.kind}:${e.fromPos.map(n=>n.toFixed(2)).join(',')}:${e.toPos.map(n=>n.toFixed(2)).join(',')}`).join('|');
    if(key===linksKey)return;
    linksKey=key;
    if(linksGroup){
      linksGroup.traverse(obj=>{if(obj.isLine)obj.geometry.dispose();});
      scene.remove(linksGroup);
      linksGroup=null;
    }
    if(!edges.length)return;
    linksGroup=new T.Group();
    for(const e of edges){
      const aPt=new T.Vector3(...e.fromPos),bPt=new T.Vector3(...e.toPos);
      const dist=aPt.distanceTo(bPt);
      if(!Number.isFinite(dist)||dist<.03)continue;
      const arch=e.kind==='gaze'?.05:Math.min(.28,Math.max(.09,dist*.24));
      const mid=aPt.clone().add(bPt).multiplyScalar(.5);
      mid.y+=arch;
      const curve=new T.QuadraticBezierCurve3(aPt,mid,bPt);
      const geo=new T.BufferGeometry().setFromPoints(curve.getPoints(12));
      const line=new T.Line(geo,linkMats[e.kind]||linkMats.work);
      if(e.kind==='gaze')line.computeLineDistances();
      linksGroup.add(line);
      const dMat=linkDotMats[e.kind]||linkDotMats.work;
      for(const endPt of [aPt,bPt]){
        const dot=new T.Mesh(sphereGeo,dMat);
        dot.position.copy(endPt);dot.scale.setScalar(.022);
        linksGroup.add(dot);
      }
    }
    scene.add(linksGroup);
  }

  function update(items,opts){
    const enteringVolume=opts.depthMode==='volume'&&settings.depthMode!=='volume';
    if(opts.depthMode==='volume'){
      items=[];
      opts={...opts,grid:false,background:false,showLinks:false};
      if(enteringVolume)viewMode='volume-default';
    }
    if(opts.depthMode==='observed'){
      opts={...opts,observations:items};
      items=[];
      opts={...opts,grid:false,background:false,showLinks:false};
    }
    data=items;settings=opts;selection=opts.selected;
    // The floor contact discs still locate people when live shadow passes are disabled.
    renderer.shadowMap.enabled=opts.depthMode==='volume'||!opts.liveInterpolate;
    const pixelRatio=Math.min(devicePixelRatio,opts.liveInterpolate?1:1.5);
    if(renderer.getPixelRatio()!==pixelRatio)renderer.setPixelRatio(pixelRatio);
    mats.object.opacity=opts.background?.45:.88;
    const ids=new Set(items.map(o=>o.id));
    for(const [id,r] of records)if(!ids.has(id)){disposeRecord(r);records.delete(id);}
    const hdSurface=Boolean(roomTexture&&depthScene&&opts.depthMode==='surface'&&opts.hdTexture!==false&&opts.sampledColors!==false&&!opts.semanticColor);

    for(const o of items){
      let r=records.get(o.id);
      if(r&&(r.kind!==o.class||r.shapeHint!==(o.shapeHint||'')||r.semantic!==!!o.semanticSource||r.inferred!==!!(o.inferredSeat||o.inferredTable)||r.proxy!==!!o.proxy||r.nodes.length!==(body(o)?.length||0))){
        disposeRecord(r);records.delete(o.id);r=null;
      }
      if(!r){r=create(o);records.set(o.id,r);}
      r.group.visible=opts.models!==false;
      r.target=o;
      const xray=Boolean(opts.skeleton3d&&o.points);
      const liveLerp=Boolean(opts.liveInterpolate);
      if(o.surface){
        if(!r.surfaceMesh){
          r.surfaceMesh=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial({
            color:o.proxy?0x6bc4cc:COLORS.person,
            roughness:o.proxy?.72:.52,
            metalness:o.proxy?0:.04,
            side:T.DoubleSide,
            transparent:true,
            opacity:o.proxy?.92:1
          }));
          r.surfaceMesh.castShadow=true;
          r.surfaceMesh.receiveShadow=true;
          r.group.add(r.surfaceMesh);
        }
        const v=o.surface.positions;
        const useVC=opts.sampledColors!==false&&o.surface.colors&&o.surface.colors.length===v.length;
        const indexChanged=syncSurfaceLayout(T,r.surfaceMesh,o.surface,useVC);
        const g=r.surfaceMesh.geometry;
        if(g.attributes.position?.array.length===v.length){
          if(liveLerp&&r.surfaceReady&&!indexChanged){
            r.targetPositions=v;
            r.surfaceAnimating=true;
          }else{
            g.attributes.position.array.set(v);
            g.attributes.position.needsUpdate=true;
            r.targetPositions=v;
            r.surfaceAnimating=false;
          }
        }else{
          g.setAttribute('position',new T.BufferAttribute(v.slice(),3));
          g.deleteAttribute('normal');
          r.targetPositions=v;
          r.surfaceAnimating=false;
        }
        r.surfaceReady=true;
        if(g.attributes.normal&&g.attributes.normal.count!==v.length/3)g.deleteAttribute('normal');
        const sm=r.surfaceMesh.material;
        if(useVC){
          if(!sm.vertexColors){sm.vertexColors=true;sm.color.setHex(0xffffff);sm.needsUpdate=true;}
        }else{
          if(sm.vertexColors){sm.vertexColors=false;sm.color.setHex(o.proxy?0x5fb8c2:COLORS.person);sm.needsUpdate=true;}
        }
        if(!r.surfaceAnimating||!g.attributes.normal){
          g.computeVertexNormals();g.computeBoundingSphere();
        }
        sm.opacity=xray?.34:(o.predicting?.84:(o.proxy?.88:1));
        sm.depthWrite=!xray;
        r.shape.visible=xray;r.surfaceMesh.visible=true;
      }else{
        r.surfaceReady=false;r.targetPositions=null;r.surfaceAnimating=false;
        r.shape.visible=true;
        if(r.surfaceMesh)r.surfaceMesh.visible=false;
      }

      const orientTag=o.viewpoint?` · ${o.viewpoint.facing}`:'';
      const stateTag=o.predicting?' · dự đoán':o.stale?' · tạm mất':'';
      const text=(o.class!=='person'&&o.id!==selection)
        ?`${o.id} ${o.name||o.class}`
        :`${o.id} ${o.name||o.class}${o.posture?' · '+o.posture.label:''}${orientTag}${stateTag}`;
      if(r.label.text!==text){
        const c=r.label.c,ctx=c.getContext('2d');
        ctx.clearRect(0,0,c.width,c.height);
        ctx.fillStyle='#0e1923cc';
        ctx.beginPath();ctx.roundRect?.(6,6,c.width-12,c.height-12,12)||ctx.rect(6,6,c.width-12,c.height-12);ctx.fill();
        ctx.strokeStyle=o.id===selection?'#c9f77a99':o.predicting?'#ffe27a88':'#3a526377';ctx.lineWidth=2;ctx.stroke();
        ctx.fillStyle=o.id===selection?'#d7ff9f':o.predicting?'#ffe799':o.class==='person'?'#a1edf0':'#d5c4ff';
        ctx.font='600 22px sans-serif';ctx.textAlign='center';ctx.fillText(text,256,44,488);
        r.label.tex.needsUpdate=true;r.label.text=text;
      }
      r.label.sprite.visible=opts.labels!==false&&(o.class==='person'||o.id===selection);
      const hideRedundantSemantic=hdSurface&&Boolean(o.semanticSource)&&!o.inferredSeat&&!o.inferredTable&&o.class!=='person';
      if(o.outlineOnly||hideRedundantSemantic)r.shape.visible=false;
      r.wire.visible=opts.wire||!!o.outlineOnly||(hideRedundantSemantic&&o.id===selection);
      if(r.shadowDisc){
        const flY=depthScene?.roomShell?.bounds?.floorY??0;
        const showSd=opts.models!==false&&!o.wallSide&&!hideRedundantSemantic&&!o.outlineOnly;
        r.shadowDisc.visible=showSd;
        if(showSd){
          r.shadowDisc.position.set(o.x,flY+.004,o.z);
          const sw=o.class==='person'?.58:Math.max(.34,o.w*1.12);
          const sd=o.class==='person'?.58:Math.max(.34,o.d*1.12);
          r.shadowDisc.scale.set(sw,sd,1);
        }
      }
      r.wire.scale.set(o.w+.08,o.h+.08,o.d+.08);
      const labelPad=o.class==='person'?.28:Math.min(.20,Math.max(.09,o.h*.16));
      r.targetWirePos=new T.Vector3(o.x,o.y+o.h/2,o.z);
      r.targetLabelPos=new T.Vector3(o.x,o.y+o.h+labelPad,o.z);
      if(!liveLerp||!r.posInitialized){
        r.wire.position.copy(r.targetWirePos);
        r.label.sprite.position.copy(r.targetLabelPos);
        r.posInitialized=true;
      }
      updateSpriteScale(r);
      if(!o.points){
        const useSample=opts.sampledColors!==false&&o.sampledColor&&!o.inferredSeat&&!o.inferredTable;
        if(useSample){
          if(!r.sampledMat)r.sampledMat=new T.MeshStandardMaterial({roughness:.72,transparent:true,opacity:.92});
          r.sampledMat.color.setRGB(o.sampledColor[0],o.sampledColor[1],o.sampledColor[2]);
          r.sampledMat.opacity=opts.background?.45:.92;
          r.shape.traverse(ch=>{if(ch.isMesh&&ch.userData.tintRole==='primary')ch.material=r.sampledMat;});
        }else{
          r.shape.traverse(ch=>{if(ch.isMesh&&ch.userData.tintRole==='primary'&&ch.userData.defaultMat)ch.material=ch.userData.defaultMat;});
        }
        r.targetShapePos=new T.Vector3(o.x,o.y,o.z);
        r.targetYaw=o.yaw||0;
        if(!liveLerp||!r.initial){
          r.shape.position.copy(r.targetShapePos);
          r.shape.rotation.y=r.targetYaw;
          r.wire.rotation.y=r.targetYaw;
        }
        r.shape.scale.set(o.w,o.h,o.d);
        r.initial=true;
      }
    }
    // Anti-overlap 3D label vertical tier staggering (priority: selected > person > closer object)
    const visLabels=[...records.values()].filter(r=>r.group.visible&&r.label.sprite.visible&&r.targetLabelPos);
    visLabels.sort((a,b)=>{
      const pa=(a.id===selection?200:0)+(a.kind==='person'?100:0)-(a.target?.depth||5);
      const pb=(b.id===selection?200:0)+(b.kind==='person'?100:0)-(b.target?.depth||5);
      return pb-pa;
    });
    const placedLabels=[];
    for(const r of visLabels){
      const lp=r.targetLabelPos,baseY=lp.y;
      for(let tier=0;tier<3;tier++){
        const conflict=placedLabels.some(p=>Math.hypot(p.x-lp.x,p.z-lp.z)<.68&&Math.abs(p.y-lp.y)<.16);
        if(!conflict||lp.y-baseY>=.50)break;
        lp.y+=.17;
      }
      placedLabels.push(lp);
      if(!opts.liveInterpolate)r.label.sprite.position.copy(lp);
    }
    updateLinks(opts);

    grid.visible=opts.grid;
    if(depthScene?.roomShell&&opts.predicted!==false){
      grid.position.y=depthScene.roomShell.bounds.floorY-.005;
    }else{
      grid.position.y=0;
    }
    bgMesh.visible=Boolean(opts.background&&!(depthScene&&opts.depthMode!=='off'));
    const lightBounds=opts.depthMode==='volume'?currentVolume()?.bounds:depthScene?.roomShell?.bounds;
    if(lightBounds){
      const b=lightBounds;
      const cx=(b.leftX+b.rightX)/2,cz=(b.frontZ+b.backZ)/2;
      const span=Math.max(3,b.rightX-b.leftX,b.frontZ-b.backZ);
      if(opts.depthMode==='volume')light.position.set(cx-span*.42,b.ceilY+Math.max(4.8,span),cz+span*.56);
      else light.position.set(cx-1.8,b.ceilY+4.8,cz+3.2);
      light.target.position.set(cx,b.floorY,cz);
      light.target.updateMatrixWorld();
      const size=opts.depthMode==='volume'?Math.max(7.5,span*.84):7.5;
      if(light.shadow.camera.right!==size){
        Object.assign(light.shadow.camera,{left:-size,right:size,top:size,bottom:-size,far:Math.max(24,span*3)});
        light.shadow.camera.updateProjectionMatrix();
      }
    }

    // Only hard-clip to camera frustum when strictly in camera-only mode with room completion disabled.
    const cfg=opts.config;
    if(opts.depthMode!=='volume'&&viewMode==='camera'&&opts.predicted===false&&cfg&&Math.abs(depthScene?.camPitch||0)<.05){
      const tx=Math.tan(cfg.fov*Math.PI/360),ty=tx*cfg.height/cfg.width,cy=cfg.cameraHeight-(cfg.groundOffset||0);
      renderer.clippingPlanes=[
        new T.Plane(new T.Vector3(1,0,-tx).normalize(),0),
        new T.Plane(new T.Vector3(-1,0,-tx).normalize(),0),
        new T.Plane(new T.Vector3(0,1,-ty).normalize(),-cy/Math.hypot(1,ty)),
        new T.Plane(new T.Vector3(0,-1,-ty).normalize(),cy/Math.hypot(1,ty))
      ];
    }else{
      renderer.clippingPlanes=[];
    }
    applyDepth();
    solidScene.set(currentVolume(),opts.volumePeople,opts);
    if(opts.depthMode==='volume'&&currentVolume()&&(enteringVolume||framedVolume!==currentVolume())){
      framedVolume=currentVolume();view(viewMode);
    }
    if(opts.depthMode!=='volume')framedVolume=null;
    if(viewMode==='camera')cameraAligned();
  }

  function setBackground(source,cfg){
    if(!source){bgMesh.visible=false;return;}
    try{
      const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
      if(!w||!h)return;
      const height=Math.round(480*h/w);
      if(bgCanvas.height!==height)bgCanvas.height=height;
      bgCtx.drawImage(source,0,0,480,height);bgTexture.needsUpdate=true;
      const planeWidth=16*Math.tan(cfg.fov*Math.PI/360);
      bgMesh.scale.set(planeWidth,planeWidth*h/w,1);
      bgMesh.position.y=cfg.cameraHeight-(cfg.groundOffset||0);
      bgMesh.visible=!!settings.background&&!(depthScene&&settings.depthMode!=='off');
    }catch{}
  }

  let observedRoomMesh=null,observedPeopleMesh=null,observedCamera=null;
  function removeObserved(mesh){
    if(mesh){scene.remove(mesh);mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();}
  }
  function observedMesh(surface){
    if(!surface?.indices.length)return null;
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(surface.positions,3));
    geometry.setAttribute('uv',new T.BufferAttribute(surface.uvs,2));
    geometry.setIndex(new T.BufferAttribute(surface.indices,1));
    const map=new T.CanvasTexture(surface.texture);map.colorSpace=T.SRGBColorSpace;
    map.generateMipmaps=false;map.minFilter=T.LinearFilter;
    const material=new T.MeshBasicMaterial({map,side:T.DoubleSide,alphaTest:.45,toneMapped:false});
    const mesh=new T.Mesh(geometry,material);mesh.userData.surface=surface;scene.add(mesh);return mesh;
  }
  function cropObserved(mesh){
    if(!mesh)return;
    const box=settings.isolate&&settings.observations?.find(o=>o.id===selection)?.bbox;
    const key=box?box.join(','):'all';
    if((mesh.userData.crop||'all')===key)return;
    const s=mesh.userData.surface,cfg=settings.config,indices=[];
    if(box){
      for(let i=0;i<s.cells.length;i++){
        const u=(s.uvs[i*8]+s.uvs[i*8+6])*.5*cfg.width,v=(1-(s.uvs[i*8+1]+s.uvs[i*8+7])*.5)*cfg.height;
        if(u>=box[0]&&u<=box[0]+box[2]&&v>=box[1]&&v<=box[1]+box[3])
          indices.push(...s.indices.subarray(i*6,i*6+6));
      }
    }
    mesh.geometry.setIndex(new T.BufferAttribute(box?new Uint32Array(indices):s.indices,1));mesh.userData.crop=key;
  }
  function setObservedPeople(surface,registration=null){
    removeObserved(observedPeopleMesh);
    observedPeopleMesh=observedMesh(surface);
    if(registration)observedCamera=registration;
    if(observedPeopleMesh){
      observedPeopleMesh.visible=settings.depthMode==='observed'&&settings.models!==false;
      observedPeopleMesh.renderOrder=2;
      cropObserved(observedPeopleMesh);
    }
    if(viewMode==='camera'&&settings.depthMode==='observed')cameraAligned();
  }
  function clearDepthObjects(){
    removeObserved(observedRoomMesh);removeObserved(observedPeopleMesh);
    observedRoomMesh=observedPeopleMesh=null;
    observedCamera=null;
    for(const obj of [depthPoints,depthMesh,occludedMeshObj,roomShellMesh,roomShellEdges,planarProjMesh]){
      if(obj){scene.remove(obj);obj.geometry.dispose();if(obj.material!==mats.roomEdge)obj.material.dispose();}
    }
    if(archRoomGroup){
      archRoomGroup.traverse(ch=>{
        if(ch.isMesh){
          ch.geometry.dispose();
          if(ch.material&&!Object.values(mats).includes(ch.material))ch.material.dispose();
        }
      });
      scene.remove(archRoomGroup);
      archRoomGroup=null;
    }
    if(roomTexture){roomTexture.dispose();roomTexture=null;}
    if(cleanPlateTexture){cleanPlateTexture.dispose();cleanPlateTexture=null;}
    hdMapActive=false;
    depthPoints=depthMesh=occludedMeshObj=roomShellMesh=roomShellEdges=planarProjMesh=null;
  }

  function buildArchAndPlanarRoom(cloud){
    const rs=cloud.roomShell;
    if(!rs||!rs.bounds)return;
    const B=rs.bounds,L=B.leftX,R=B.rightX,Fl=B.floorY,Ce=B.ceilY,Fr=B.frontZ,Bk=B.backZ;
    const W=Math.max(1,R-L),H=Math.max(1,Ce-Fl),D=Math.max(1,Fr-Bk);
    const g=new T.Group();
    const liftTone=(rgb,lo=.26,hi=.84)=>{
      const r=rgb?.[0]??.45,gr=rgb?.[1]??.52,bl=rgb?.[2]??.58;
      const lum=.299*r+.587*gr+.114*bl;
      const sc=lum<lo?lo/Math.max(.05,lum):lum>hi?hi/lum:1;
      return new T.Color(Math.min(.92,r*sc),Math.min(.92,gr*sc),Math.min(.94,bl*sc));
    };
    const faceMap=Object.fromEntries((rs.faces||[]).map(f=>[f.name,f]));
    const makePanel=(w,h,mat,pos,rot,rx=1,ry=1,rcv=true)=>{
      const geo=new T.PlaneGeometry(w,h);
      if(rx!==1||ry!==1){
        const uv=geo.attributes.uv;
        for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*rx,uv.getY(i)*ry);
      }
      const m=new T.Mesh(geo,mat);
      m.position.set(...pos);m.rotation.set(...rot);
      m.receiveShadow=rcv;
      g.add(m);return m;
    };
    // 1. Watertight inward-facing PBR architectural surfaces (FrontSide = automatic Dollhouse open-view!)
    const floorMat=new T.MeshStandardMaterial({color:liftTone(faceMap.floor?.rgb,.24,.70),map:floorTex,roughness:.74,metalness:.04,side:T.FrontSide});
    const backMat=new T.MeshStandardMaterial({color:liftTone(faceMap.backWall?.rgb,.32,.84),map:wallTex,roughness:.88,metalness:.02,side:T.FrontSide});
    const leftMat=new T.MeshStandardMaterial({color:liftTone(faceMap.leftWall?.rgb,.30,.82),map:wallTex,roughness:.88,metalness:.02,side:T.FrontSide});
    const rightMat=new T.MeshStandardMaterial({color:liftTone(faceMap.rightWall?.rgb,.30,.82),map:wallTex,roughness:.88,metalness:.02,side:T.FrontSide});
    const ceilMat=new T.MeshStandardMaterial({color:liftTone(faceMap.ceiling?.rgb,.38,.86),map:wallTex,roughness:.94,side:T.FrontSide});

    makePanel(W,D,floorMat,[(L+R)/2,Fl,(Fr+Bk)/2],[-Math.PI/2,0,0],W/.7,D/.7,true);
    makePanel(W,H,backMat,[(L+R)/2,(Fl+Ce)/2,Bk],[0,0,0],W/1.6,H/1.6,true);
    makePanel(D,H,leftMat,[L,(Fl+Ce)/2,(Fr+Bk)/2],[0,Math.PI/2,0],D/1.6,H/1.6,true);
    makePanel(D,H,rightMat,[R,(Fl+Ce)/2,(Fr+Bk)/2],[0,-Math.PI/2,0],D/1.6,H/1.6,true);
    makePanel(W,D,ceilMat,[(L+R)/2,Ce,(Fr+Bk)/2],[Math.PI/2,0,0],W/1.8,D/1.8,false);

    // 2. Architectural baseboards along floor-wall seams (grounds walls cleanly in 3D!)
    const bh=.09,bt=.022;
    const addTrim=(sx,sy,sz,px,py,pz)=>{
      const m=new T.Mesh(new T.BoxGeometry(sx,sy,sz),mats.baseboard);
      m.position.set(px,py,pz);m.receiveShadow=true;g.add(m);
    };
    addTrim(W,bh,bt,(L+R)/2,Fl+bh/2,Bk+bt/2);
    addTrim(bt,bh,D,L+bt/2,Fl+bh/2,(Fr+Bk)/2);
    addTrim(bt,bh,D,R-bt/2,Fl+bh/2,(Fr+Bk)/2);

    // 3. Recessed ceiling LED panel fixtures
    const lw=Math.min(.95,W*.26),ld=Math.min(.36,D*.14);
    for(const zFrac of [.34,.68]){
      const m=new T.Mesh(new T.BoxGeometry(lw,.016,ld),mats.ceilLight);
      m.position.set((L+R)/2,Ce-.012,Bk+D*zFrac);
      g.add(m);
    }
    archRoomGroup=g;
    scene.add(archRoomGroup);

    // 4. Clean Planar Projective Texture Mesh (for Hybrid mode: zero depth cracks, flat architectural planes!)
    const cfg=cloud.camConfig||settings.config||{width:640,height:360,fov:60,cameraHeight:1.3};
    const camY=Number.isFinite(rs.camOriginY)?rs.camOriginY:(cfg.cameraHeight-(cfg.groundOffset||0));
    const pitch=rs.camPitch||cloud.camPitch||0;
    const cp=Math.cos(pitch),sp=Math.sin(pitch);
    const fLen=cfg.width/(2*Math.tan((cfg.fov||60)*Math.PI/360));
    const pPos=[],pNorm=[],pUv=[],pIdx=[];
    const addSubFace=(p0,p1,p2,p3,normal,nx=16,ny=12)=>{
      const eps=.009;
      const gridIdx=new Int32Array((nx+1)*(ny+1)).fill(-1);
      const insideFlags=new Uint8Array((nx+1)*(ny+1));
      const lerp3=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
      for(let j=0;j<=ny;j++){
        const ty=j/ny;
        const leftPt=lerp3(p0,p3,ty),rightPt=lerp3(p1,p2,ty);
        for(let i=0;i<=nx;i++){
          const tx=i/nx;
          const pt=lerp3(leftPt,rightPt,tx);
          const vx=pt[0]+normal[0]*eps,vy=pt[1]+normal[1]*eps,vz=pt[2]+normal[2]*eps;
          const dy=vy-camY;
          const dyc=dy*cp-vz*sp,zc=dy*sp+vz*cp;
          const gi=j*(nx+1)+i;
          if(zc>=-.22)continue;
          const u=.5+(vx*fLen/(-zc))/cfg.width;
          const v=.5-(dyc*fLen/(-zc))/cfg.height;
          if(u>=-.02&&u<=1.02&&v>=-.02&&v<=1.02){
            gridIdx[gi]=pPos.length/3;
            pPos.push(vx,vy,vz);
            pNorm.push(normal[0],normal[1],normal[2]);
            pUv.push(Math.max(0,Math.min(1,u)),1-Math.max(0,Math.min(1,v)));
            insideFlags[gi]=1;
          }
        }
      }
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
        const a=j*(nx+1)+i,b=a+1,c=a+(nx+1),d=c+1;
        if(insideFlags[a]&&insideFlags[b]&&insideFlags[c]&&insideFlags[d]){
          pIdx.push(gridIdx[a],gridIdx[b],gridIdx[d],gridIdx[a],gridIdx[d],gridIdx[c]);
        }
      }
    };
    addSubFace([L,Fl,Fr],[R,Fl,Fr],[R,Fl,Bk],[L,Fl,Bk],[0,1,0],16,14);
    addSubFace([L,Fl,Bk],[R,Fl,Bk],[R,Ce,Bk],[L,Ce,Bk],[0,0,1],18,12);
    addSubFace([L,Fl,Fr],[L,Fl,Bk],[L,Ce,Bk],[L,Ce,Fr],[1,0,0],14,12);
    addSubFace([R,Fl,Bk],[R,Fl,Fr],[R,Ce,Fr],[R,Ce,Bk],[-1,0,0],14,12);
    if(pIdx.length){
      const pg=new T.BufferGeometry();
      pg.setAttribute('position',new T.BufferAttribute(new Float32Array(pPos),3));
      pg.setAttribute('normal',new T.BufferAttribute(new Float32Array(pNorm),3));
      pg.setAttribute('uv',new T.BufferAttribute(new Float32Array(pUv),2));
      pg.setIndex(pIdx);
      const tex=cleanPlateTexture||roomTexture;
      planarProjMesh=new T.Mesh(pg,new T.MeshStandardMaterial({
        map:tex||null,color:tex?0xffffff:0x78909c,roughness:.88,side:T.FrontSide,
        polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
      }));
      planarProjMesh.receiveShadow=true;
      scene.add(planarProjMesh);
    }
  }

  function updateCleanPlate(canvas){
    if(!canvas||!canvas.width||!canvas.height)return;
    try{
      if(!cleanPlateTexture){
        cleanPlateTexture=new T.CanvasTexture(canvas);
        cleanPlateTexture.colorSpace=T.SRGBColorSpace;
        cleanPlateTexture.minFilter=T.LinearFilter;
        cleanPlateTexture.magFilter=T.LinearFilter;
      }
      cleanPlateTexture.needsUpdate=true;
      if(planarProjMesh&&planarProjMesh.material.map!==cleanPlateTexture){
        planarProjMesh.material.map=cleanPlateTexture;
        planarProjMesh.material.color.setHex(0xffffff);
        planarProjMesh.material.needsUpdate=true;
      }
    }catch{}
  }

  function setDepthScene(cloud,texSource=null){
    clearDepthObjects();
    depthScene=cloud;cropKey='';
    if(!cloud){solidScene.set(null,null,settings);framedVolume=null;}
    if(cloud){
      observedRoomMesh=observedMesh(cloud.observed);
      const geom=(withUv=false)=>{
        const g=new T.BufferGeometry();
        g.setAttribute('position',new T.BufferAttribute(cloud.positions,3));
        g.setAttribute('color',new T.BufferAttribute(cloud.colors,3));
        if(withUv&&cloud.uvs?.length===cloud.count*2){
          const uvFlip=new Float32Array(cloud.count*2);
          for(let i=0;i<cloud.count;i++){uvFlip[i*2]=cloud.uvs[i*2];uvFlip[i*2+1]=1-cloud.uvs[i*2+1];}
          g.setAttribute('uv',new T.BufferAttribute(uvFlip,2));
        }
        return g;
      };
      if(texSource&&(texSource.width||texSource.videoWidth)>0){
        try{
          roomTexture=new T.CanvasTexture(texSource);
          roomTexture.colorSpace=T.SRGBColorSpace;
          roomTexture.anisotropy=Math.min(8,renderer.capabilities?.getMaxAnisotropy?.()||4);
          roomTexture.minFilter=T.LinearMipmapLinearFilter;
          roomTexture.magFilter=T.LinearFilter;
          roomTexture.needsUpdate=true;
        }catch{roomTexture=null;}
      }
      depthPoints=new T.Points(geom(false),new T.PointsMaterial({size:.05,vertexColors:true,sizeAttenuation:true}));
      depthMesh=new T.Mesh(geom(true),new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.94,flatShading:false}));
      scene.add(depthPoints,depthMesh);

      if(cloud.occludedMesh){
        const og=new T.BufferGeometry();
        og.setAttribute('position',new T.BufferAttribute(cloud.occludedMesh.positions,3));
        og.setAttribute('color',new T.BufferAttribute(cloud.occludedMesh.colors,3));
        og.setIndex(new T.BufferAttribute(cloud.occludedMesh.indices,1));
        if(cloud.occludedMesh.normals?.length===cloud.occludedMesh.positions.length){
          og.setAttribute('normal',new T.BufferAttribute(cloud.occludedMesh.normals,3));
        }else{
          og.computeVertexNormals();
        }
        occludedMeshObj=new T.Mesh(og,new T.MeshStandardMaterial({
          vertexColors:true,side:T.DoubleSide,roughness:.95,flatShading:false,
          polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1
        }));
        scene.add(occludedMeshObj);
      }

      if(cloud.roomShell){
        const sg=new T.BufferGeometry();
        sg.setAttribute('position',new T.BufferAttribute(cloud.roomShell.positions,3));
        sg.setAttribute('color',new T.BufferAttribute(cloud.roomShell.colors,3));
        sg.setAttribute('normal',new T.BufferAttribute(cloud.roomShell.normals,3));
        sg.setIndex(new T.BufferAttribute(cloud.roomShell.indices,1));
        // FrontSide + inward normals = automatic dollhouse culling when viewing from outside/top!
        roomShellMesh=new T.Mesh(sg,new T.MeshStandardMaterial({
          vertexColors:true,side:T.FrontSide,roughness:.94,transparent:true,opacity:.42,depthWrite:false,
          polygonOffset:true,polygonOffsetFactor:4,polygonOffsetUnits:4
        }));
        roomShellMesh.renderOrder=-1;
        const eg=new T.BufferGeometry();
        eg.setAttribute('position',new T.BufferAttribute(cloud.roomShell.edges,3));
        roomShellEdges=new T.LineSegments(eg,mats.roomEdge);
        scene.add(roomShellMesh,roomShellEdges);
        buildArchAndPlanarRoom(cloud);
      }
    }
    applyDepth();
  }

  function applyDepth(){
    if(!depthScene)return;
    const mode=settings.depthMode||'architectural';
    if(observedRoomMesh)observedRoomMesh.visible=mode==='observed'&&settings.roomShell!==false;
    if(observedPeopleMesh)observedPeopleMesh.visible=mode==='observed'&&settings.models!==false;
    if(mode==='observed'){cropObserved(observedRoomMesh);cropObserved(observedPeopleMesh);}
    const isArch=mode==='architectural'||mode==='hybrid';
    const showPred=settings.predicted!==false&&!settings.isolate&&mode==='surface';
    depthPoints.visible=mode==='points';
    depthMesh.visible=mode==='surface';
    const wantHd=Boolean(roomTexture&&depthMesh?.geometry?.getAttribute('uv')&&settings.hdTexture!==false&&settings.sampledColors!==false&&!settings.semanticColor);
    if(depthMesh&&wantHd!==hdMapActive){
      hdMapActive=wantHd;
      depthMesh.material.map=wantHd?roomTexture:null;
      depthMesh.material.vertexColors=!wantHd;
      depthMesh.material.roughness=wantHd?.90:.94;
      depthMesh.material.needsUpdate=true;
    }
    if(occludedMeshObj)occludedMeshObj.visible=showPred&&settings.occludedFill!==false;
    if(archRoomGroup)archRoomGroup.visible=isArch&&settings.roomShell!==false&&!settings.isolate;
    if(planarProjMesh)planarProjMesh.visible=mode==='hybrid'&&settings.roomShell!==false&&!settings.isolate&&Boolean(cleanPlateTexture||roomTexture);
    if(roomShellMesh)roomShellMesh.visible=showPred&&settings.roomShell!==false;
    if(roomShellEdges)roomShellEdges.visible=(showPred||isArch)&&settings.roomShell!==false&&mode!=='off';
    if(mode==='volume')return;

    const key=(settings.isolate?selection:'all')+'|'+settings.config?.width+'|'+mode;
    if(key===cropKey)return;
    cropKey=key;
    const selected=settings.isolate&&data.find(o=>o.id===selection),cfg=settings.config;
    const mask=Array.from({length:depthScene.count},(_,i)=>{
      if(depthScene.hidden?.[i])return false;
      if(!selected||!cfg)return true;
      const u=depthScene.uvs[i*2]*cfg.width,v=depthScene.uvs[i*2+1]*cfg.height,b=selected.bbox;
      return u>=b[0]&&u<=b[0]+b[2]&&v>=b[1]&&v<=b[1]+b[3];
    });
    depthPoints.geometry.setIndex(mask.flatMap((v,i)=>v?[i]:[]));
    const ix=[];
    for(let i=0;i<depthScene.indices.length;i+=3){
      const a=depthScene.indices[i],b=depthScene.indices[i+1],c=depthScene.indices[i+2];
      if(mask[a]&&mask[b]&&mask[c])ix.push(a,b,c);
    }
    depthMesh.geometry.setIndex(ix);
    depthMesh.geometry.computeVertexNormals();
  }

  const up=new T.Vector3(0,1,0),a=new T.Vector3(),b=new T.Vector3(),v=new T.Vector3();
  function render(t){
    requestAnimationFrame(render);
    if(!active||document.hidden)return;
    // Camera-visible pixels already account for the desk/monitor occlusion.
    // In a novel view the reconstructed depths determine the ordering.
    if(observedPeopleMesh)observedPeopleMesh.material.depthTest=viewMode!=='camera';
    const dt=Math.min(.1,Math.max(.004,(t-(lastFrame||t-16.6))/1000));
    lastFrame=t;
    const alpha=settings.liveInterpolate?(1-Math.exp(-20*dt)):1;
    for(const r of records.values()){
      const o=r.target;
      // 60 FPS continuous interpolation of labels, wireframes, object CAD transforms & human surface meshes
      if(settings.liveInterpolate){
        if(r.targetWirePos)r.wire.position.lerp(r.targetWirePos,alpha);
        if(r.targetLabelPos)r.label.sprite.position.lerp(r.targetLabelPos,alpha);
        if(!o.points&&r.targetShapePos){
          r.shape.position.lerp(r.targetShapePos,alpha*.85);
          if(Number.isFinite(r.targetYaw)){
            let dy=r.targetYaw-r.shape.rotation.y;
            while(dy>Math.PI)dy-=Math.PI*2;
            while(dy<-Math.PI)dy+=Math.PI*2;
            r.shape.rotation.y+=dy*alpha*.85;
            r.wire.rotation.y=r.shape.rotation.y;
          }
        }
        if(r.surfaceAnimating&&r.surfaceMesh&&r.targetPositions){
          const g=r.surfaceMesh.geometry;
          const posArr=g.attributes.position?.array;
          const tgt=r.targetPositions;
          if(posArr&&posArr.length===tgt.length){
            let maxDiff=0;
            for(let k=0;k<posArr.length;k++){
              const diff=tgt[k]-posArr[k];
              const ad=Math.abs(diff);
              if(ad>maxDiff)maxDiff=ad;
              posArr[k]+=diff*alpha;
            }
            if(maxDiff>4e-4){
              g.attributes.position.needsUpdate=true;
              g.computeVertexNormals();
              g.computeBoundingSphere();
            }else{
              posArr.set(tgt);
              g.attributes.position.needsUpdate=true;
              g.computeVertexNormals();
              g.computeBoundingSphere();
              r.surfaceAnimating=false;
            }
          }
        }
      }
      updateSpriteScale(r);
      if(!o.points||(o.surface&&!settings.skeleton3d))continue;
      const ps=body(o);
      ps.forEach((p,i)=>{
        if(!r.points[i])r.points[i]=new T.Vector3(...p.world);
        r.points[i].lerp(v.set(...p.world),alpha);
        r.nodes[i].visible=inside(p)&&!(i>0&&i<(o.landmarks?11:5));
        r.nodes[i].position.copy(r.points[i]);
        const radius=i===0?.11:o.landmarks&&([1,2,3,4,5,6,7,8,9,10,17,18,19,20,21,22,29,30,31,32].includes(i))?.022:.052;
        r.nodes[i].scale.setScalar(radius);
      });
      if(r.torso){
        const [ls,rs,lh,rh]=torsoIds(o);
        r.neck.visible=[0,ls,rs].every(i=>inside(ps[i]));
        if(r.neck.visible){
          a.copy(r.points[ls]).add(r.points[rs]).multiplyScalar(.5);b.copy(r.points[0]);
          r.neck.position.copy(a).add(b).multiplyScalar(.5);
          v.subVectors(b,a);r.neck.scale.set(.045,v.length(),.045);r.neck.quaternion.setFromUnitVectors(up,v.normalize());
        }
        r.torso.material.opacity=1;
        r.torso.visible=[ls,rs,lh,rh].every(i=>ps[i]?.score>=.45);
        if(r.torso.visible){
          const shoulder=r.points[ls].clone().add(r.points[rs]).multiplyScalar(.5);
          const hip=r.points[lh].clone().add(r.points[rh]).multiplyScalar(.5);
          const axis=shoulder.clone().sub(hip);
          r.torso.position.copy(shoulder).add(hip).multiplyScalar(.5);
          r.torso.scale.set(Math.max(.08,r.points[ls].distanceTo(r.points[rs])*.56),axis.length()*.64,.13);
          r.torso.quaternion.setFromUnitVectors(up,axis.normalize());
        }
      }
      for(const bone of r.bones){
        const [i,j]=bone.edge,clear=ps[i]?.score>=.45&&ps[j]?.score>=.45;
        bone.mesh.visible=clear;bone.ghost.visible=false;
        a.copy(r.points[i]);b.copy(r.points[j]);
        if(clear){
          bone.mesh.position.copy(a).add(b).multiplyScalar(.5);
          v.subVectors(b,a);
          const thick=(o.landmarks?[23,24,25,26,27,28]:[11,12,13,14,15,16]).includes(i)?.062:.044;
          bone.mesh.scale.set(thick,v.length(),thick);
          bone.mesh.quaternion.setFromUnitVectors(up,v.normalize());
        }
      }
    }
    if(settings.depthMode!=='volume'||viewMode!=='camera')controls.update();
    if(settings.depthMode==='volume')solidScene.updateVisibility(currentVolume(),settings,camera.position.toArray());
    renderer.render(scene,camera);
    settings.onDrawn?.();
    frames++;
    if(t-fpsStart>1000){onStats(Math.round(frames*1000/(t-fpsStart)),'WebGL');frames=0;fpsStart=t;}
  }
  requestAnimationFrame(render);

  function cameraAligned(){
    const cfg=settings.config;if(!cfg)return;
    if(settings.depthMode==='volume'&&currentVolume()){
      applyVolumeFrame('camera');return;
    }
    camera.up.set(0,1,0);
    const cy=cfg.cameraHeight-(cfg.groundOffset||0);
    const pitch=depthScene?.camPitch||0;
    camera.fov=2*Math.atan(Math.tan(cfg.fov*Math.PI/360)/Math.min(camera.aspect,cfg.width/cfg.height))*180/Math.PI;
    camera.updateProjectionMatrix();
    if(observedCamera&&settings.depthMode==='observed'){
      const {a,b,dx,dy}=observedCamera,ar=camera.aspect,sourceAR=cfg.width/cfg.height;
      const transform=new T.Matrix4().set(a,b/ar,0,2*dx*Math.min(1,sourceAR/ar),
        -b*ar,a,0,-2*dy*Math.min(1,ar/sourceAR),0,0,1,0,0,0,0,1);
      camera.projectionMatrix.premultiply(transform);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    camera.position.set(0,cy,0);
    controls.target.set(0,cy-3.2*Math.sin(pitch),-3.2*Math.cos(pitch));
    controls.update();
  }
  let userOrbit=false;
  controls.addEventListener('start',()=>{
    userOrbit=true;controls.autoRotate=false;renderer.clippingPlanes=[];
    if(settings.depthMode!=='volume')viewMode='orbit';
  });
  controls.addEventListener('change',()=>{
    if(userOrbit&&settings.depthMode==='volume'&&viewMode!=='orbit'){viewMode='orbit';camera.up.set(0,1,0);}
  });
  controls.addEventListener('end',()=>{userOrbit=false;});
  function applyVolumeFrame(kind){
    const room=currentVolume();if(!room)return;
    const frame=volumeFrame(room,kind,camera.aspect);
    const b=room.bounds,span=Math.max(1,b.rightX-b.leftX,b.frontZ-b.backZ,b.ceilY-b.floorY);
    camera.fov=frame.vfov;camera.near=.045;camera.far=Math.max(90,span*12);camera.updateProjectionMatrix();
    controls.maxDistance=Math.max(32,span*7);
    camera.up.fromArray(frame.up);camera.position.fromArray(frame.position);controls.target.fromArray(frame.target);
    controls.update();camera.position.fromArray(frame.position);camera.lookAt(controls.target);
  }
  function roomCenter(){
    const b=depthScene?.roomShell?.bounds;
    return b?[(b.leftX+b.rightX)/2,(b.floorY+b.ceilY)*.38,(b.frontZ+b.backZ)/2]:[0,1.0,-2.8];
  }
  function view(kind){
    viewMode=kind;
    if(kind!=='auto')controls.autoRotate=false;
    if(settings.depthMode==='volume'){
      renderer.clippingPlanes=[];controls.autoRotate=kind==='auto';applyVolumeFrame(kind);return;
    }
    camera.up.set(0,1,0);
    if(kind==='camera'){cameraAligned();return;}
    renderer.clippingPlanes=[];
    camera.fov=48;camera.updateProjectionMatrix();
    const [cx,cy,cz]=roomCenter();
    const span=depthScene?.roomShell?Math.max(3.6,depthScene.roomShell.bounds.width,depthScene.roomShell.bounds.depth):4.2;
    if(kind==='top'){camera.position.set(cx,Math.max(7.2,span*2.0),cz+.02);controls.target.set(cx,0,cz);}
    else if(kind==='left'){camera.position.set(cx-span*1.35,cy+.55,cz+.15);controls.target.set(cx,cy,cz);}
    else if(kind==='right'){camera.position.set(cx+span*1.35,cy+.55,cz+.15);controls.target.set(cx,cy,cz);}
    else if(kind==='back'){camera.position.set(cx,cy+1.0,cz-span*1.35);controls.target.set(cx,cy,cz);}
    else if(kind==='auto'){camera.position.set(cx+span*1.05,cy+1.9,cz+span*1.05);controls.target.set(cx,cy,cz);controls.autoRotate=true;}
    else if(settings.depthMode==='observed'){
      const y=settings.config.cameraHeight-(settings.config.groundOffset||0);
      camera.position.set(span*.20,y+.20,.38);
      controls.target.set(0,y-.02,-2.5);
    }
    else{camera.position.set(cx+span*1.08,cy+2.3,cz+span*1.08);controls.target.set(cx,cy,cz);}
    controls.update();
  }
  function focusOn(o){
    if(!o)return;
    if(settings.depthMode==='volume'&&currentVolume()){
      const entity=[...(currentVolume().entities||[]),...(settings.volumePeople?.entities||[])].find(e=>e.id===o.id);
      if(!entity?.center)return;
      const target=new T.Vector3().fromArray(entity.center),size=Math.max(.6,...(entity.size||[]));
      const dir=camera.position.clone().sub(controls.target).normalize();
      viewMode='orbit';controls.autoRotate=false;camera.up.set(0,1,0);camera.fov=36;camera.updateProjectionMatrix();
      camera.position.copy(target).addScaledVector(dir,size*2.5);controls.target.copy(target);controls.update();return;
    }
    viewMode='orbit';controls.autoRotate=false;renderer.clippingPlanes=[];
    camera.fov=48;camera.updateProjectionMatrix();
    const ty=o.y+Math.max(.35,o.h*.52);
    controls.target.set(o.x,ty,o.z);
    camera.position.set(o.x+1.35,ty+.65,o.z+2.05);
    controls.update();
  }
  function screenshot(){
    renderer.render(scene,camera);
    return renderer.domElement.toDataURL('image/png');
  }
  new ResizeObserver(()=>{
    if(!vp.clientWidth)return;
    renderer.setSize(vp.clientWidth,vp.clientHeight);
    camera.aspect=vp.clientWidth/vp.clientHeight;
    camera.updateProjectionMatrix();
    if(viewMode==='camera')cameraAligned();
    else if(settings.depthMode==='volume'&&viewMode!=='orbit')applyVolumeFrame(viewMode);
  }).observe(vp);

  let start;
  renderer.domElement.onpointerdown=e=>start=[e.clientX,e.clientY];
  renderer.domElement.addEventListener('pointerup',e=>{
    if(!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
    const rect=renderer.domElement.getBoundingClientRect(),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
    if(settings.depthMode==='volume'){
      const id=solidScene.pick(ray);if(id!=null)onSelect(id);return;
    }
    if(settings.depthMode==='observed'){
      const hit=ray.intersectObjects([observedPeopleMesh,observedRoomMesh].filter(m=>m?.visible),false)[0];
      if(hit?.uv){
        const x=hit.uv.x*settings.config.width,y=(1-hit.uv.y)*settings.config.height;
        const candidates=(settings.observations||[]).filter(({bbox:b})=>b&&x>=b[0]&&x<=b[0]+b[2]&&y>=b[1]&&y<=b[1]+b[3]);
        candidates.sort((a,b)=>a.bbox[2]*a.bbox[3]-b.bbox[2]*b.bbox[3]);
        if(candidates.length)onSelect(candidates[0].id);
      }
      return;
    }
    for(const h of ray.intersectObjects([...records.values()].map(r=>r.group),true)){
      let n=h.object;while(n.parent&&!n.userData.id)n=n.parent;
      if(n.userData.id){onSelect(n.userData.id);break;}
    }
  });
  view('camera');
  return {update,setBackground,setDepthScene,setObservedPeople,updateCleanPlate,view,focusOn,screenshot,setActive:v=>active=v,type:'WebGL'};
}

function canvasRenderer(vp,onSelect,onStats){
  const c=document.createElement('canvas');c.style.touchAction='none';c.setAttribute('aria-label','Cảnh 3D tương thích Canvas');vp.append(c);
  const ctx=c.getContext('2d');
  let items=[],opts={},yaw=.55,pitch=.37,zoom=78,W=1,H=1,dirty=true,active=true,drag=null,bg=null,bgCfg={},last=0,frames=0,fpsStart=performance.now(),viewMode='camera',depthScene=null;
  const solidCanvas=createVolumeCanvas(),currentVolume=()=>opts.volumeRoom||depthScene?.volumeRoom;
  let focusVolume=null;
  const bgCanvas=document.createElement('canvas'),bgCtx=bgCanvas.getContext('2d');bgCanvas.width=480;bgCanvas.height=360;

  const project=([x,y,z])=>{
    if(viewMode==='camera'&&opts.config){
      const cfg=opts.config,cy=cfg.cameraHeight-(cfg.groundOffset||0);
      const pitch=depthScene?.camPitch||0;
      let dy=y-cy,rz=z;
      if(Math.abs(pitch)>.01){
        const cp=Math.cos(pitch),sp=Math.sin(pitch);
        const ny=dy*cp-rz*sp,nz=dy*sp+rz*cp;
        dy=ny;rz=nz;
      }
      const f=Math.min(W,H*cfg.width/cfg.height)/(2*Math.tan(cfg.fov*Math.PI/360))*zoom/78,depth=Math.max(.18,-rz);
      return[W/2+x*f/depth,H/2-dy*f/depth,rz];
    }
    const zc=z+3.2;
    const rx=x*Math.cos(yaw)-zc*Math.sin(yaw),rz=x*Math.sin(yaw)+zc*Math.cos(yaw);
    return[W/2+rx*zoom,H*.58-(y*Math.cos(pitch)-rz*Math.sin(pitch))*zoom,rz*Math.cos(pitch)+y*Math.sin(pitch)];
  };

  function virtualCameraWorld(){
    if(viewMode==='camera'&&opts.config)return[0,opts.config.cameraHeight-(opts.config.groundOffset||0),0];
    const distCam=8.5;
    const cy=Math.sin(pitch)*distCam,horiz=Math.cos(pitch)*distCam;
    return[Math.sin(yaw)*horiz,cy,-3.2+Math.cos(yaw)*horiz];
  }

  const radius=(world,r)=>Math.max(1,Math.abs(project([world[0]+r,world[1],world[2]])[0]-project(world)[0]));
  function path(ps,color,fill,width=1){
    ctx.beginPath();ps.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));
    if(fill){ctx.closePath();ctx.fillStyle=color;ctx.fill();}
    else{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
  }
  function cube(faces,x,y,z,w,h,d,col){
    const points=[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]].map(([a,b,c])=>project([x+a*w/2,y+b*h,z+c*d/2]));
    [[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7],[4,5,6,7]].forEach((indices,i)=>{
      const ps=indices.map(j=>points[j]);
      faces.push({ps,depth:ps.reduce((a,p)=>a+p[2],0)/4,col:`rgb(${col.map(c=>Math.round(c*[.65,.55,.8,.7,1][i])).join(',')})`});
    });
  }

  function drawDepthPoints(){
    if(!depthScene||opts.depthMode!=='points')return;
    const d=depthScene,selected=opts.isolate&&items.find(o=>o.id===opts.selected),cfg=opts.config;
    const included=i=>{
      if(d.hidden?.[i])return false;
      if(!selected||!cfg)return true;
      const u=d.uvs[i*2]*cfg.width,v=d.uvs[i*2+1]*cfg.height,b=selected.bbox;
      return u>=b[0]&&u<=b[0]+b[2]&&v>=b[1]&&v<=b[1]+b[3];
    };
    const ps=Array.from({length:d.count},(_,i)=>project(d.positions.subarray(i*3,i*3+3)));
    const order=Array.from({length:d.count},(_,i)=>i).filter(included).sort((a,b)=>ps[a][2]-ps[b][2]);
    const r=viewMode==='camera'?Math.max(1.5,W/d.width*.65):Math.max(1,zoom*.026);
    for(const i of order){
      const p=ps[i];
      ctx.fillStyle=`rgb(${[0,1,2].map(c=>Math.round(d.colors[i*3+c]*255)).join(',')})`;
      ctx.fillRect(p[0]-r/2,p[1]-r/2,r,r);
    }
  }

  function appendDepthFaces(faces){
    if(!depthScene||opts.depthMode!=='surface')return;
    const d=depthScene,selected=opts.isolate&&items.find(o=>o.id===opts.selected),cfg=opts.config;
    const showPred=opts.predicted!==false&&!opts.isolate;

    // 1. Dollhouse Room Shell walls & floor (inward-facing normals culled from outside)
    if(showPred&&opts.roomShell!==false&&d.roomShell){
      const camPos=virtualCameraWorld();
      for(const fMeta of d.roomShell.faces){
        const toCam=[camPos[0]-fMeta.center[0],camPos[1]-fMeta.center[1],camPos[2]-fMeta.center[2]];
        const vis=fMeta.normal[0]*toCam[0]+fMeta.normal[1]*toCam[1]+fMeta.normal[2]*toCam[2];
        if(vis<=0)continue;
        const projPts=fMeta.pts.map(project);
        faces.push({
          ps:projPts,
          depth:projPts.reduce((s,p)=>s+p[2],0)/4-.15,
          col:`rgba(${fMeta.rgb.map(v=>Math.round(v*255)).join(',')},0.55)`
        });
      }
    }

    // 2. Observed surface triangles (no stray floating dots!)
    const included=i=>{
      if(d.hidden?.[i])return false;
      if(!selected)return true;
      const u=d.uvs[i*2]*cfg.width,v=d.uvs[i*2+1]*cfg.height,b=selected.bbox;
      return u>=b[0]&&u<=b[0]+b[2]&&v>=b[1]&&v<=b[1]+b[3];
    };
    const ps=Array.from({length:d.count},(_,i)=>project(d.positions.subarray(i*3,i*3+3)));
    for(let n=0;n<d.indices.length;n+=3){
      const ids=[d.indices[n],d.indices[n+1],d.indices[n+2]];
      if(!ids.every(included))continue;
      const a=ids.map(i=>Array.from(d.positions.subarray(i*3,i*3+3)));
      const u=a[1].map((v,i)=>v-a[0][i]),v=a[2].map((v,i)=>v-a[0][i]);
      const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],L=Math.hypot(...normal)||1;
      const shade=.6+.4*Math.abs((normal[0]*.3+normal[1]*.5+normal[2]*.8)/L);
      faces.push({
        ps:ids.map(i=>ps[i]),
        depth:ids.reduce((s,i)=>s+ps[i][2],0)/3,
        col:`rgb(${[0,1,2].map(c=>Math.round(ids.reduce((s,i)=>s+d.colors[i*3+c],0)*85*shade)).join(',')})`
      });
    }

    // 3. Inpainted occluded background surface behind people
    if(showPred&&opts.occludedFill!==false&&d.occludedMesh){
      const om=d.occludedMesh;
      const ops=Array.from({length:om.count},(_,i)=>project(om.positions.subarray(i*3,i*3+3)));
      for(let n=0;n<om.indices.length;n+=3){
        const ids=[om.indices[n],om.indices[n+1],om.indices[n+2]];
        const a=ids.map(i=>Array.from(om.positions.subarray(i*3,i*3+3)));
        const u=a[1].map((v,i)=>v-a[0][i]),v=a[2].map((v,i)=>v-a[0][i]);
        const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],L=Math.hypot(...normal)||1;
        const shade=.58+.42*Math.abs((normal[0]*.3+normal[1]*.5+normal[2]*.8)/L);
        faces.push({
          ps:ids.map(i=>ops[i]),
          depth:ids.reduce((s,i)=>s+ops[i][2],0)/3-.02,
          col:`rgb(${[0,1,2].map(c=>Math.round(ids.reduce((s,i)=>s+om.colors[i*3+c],0)*85*shade)).join(',')})`
        });
      }
    }
  }

  let observedPeople=null,observedCamera=null;
  function drawObserved(){
    const surfaces=[opts.roomShell!==false&&depthScene?.observed,opts.models!==false&&observedPeople].filter(Boolean);
    const box=opts.isolate&&items.find(o=>o.id===opts.selected)?.bbox;
    if(viewMode==='camera'){
      const ar=opts.config.width/opts.config.height,w=Math.min(W,H*ar)*zoom/78,h=w/ar;
      if(observedCamera){
        const {a,b,dx,dy}=observedCamera;
        ctx.translate(W/2+dx*w,H/2+dy*h);ctx.transform(a,b,-b,a,0,0);ctx.translate(-W/2,-H/2);
      }
      if(box){
        ctx.beginPath();ctx.rect((W-w)/2+box[0]*w/opts.config.width,(H-h)/2+box[1]*h/opts.config.height,
          box[2]*w/opts.config.width,box[3]*h/opts.config.height);ctx.clip();
      }
      for(const s of surfaces)ctx.drawImage(s.texture,(W-w)/2,(H-h)/2,w,h);
    }else{
      const cells=[];
      for(const s of surfaces){
        for(let i=0;i<s.cells.length;i++){
          const k=s.cells[i]*4;
          if(s.rgba[k+3]<100)continue;
          if(box){
            const x=s.uvs[8*i]*opts.config.width,y=(1-s.uvs[8*i+1])*opts.config.height;
            if(x<box[0]||y<box[1]||x>box[0]+box[2]||y>box[1]+box[3])continue;
          }
          const corners=[0,1,3,2].map(j=>{
            const n=(4*i+j)*3;return project(s.positions.subarray(n,n+3));
          });
          cells.push({corners,z:corners[0][2],color:'rgb('+s.rgba.slice(k,k+3).join(',')+')'});
        }
      }
      cells.sort((a,b)=>a.z-b.z);
      for(const cell of cells)path(cell.corners,cell.color,true);
    }
  }
  function draw(){
    ctx.clearRect(0,0,W,H);
    ctx.save();
    if(opts.depthMode==='volume'){
      const room=currentVolume();
      if(room){
        const free=viewMode==='orbit'||viewMode==='auto';
        const frame=volumeFrame(room,viewMode,W/H,free?{yaw,pitch,zoom:zoom/78}:null);
        if(!free&&viewMode!=='camera'&&zoom!==78){
          frame.position=frame.position.map((v,i)=>frame.target[i]+(v-frame.target[i])*78/zoom);
        }
        if(focusVolume&&free){
          const d=Math.max(.6,...(focusVolume.size||[]))*2.5*78/zoom;
          frame.target=focusVolume.center;
          frame.position=[frame.target[0]+d*Math.sin(yaw)*Math.cos(pitch),frame.target[1]+d*Math.sin(pitch),
            frame.target[2]+d*Math.cos(yaw)*Math.cos(pitch)];
        }
        solidCanvas.draw(ctx,W,H,room,opts.volumePeople,opts,frame);
      }
      ctx.restore();frames++;opts.onDrawn?.();return;
    }
    if(viewMode==='camera'&&opts.config){
      const ar=opts.config.width/opts.config.height,w=Math.min(W,H*ar),h=w/ar;
      ctx.beginPath();ctx.rect((W-w)/2,(H-h)/2,w,h);ctx.clip();
    }
    if(opts.depthMode==='observed'){
      drawObserved();ctx.restore();frames++;opts.onDrawn?.();return;
    }
    const gridY=depthScene?.roomShell&&opts.predicted!==false?depthScene.roomShell.bounds.floorY:0;
    if(opts.grid){
      for(let n=-12;n<=12;n++){
        path([project([n/2,gridY,-10]),project([n/2,gridY,2])],n===0?'#4c626d':'#24353f',false,.7);
        path([project([-6,gridY,n/2-4]),project([6,gridY,n/2-4])],'#24353f',false,.7);
      }
    }

    if(opts.depthMode==='points')drawDepthPoints();
    const faces=[];
    appendDepthFaces(faces);

    // Human 3D meshes
    for(const o of (opts.models===false?[]:items)){
      if(!o.surface)continue;
      const m=o.surface,ps=Array.from({length:m.positions.length/3},(_,i)=>Array.from(m.positions.subarray(i*3,i*3+3)));
      const useVC=opts.sampledColors!==false&&m.colors&&m.colors.length===m.positions.length;
      for(let i=0;i<m.indices.length;i+=3){
        const ia=m.indices[i],ib=m.indices[i+1],ic=m.indices[i+2];
        const a=ps[ia],b=ps[ib],c=ps[ic];
        const u=b.map((v,j)=>v-a[j]),v=c.map((v,j)=>v-a[j]);
        const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],L=Math.hypot(...normal)||1;
        const shade=.48+.52*Math.abs((normal[0]*.3+normal[1]*.5+normal[2]*.8)/L);
        const poly=viewMode==='camera'&&opts.predicted===false?CVCore.clipCameraPolygon([a,b,c],opts.config):[a,b,c];
        if(poly.length<3)continue;
        const projected=poly.map(project);
        const baseRgb=useVC?[Math.round((m.colors[ia*3]+m.colors[ib*3]+m.colors[ic*3])*85),Math.round((m.colors[ia*3+1]+m.colors[ib*3+1]+m.colors[ic*3+1])*85),Math.round((m.colors[ia*3+2]+m.colors[ib*3+2]+m.colors[ic*3+2])*85)]:[110,216,220];
        faces.push({ps:projected,depth:projected.reduce((s,p)=>s+p[2],0)/projected.length,col:`rgb(${baseRgb.map(v=>Math.round(v*shade)).join(',')})`});
      }
    }

    // Object 3D meshes
    for(const o of (opts.models===false?[]:items)){
      if(o.points||o.class==='person'||o.outlineOnly)continue;
      const {x,y,z,w,h,d}=o;
      const col=opts.sampledColors!==false&&o.sampledColor&&!o.inferredSeat&&!o.inferredTable?o.sampledColor.map(v=>Math.round(v*255)):o.semanticSource?[142,197,182]:[183,162,237];
      const b=(xx,yy,zz,ww,hh,dd,cc=col)=>cube(faces,x+xx*w,y+yy*h,z+zz*d,ww*w,hh*h,dd*d,cc);
      if(o.class==='chair'){b(0,.45,0,1,.07,1);b(0,.5,-.45,1,.5,.07);for(const a of [-.4,.4])for(const f of [-.4,.4])b(a,0,f,.06,.45,.06);}
      else if(o.class==='dining table'||o.class==='desk'){b(0,.9,0,1,.1,1,opts.sampledColors!==false&&o.sampledColor&&!o.inferredTable?col:[150,132,114]);for(const a of [-.42,.42])for(const f of [-.42,.42])b(a,0,f,.055,.9,.055);}
      else if(o.class==='laptop'){b(0,0,0,1,.06,1);b(0,.06,-.45,1,.94,.06);b(0,.13,-.41,.88,.78,.02,[36,66,78]);}
      else if(o.class==='couch'){b(0,0,0,1,.48,1);b(0,.48,-.38,1,.52,.22);for(const a of [-.44,.44])b(a,.48,0,.12,.32,1);}
      else if(o.class==='bed'){b(0,0,0,1,.36,1);b(0,.36,-.45,1,.5,.09,[150,132,114]);}
      else if(o.class==='bottle'||o.class==='cup'||o.class==='vase'){b(0,0,0,1,.8,1);if(o.class==='bottle')b(0,.8,0,.45,.2,.45);}
      else if(o.class==='tv'){b(0,.15,0,1,.78,.10);b(0,0,0,.45,.07,.4);}
      else if(o.class==='door'||o.class==='windowpane'||o.class==='painting'||o.class==='screen'){b(0,0,0,1,1,.16,o.class==='door'?[150,132,114]:o.class==='windowpane'?[136,196,216]:col);}
      else b(0,0,0,1,1,1);
    }

    faces.sort((a,b)=>a.depth-b.depth).forEach(f=>{
      path(f.ps,f.col,true);
      if(!f.col.startsWith('rgba')){ctx.strokeStyle=f.col;ctx.lineWidth=.45;ctx.stroke();}
    });

    // 3D Scene Graph Link Arcs (Canvas fallback)
    if(opts.showLinks!==false&&opts.models!==false&&opts.links?.length){
      const colMap={seat:'#74d9dd',work:'#c9f77a',use:'#ffe27a',support:'#b7a1f5',gaze:'#ff9b6a'};
      for(const e of opts.links){
        if(e.kind==='mount'||!e.fromPos||!e.toPos)continue;
        const mid=[(e.fromPos[0]+e.toPos[0])/2,(e.fromPos[1]+e.toPos[1])/2+.18,(e.fromPos[2]+e.toPos[2])/2];
        const p0=project(e.fromPos),pm=project(mid),p1=project(e.toPos);
        ctx.save();
        ctx.strokeStyle=colMap[e.kind]||'#c9f77a';
        ctx.lineWidth=1.4;
        if(e.kind==='gaze')ctx.setLineDash([4,3]);
        ctx.beginPath();ctx.moveTo(p0[0],p0[1]);ctx.quadraticCurveTo(pm[0],pm[1],p1[0],p1[1]);ctx.stroke();
        ctx.restore();
      }
    }

    // Room architectural corner wireframe
    if(depthScene?.roomShell&&opts.predicted!==false&&opts.roomShell!==false&&!opts.isolate&&opts.depthMode==='surface'){
      const e=depthScene.roomShell.edges;
      for(let i=0;i<e.length;i+=6){
        path([project([e[i],e[i+1],e[i+2]]),project([e[i+3],e[i+4],e[i+5]])],'#5d8c9e88',false,1);
      }
    }

    // Fallback skeletons, bounding wires & crisp labels
    for(const o of [...(opts.models===false?[]:items)].sort((a,b)=>a.z-b.z)){
      ctx.globalAlpha=o.stale?.45:1;
      if(o.points&&(!o.surface||opts.skeleton3d)){
        const ps=body(o),[ls,rs,lh,rh]=torsoIds(o);
        if([0,ls,rs].every(i=>inside(ps[i]))){
          const shoulder=ps[ls].world.map((v,i)=>(v+ps[rs].world[i])/2);
          path([project(shoulder),project(ps[0].world)],'#6ed8dc',false,radius(shoulder,.09));
        }
        if([ls,rs,lh,rh].every(i=>ps[i]?.score>=.45)){
          path(CVCore.clipCameraPolygon([ls,rs,rh,lh].map(i=>ps[i].world),opts.config).map(project),'#69bec6',true);
        }
        for(const [i,j] of boneEdges(o)){
          const a=ps[i],b=ps[j],clear=a?.score>=.45&&b?.score>=.45;
          if(!clear)continue;
          const segment=CVCore.clipCameraBone(a.world,b.world,opts.config);
          if(!segment)continue;
          path(segment.map(project),'#6ed8dc',false,radius(a.world,.09));
        }
        ps.forEach((p,i)=>{
          if(!inside(p)||(i>0&&i<(o.landmarks?11:5)))return;
          const a=project(p.world);
          ctx.beginPath();ctx.arc(a[0],a[1],radius(p.world,i===0?.11:.05),0,Math.PI*2);ctx.fillStyle='#b4eff2';ctx.fill();
        });
      }
      if(opts.wire||o.outlineOnly){
        const {x,y,z,w,h,d}=o,pts=[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]].map(([a,b,c])=>project([x+a*w/2,y+b*h,z+c*d/2]));
        for(const [a,b] of [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]]){
          path([pts[a],pts[b]],o.id===opts.selected?'#c9f77a88':'#a799cb44',false);
        }
      }
      if(opts.labels!==false){
        const pad=Math.min(.22,Math.max(.08,o.h*.14));
        const p=project([o.x,o.y+o.h+pad,o.z]);
        const orientTag=o.viewpoint?` · ${o.viewpoint.facing}`:'';
        const text=`${o.id} ${o.name||o.class}${o.posture?' · '+o.posture.label:''}${orientTag}${o.stale?' · tạm mất':''}`;
        ctx.font='600 10px sans-serif';ctx.textAlign='center';
        const tw=Math.min(220,ctx.measureText(text).width+16);
        ctx.fillStyle='#0e1923eb';ctx.fillRect(p[0]-tw/2,p[1]-13,tw,20);
        ctx.fillStyle=o.id===opts.selected?'#d1ff9c':'#c9dfe9';ctx.fillText(text,p[0],p[1],208);
      }
      ctx.globalAlpha=1;
    }
    ctx.textAlign='left';ctx.font='8px sans-serif';ctx.fillStyle='#8194a0';
    ctx.fillText('CANVAS · PHÒNG & KHỐI 3D',16,H-16);
    ctx.restore();
    frames++;
    opts.onDrawn?.();
  }

  let autoSpin=false;
  function loop(t){
    requestAnimationFrame(loop);
    if(!active||document.hidden||t-last<32)return;
    last=t;
    if(autoSpin&&viewMode==='auto'){yaw+=.015;dirty=true;}
    if(dirty){draw();dirty=false;}
    if(t-fpsStart>1000){onStats(Math.round(frames*1000/(t-fpsStart)),'Canvas');frames=0;fpsStart=t;}
  }
  requestAnimationFrame(loop);

  new ResizeObserver(()=>{
    W=vp.clientWidth;H=vp.clientHeight;if(!W)return;
    const d=Math.min(devicePixelRatio,1.5);c.width=W*d;c.height=H*d;ctx.setTransform(d,0,0,d,0,0);dirty=true;
  }).observe(vp);
  c.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,moved:false};c.setPointerCapture(e.pointerId);};
  c.onpointermove=e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.abs(dx)+Math.abs(dy)>1)drag.moved=true;
    viewMode='orbit';autoSpin=false;yaw+=dx*.008;pitch=Math.max(-.1,Math.min(1.5,pitch+dy*.006));drag.x=e.clientX;drag.y=e.clientY;dirty=true;
  };
  c.onpointerup=e=>{
    if(drag&&!drag.moved){
      const r=c.getBoundingClientRect();let best=null,d=60;
      if(opts.depthMode==='volume'){
        const id=solidCanvas.pick(e.clientX-r.left,e.clientY-r.top);if(id!=null)onSelect(id);drag=null;return;
      }
      for(const o of items){const p=project([o.x,o.y+o.h/2,o.z]),v=Math.hypot(e.clientX-r.left-p[0],e.clientY-r.top-p[1]);if(v<d){best=o.id;d=v;}}
      if(best)onSelect(best);
    }
    drag=null;
  };
  c.onwheel=e=>{e.preventDefault();zoom=Math.max(22,Math.min(180,zoom-e.deltaY*.08));dirty=true;};
  return{
    type:'Canvas',
    setDepthScene:d=>{depthScene=d;observedPeople=observedCamera=null;dirty=true;},
    setObservedPeople:(s,m)=>{observedPeople=s;if(m)observedCamera=m;dirty=true;},
    updateCleanPlate:()=>{},
    update:(d,s)=>{
      if(s.depthMode==='volume'&&opts.depthMode!=='volume'){viewMode='volume-default';yaw=.62;pitch=.54;zoom=78;focusVolume=null;}
      items=d;opts=s;dirty=true;if(active&&W>1&&s.depthMode!=='volume'){draw();dirty=false;}
    },
    setActive:v=>{active=v;dirty=true;},
    view:kind=>{
      viewMode=kind;autoSpin=kind==='auto';focusVolume=null;
      if(opts.depthMode==='volume'){
        yaw=kind==='left'?-Math.PI/2:kind==='right'?Math.PI/2:kind==='back'?Math.PI:kind==='top'?0:.62;
        pitch=kind==='top'?Math.PI/2-.001:['left','back','right'].includes(kind)?.055:.54;
        zoom=78;dirty=true;return;
      }
      yaw=kind==='orbit'||kind==='auto'?.55:kind==='left'?-Math.PI/2:kind==='right'?Math.PI/2:kind==='back'?Math.PI:0;
      pitch=kind==='top'?1.48:kind==='camera'?0:(kind==='left'||kind==='right'||kind==='back')?.18:.37;
      zoom=78;dirty=true;
    },
    focusOn:o=>{
      focusVolume=opts.depthMode==='volume'&&[...(currentVolume()?.entities||[]),...(opts.volumePeople?.entities||[])].find(e=>e.id===o?.id);
      viewMode='orbit';autoSpin=false;yaw=.45;pitch=.28;zoom=focusVolume?78:118;dirty=true;
    },
    screenshot:()=>{draw();return c.toDataURL('image/png');},
    setBackground:(source,cfg)=>{
      bg=source;bgCfg=cfg;
      if(source){
        try{
          const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
          if(w&&h){bgCanvas.height=Math.round(480*h/w);bgCtx.drawImage(source,0,0,480,bgCanvas.height);}
        }catch{}
      }
      dirty=true;
    }
  };
}
