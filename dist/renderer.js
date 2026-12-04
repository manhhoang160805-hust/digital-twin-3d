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
  renderer.setClearColor(0x10171e,0);
  vp.append(renderer.domElement);

  const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.08,90),controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;controls.maxDistance=32;controls.minDistance=.5;controls.maxPolarAngle=Math.PI*.88;
  controls.autoRotate=false;controls.autoRotateSpeed=1.6;
  scene.add(new T.HemisphereLight(0xd7f0ff,0x364352,2.5));
  const light=new T.DirectionalLight(0xffffff,2.1);light.position.set(-3,8,5);scene.add(light);
  const fillLight=new T.DirectionalLight(0xd5eaff,1.05);fillLight.position.set(4,5,-4);scene.add(fillLight);
  const grid=new T.GridHelper(24,48,0x50676f,0x25353f);scene.add(grid);

  const boxGeo=new T.BoxGeometry(1,1,1),sphereGeo=new T.SphereGeometry(1,12,10),cylGeo=new T.CylinderGeometry(1,1,1,10),edgeGeo=new T.EdgesGeometry(boxGeo);
  const mats={
    person:new T.MeshStandardMaterial({color:COLORS.person,roughness:.68}),
    proxyPerson:new T.MeshStandardMaterial({color:0x5fb8c2,roughness:.76,side:T.DoubleSide,transparent:true,opacity:.84}),
    object:new T.MeshStandardMaterial({color:COLORS.object,roughness:.72,transparent:true,opacity:.86,depthWrite:true}),
    semanticObj:new T.MeshStandardMaterial({color:COLORS.semanticObj,roughness:.78,transparent:true,opacity:.72,depthWrite:true}),
    inferredSeat:new T.MeshStandardMaterial({color:0x6ea8ba,roughness:.85,transparent:true,opacity:.45,depthWrite:false}),
    inferredTable:new T.MeshStandardMaterial({color:0x9c8874,roughness:.88,transparent:true,opacity:.44,depthWrite:false}),
    wood:new T.MeshStandardMaterial({color:0x8c7b6b,roughness:.82,transparent:true,opacity:.88}),
    dark:new T.MeshStandardMaterial({color:0x263f4b,roughness:.6}),
    metal:new T.MeshStandardMaterial({color:0x768996,roughness:.45}),
    foliage:new T.MeshStandardMaterial({color:0x5fa87a,roughness:.8}),
    glass:new T.MeshStandardMaterial({color:0x88c4d8,roughness:.25,transparent:true,opacity:.38}),
    ghost:new T.LineDashedMaterial({color:0xf2b76b,dashSize:.045,gapSize:.03,transparent:true,opacity:.65}),
    wire:new T.LineBasicMaterial({color:0xbcaee5,transparent:true,opacity:.45}),
    roomEdge:new T.LineBasicMaterial({color:0x5d8c9e,transparent:true,opacity:.58})
  };

  let records=new Map(),data=[],selection=null,settings={},active=true,lastFrame=0,frames=0,fpsStart=performance.now();
  let depthScene=null,depthPoints=null,depthMesh=null,occludedMeshObj=null,roomShellMesh=null,roomShellEdges=null,linksGroup=null,linksKey='',cropKey='',viewMode='camera',roomTexture=null,hdMapActive=false;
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

  function mesh(g,geo,mat,x,y,z,sx,sy,sz){const m=new T.Mesh(geo,mat);m.position.set(x,y,z);m.scale.set(sx,sy,sz);g.add(m);return m;}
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
      b(0,.46,0,.92,.065,.92,m,!isInferred);
      if(type!=='bench'){
        b(0,.74,-.42,.84,.44,.065,m,!isInferred);
        if(type==='chair'){
          for(const x of [-.42,.42])b(x,.60,-.04,.055,.045,.72,isInferred?m:mats.metal);
        }
      }
      for(const x of [-.38,.38])for(const z of [-.38,.38])b(x,.23,z,.05,.46,.05,isInferred?m:mats.metal);
    }else if(type==='dining table'||type==='desk'){
      const topMat=isInferred?mats.inferredTable:mats.wood;
      b(0,.94,0,1,.08,1,topMat,!isInferred);
      for(const x of [-.44,.44])for(const z of [-.42,.42])b(x,.46,z,.055,.92,.055,isInferred?mats.inferredTable:mats.metal);
    }else if(type==='laptop'){
      b(0,.04,0,1,.07,1,mats.metal,true);
      const lid=new T.Group();lid.position.set(0,.07,-.45);lid.rotation.x=-.24;g.add(lid);
      tagPrimary(mesh(lid,boxGeo,mats.metal,0,.46,0,1,.92,.06),mats.metal);
      mesh(lid,boxGeo,mats.dark,0,.46,.035,.9,.78,.02);
    }else if(type==='couch'){
      b(0,.28,0,1,.44,1,m,!isInferred);b(0,.70,-.38,1,.54,.22,m,!isInferred);
      for(const x of [-.44,.44])b(x,.52,0,.12,.38,1,m,!isInferred);
      for(const x of [-.44,.44])for(const z of [-.42,.42])b(x,.04,z,.07,.08,.07,mats.wood);
    }else if(type==='bed'){
      b(0,.24,0,1,.36,1,m,!isInferred);b(0,.62,-.45,1,.52,.09,mats.wood);b(0,.45,-.28,.86,.10,.26,mats.semanticObj);
    }else if(type==='cabinet'||type==='refrigerator'){
      b(0,.5,0,1,1,1,m,!isInferred);b(0,.52,.51,.92,.92,.02,mats.dark);b(.04,.52,.53,.03,.18,.02,mats.metal);b(-.04,.52,.53,.03,.18,.02,mats.metal);
    }else if(type==='shelf'||type==='bookcase'){
      b(-.46,.5,0,.07,1,1,mats.wood,!isInferred);b(.46,.5,0,.07,1,1,mats.wood,!isInferred);
      for(const y of [.06,.36,.66,.96])b(0,y,0,.96,.05,1,mats.wood,!isInferred);
    }else if(type==='door'){
      b(0,.5,0,1,1,.18,mats.wood,!isInferred);s(.36,.48,.14,.04,.04,.04,mats.metal);
    }else if(type==='windowpane'){
      b(0,.5,0,1,1,.12,mats.glass);
      b(0,.97,0,1,.06,.16,mats.metal);b(0,.03,0,1,.06,.16,mats.metal);
      b(-.47,.5,0,.06,1,.16,mats.metal);b(.47,.5,0,.06,1,.16,mats.metal);b(0,.5,0,.04,1,.14,mats.metal);
    }else if(type==='painting'||type==='screen'){
      const frameMat=type==='painting'?mats.wood:mats.metal;
      b(0,.5,0,1,1,.35,frameMat);
      b(0,.5,.26,.90,.88,.22,m,!isInferred);
    }else if(type==='lamp'){
      c(0,.04,0,.28,.08,.28,mats.metal);c(0,.40,0,.05,.64,.05,mats.metal);c(0,.82,0,.44,.32,.44,m,!isInferred);
    }else if(type==='bottle'||type==='cup'||type==='vase'){
      c(0,.42,0,.45,.82,.45,m,!isInferred);
      if(type==='bottle'||type==='vase')c(0,.90,0,.22,.20,.22,m,!isInferred);
    }else if(type==='potted plant'){
      c(0,.18,0,.32,.36,.32,mats.wood);
      c(0,.46,0,.05,.32,.05,mats.wood);
      s(0,.62,0,.36,.18,.36,mats.foliage,!isInferred);
      s(-.15,.76,.11,.24,.17,.24,mats.foliage,!isInferred);
      s(.15,.78,-.10,.25,.18,.25,mats.foliage,!isInferred);
      s(0,.89,.02,.20,.14,.20,mats.foliage,!isInferred);
    }else if(type==='tv'){
      b(0,.60,0,1,.76,.08,mats.metal);b(0,.60,.05,.94,.68,.02,mats.dark);b(0,.15,0,.08,.30,.08,mats.metal);b(0,.03,0,.48,.06,.38,mats.metal);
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
    data=items;settings=opts;selection=opts.selected;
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
            color:o.proxy?0x5fb8c2:COLORS.person,
            roughness:o.proxy?.76:.56,
            metalness:o.proxy?0:.04,
            side:T.DoubleSide,
            transparent:true,
            opacity:o.proxy?.88:1
          }));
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
      r.label.sprite.visible=opts.labels!==false&&(!(o.inferredSeat||o.inferredTable||o.unknownObject)||o.id===selection);
      const hideRedundantSemantic=hdSurface&&Boolean(o.semanticSource)&&!o.inferredSeat&&!o.inferredTable&&o.class!=='person';
      if(o.outlineOnly||hideRedundantSemantic)r.shape.visible=false;
      r.wire.visible=opts.wire||!!o.outlineOnly||(hideRedundantSemantic&&o.id===selection);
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

    // Only hard-clip to camera frustum when strictly in camera-only mode with room completion disabled.
    const cfg=opts.config;
    if(viewMode==='camera'&&opts.predicted===false&&cfg&&Math.abs(depthScene?.camPitch||0)<.05){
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
    if(viewMode==='camera')cameraAligned();
  }

  function setBackground(source,cfg){
    if(!source){bgMesh.visible=false;return;}
    try{
      const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
      if(!w||!h)return;
      bgCanvas.height=Math.round(480*h/w);bgCtx.drawImage(source,0,0,480,bgCanvas.height);bgTexture.needsUpdate=true;
      const planeWidth=16*Math.tan(cfg.fov*Math.PI/360);
      bgMesh.scale.set(planeWidth,planeWidth*h/w,1);
      bgMesh.position.y=cfg.cameraHeight-(cfg.groundOffset||0);
      bgMesh.visible=!!settings.background&&!(depthScene&&settings.depthMode!=='off');
    }catch{}
  }

  function clearDepthObjects(){
    for(const obj of [depthPoints,depthMesh,occludedMeshObj,roomShellMesh,roomShellEdges]){
      if(obj){scene.remove(obj);obj.geometry.dispose();if(obj.material!==mats.roomEdge)obj.material.dispose();}
    }
    if(roomTexture){roomTexture.dispose();roomTexture=null;}
    hdMapActive=false;
    depthPoints=depthMesh=occludedMeshObj=roomShellMesh=roomShellEdges=null;
  }

  function setDepthScene(cloud,texSource=null){
    clearDepthObjects();
    depthScene=cloud;cropKey='';
    if(cloud){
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
      }
    }
    applyDepth();
  }

  function applyDepth(){
    if(!depthScene)return;
    const mode=settings.depthMode||'surface';
    const showPred=settings.predicted!==false&&!settings.isolate&&mode==='surface';
    // Never overlay floating dots on top of surface mode!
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
    if(roomShellMesh)roomShellMesh.visible=showPred&&settings.roomShell!==false;
    if(roomShellEdges)roomShellEdges.visible=showPred&&settings.roomShell!==false&&mode!=='off';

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
    controls.update();
    renderer.render(scene,camera);
    settings.onDrawn?.();
    frames++;
    if(t-fpsStart>1000){onStats(Math.round(frames*1000/(t-fpsStart)),'WebGL');frames=0;fpsStart=t;}
  }
  requestAnimationFrame(render);

  function cameraAligned(){
    const cfg=settings.config;if(!cfg)return;
    const cy=cfg.cameraHeight-(cfg.groundOffset||0);
    const pitch=depthScene?.camPitch||0;
    camera.fov=2*Math.atan(Math.tan(cfg.fov*Math.PI/360)/Math.min(camera.aspect,cfg.width/cfg.height))*180/Math.PI;
    camera.updateProjectionMatrix();
    camera.position.set(0,cy,0);
    controls.target.set(0,cy-3.2*Math.sin(pitch),-3.2*Math.cos(pitch));
    controls.update();
  }
  controls.addEventListener('start',()=>{viewMode='orbit';controls.autoRotate=false;renderer.clippingPlanes=[];});
  function roomCenter(){
    const b=depthScene?.roomShell?.bounds;
    return b?[(b.leftX+b.rightX)/2,(b.floorY+b.ceilY)*.38,(b.frontZ+b.backZ)/2]:[0,1.0,-2.8];
  }
  function view(kind){
    viewMode=kind;
    if(kind!=='auto')controls.autoRotate=false;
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
    else{camera.position.set(cx+span*1.08,cy+2.3,cz+span*1.08);controls.target.set(cx,cy,cz);}
    controls.update();
  }
  function focusOn(o){
    if(!o)return;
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
  }).observe(vp);

  let start;
  renderer.domElement.onpointerdown=e=>start=[e.clientX,e.clientY];
  renderer.domElement.addEventListener('pointerup',e=>{
    if(!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
    const rect=renderer.domElement.getBoundingClientRect(),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
    for(const h of ray.intersectObjects([...records.values()].map(r=>r.group),true)){
      let n=h.object;while(n.parent&&!n.userData.id)n=n.parent;
      if(n.userData.id){onSelect(n.userData.id);break;}
    }
  });
  view('camera');
  return {update,setBackground,setDepthScene,view,focusOn,screenshot,setActive:v=>active=v,type:'WebGL'};
}

function canvasRenderer(vp,onSelect,onStats){
  const c=document.createElement('canvas');c.style.touchAction='none';c.setAttribute('aria-label','Cảnh 3D tương thích Canvas');vp.append(c);
  const ctx=c.getContext('2d');
  let items=[],opts={},yaw=.55,pitch=.37,zoom=78,W=1,H=1,dirty=true,active=true,drag=null,bg=null,bgCfg={},last=0,frames=0,fpsStart=performance.now(),viewMode='camera',depthScene=null;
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

  function draw(){
    ctx.clearRect(0,0,W,H);
    ctx.save();
    if(viewMode==='camera'&&opts.config){
      const ar=opts.config.width/opts.config.height,w=Math.min(W,H*ar),h=w/ar;
      ctx.beginPath();ctx.rect((W-w)/2,(H-h)/2,w,h);ctx.clip();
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
      for(const o of items){const p=project([o.x,o.y+o.h/2,o.z]),v=Math.hypot(e.clientX-r.left-p[0],e.clientY-r.top-p[1]);if(v<d){best=o.id;d=v;}}
      if(best)onSelect(best);
    }
    drag=null;
  };
  c.onwheel=e=>{e.preventDefault();zoom=Math.max(22,Math.min(180,zoom-e.deltaY*.08));dirty=true;};
  return{
    type:'Canvas',
    setDepthScene:d=>{depthScene=d;dirty=true;},
    update:(d,s)=>{items=d;opts=s;dirty=true;if(active&&W>1){draw();dirty=false;}},
    setActive:v=>{active=v;dirty=true;},
    view:kind=>{
      viewMode=kind;autoSpin=kind==='auto';
      yaw=kind==='orbit'||kind==='auto'?.55:kind==='left'?-Math.PI/2:kind==='right'?Math.PI/2:kind==='back'?Math.PI:0;
      pitch=kind==='top'?1.48:kind==='camera'?0:(kind==='left'||kind==='right'||kind==='back')?.18:.37;
      zoom=78;dirty=true;
    },
    focusOn:()=>{viewMode='orbit';autoSpin=false;yaw=.45;pitch=.28;zoom=118;dirty=true;},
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
