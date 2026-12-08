const test=require('node:test');
const assert=require('node:assert/strict');

test('each shirt uses only visible fabric of that instance, even behind a monitor or overlapping another person',async()=>{
  const {sampleVolumeShirts}=await import('../dist/volume-appearance.js');
  const width=100,height=60,data=new Uint8ClampedArray(width*height*4);
  const a={bbox:[3,2,48,54],polygon:[[3,2],[51,2],[51,56],[40,56],[40,18],[3,18]]};
  const b={bbox:[46,5,46,52],polygon:[[46,5],[92,5],[92,57],[46,57]]};
  const put=(x,y,rgb)=>data.set([...rgb,255],(y*width+x)*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    if(x>=46&&x<51)put(x,y,[238,30,45]); // Ambiguous overlapping contour
    else if(x>=40&&x<51&&y>18)put(x,y,[168,172,190]);
    else if(x>=51&&x<92)put(x,y,[14,22,30]);
    else put(x,y,[0,0,0]); // Monitor covering much of the first box
  }
  const image={width,height,data},colors=sampleVolumeShirts([a,b],image,width,height);
  assert.equal(colors.get(a.polygon).topHex,'#a8acbe');
  assert.equal(colors.get(b.polygon).topHex,'#0e161e');
  const reversed=sampleVolumeShirts([b,a],image,width,height);
  assert.deepEqual(reversed.get(a.polygon),colors.get(a.polygon));
});

test('no measured color is returned for transparent pixels or a box without an instance outline',async()=>{
  const {sampleVolumeShirts}=await import('../dist/volume-appearance.js');
  const polygon=[[0,0],[40,0],[40,40],[0,40]],bbox=[0,0,40,40];
  const cols=sampleVolumeShirts([{bbox,polygon},{bbox}],{width:40,height:40,data:new Uint8ClampedArray(40*40*4)},40,40);
  assert.equal(cols.size,0);
});
