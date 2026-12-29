// Flat Six Fury: garage repair game that rolls straight into a road-combat racer.
// Everything on the road lives in track space (s = metres along the road, x = metres right of centre).
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const $=i=>document.getElementById(i),{sin,cos,abs,min,max,PI,random:rnd,exp,floor,hypot}=Math;
const clamp=(v,a=0,b=1)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t,damp=(a,b,k,dt)=>lerp(b,a,exp(-k*dt)),smooth=t=>(t=clamp(t),t*t*t*(t*(t*6-15)+10));
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches,touch=matchMedia('(pointer:coarse)').matches;
const seeded=s=>()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};

/* ---------- renderer ---------- */
const R=new T.WebGLRenderer({canvas:$('c'),antialias:true,powerPreference:'high-performance'});
R.toneMapping=T.ACESFilmicToneMapping;R.shadowMap.enabled=true;R.shadowMap.type=T.PCFSoftShadowMap;
let pr=min(devicePixelRatio||1,1.75);
const scene=new T.Scene(),cam=new T.PerspectiveCamera(50,1,.05,1400);
scene.fog=new T.Fog('#ccc',90,520);
scene.environment=new T.PMREMGenerator(R).fromScene(new RoomEnvironment(),.04).texture;
const sun=new T.DirectionalLight('#fff',2),hemi=new T.HemisphereLight('#fff','#555',.6),spot=new T.SpotLight('#ffe9c4',30,60,.6,.6,1.4);
sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-15,right:15,top:15,bottom:-15,near:1,far:70});sun.shadow.bias=-.0006;sun.shadow.normalBias=.03;
scene.add(sun,sun.target,hemi,spot,spot.target);
let W=1,H=1,shift=0;
function size(){W=innerWidth;H=innerHeight;R.setPixelRatio(pr);R.setSize(W,H,false);cam.aspect=W/H}
addEventListener('resize',size);

/* ---------- roads ---------- */
const ROADS=[
 {name:'Stone Wall Road',len:4600,seed:7,sky:['#2f7fbe','#ffdcae'],fog:'#e6cfae',sun:['#ffd9a0',3],hemi:['#bcd6ea','#6b5a34',.9],env:.5,dir:[-24,20,-14],g:['#8a7a3e','#6f6a35','#97803f'],trees:['#c9661f','#d99a2b','#a83c1c','#7c6b2a','#b8551d'],pine:.25,cars:7},
 {name:'Shoreline Run',len:5200,seed:23,sky:['#3b3a78','#ff9a5c'],fog:'#f0a070',sun:['#ff9d5a',3.2],hemi:['#a88bc0','#6a4a3a',.9],env:.45,dir:[26,9,-20],g:['#8f8650','#a8985f','#7a7a48'],trees:['#5d6b32','#7d7a35','#4c5c33'],pine:.6,cars:9,sea:1},
 {name:'Quarry at Midnight',len:5800,seed:51,sky:['#050a1c','#24406a'],fog:'#182c4a',sun:['#9dc0ff',1.1],hemi:['#4a6aa0','#1a2230',.8],env:.22,dir:[18,26,10],g:['#33403c','#3b4648','#2b3836'],trees:['#22362f','#2b4037'],pine:.85,cars:11,night:1}];
const S0=-80,DS=2;let TK,world=null,RD=ROADS[0];
const chunks=[];
function layout(rd){
 const r=seeded(rd.seed),n=(rd.len+700-S0)/DS|0,k={n,x:new Float32Array(n),y:new Float32Array(n),z:new Float32Array(n),h:new Float32Array(n),jumps:[]};
 const p=[r()*6,r()*6,r()*6,r()*6];for(let s=620;s<rd.len-250;s+=430+r()*330)k.jumps.push(s);
 for(let i=0;i<n;i++){const s=S0+i*DS,a=smooth((s-110)/260);
  k.h[i]=a*(.52*(sin(s/112+p[0])-0)+.2*sin(s/43+p[1]));
  let y=a*(7*sin(s/88+p[2])+4*sin(s/41+p[3])+12);for(const j of k.jumps)y+=2.7*exp(-(((s-j)/9)**2)/2);k.y[i]=y}
 const o=(-S0/DS)|0;for(let i=o+1;i<n;i++){const h=(k.h[i]+k.h[i-1])/2;k.x[i]=k.x[i-1]+sin(h)*DS;k.z[i]=k.z[i-1]-cos(h)*DS}
 for(let i=o-1;i>=0;i--)k.z[i]=k.z[i+1]+DS;return k}
function at(s,o={}){const f=clamp((s-S0)/DS,0,TK.n-2.001),i=f|0,t=f-i,k=TK;
 // Catmull-style blend keeps heading and height smooth between samples
 o.x=lerp(k.x[i],k.x[i+1],t);o.y=lerp(k.y[i],k.y[i+1],t);o.z=lerp(k.z[i],k.z[i+1],t);o.h=lerp(k.h[i],k.h[i+1],t);
 const a=max(0,i-1),b=min(k.n-1,i+2);o.m=lerp(k.y[i+1]-k.y[a],k.y[b]-k.y[i],t)/(DS*2);if(i===0)o.m=0;o.k=(k.h[b]-k.h[a])/((b-a)*DS);return o}
const _a={};
function place(ob,s,x,up=0){at(s,_a);ob.position.set(_a.x+cos(_a.h)*x,_a.y+up,_a.z+sin(_a.h)*x);return _a}
const HW=6.2;
function tex(w,h,f,rep){const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;if(rep)t.wrapS=t.wrapT=T.RepeatWrapping;return t}
const roadTex=tex(512,512,(g,w,h)=>{g.fillStyle='#45474a';g.fillRect(0,0,w,h);for(let i=0;i<9000;i++){const v=50+rnd()*50|0;g.fillStyle=`rgba(${v},${v},${v+3},.5)`;g.fillRect(rnd()*w,rnd()*h,2,2)}
 g.fillStyle='#2c2d2f55';for(const x of[.13,.2,.37,.44,.56,.63,.8,.87])g.fillRect(x*w-9,0,18,h);
 g.fillStyle='#e8e4d6';g.fillRect(w*.022,0,7,h);g.fillRect(w*.965,0,7,h);g.fillRect(w*.255,0,6,h*.4);g.fillRect(w*.735,0,6,h*.4);g.fillStyle='#e2ab2c';g.fillRect(w*.487,0,6,h);g.fillRect(w*.505,0,6,h)},1);
const roadMat=new T.MeshStandardMaterial({map:roadTex,roughness:.88}),landMat=new T.MeshStandardMaterial({vertexColors:true,roughness:1}),flat=o=>new T.MeshStandardMaterial({roughness:.95,...o});
const crownG=(()=>{const g=mergeGeometries([[0,0,0,1],[.62,-.3,.2,.68],[-.55,-.22,-.3,.72],[.05,-.35,-.6,.6]].map(([x,y,z,r])=>{const q=new T.IcosahedronGeometry(r,1),p=q.attributes.position;for(let i=0;i<p.count;i++){const v=new T.Vector3().fromBufferAttribute(p,i),k=1+.16*sin(v.x*9+v.y*7+x*5)*cos(v.z*8);p.setXYZ(i,v.x*k,v.y*k*.9,v.z*k)}return q.translate(x,y,z)}));g.computeVertexNormals();return g})();
const pineG=mergeGeometries([0,1,2].map(i=>new T.ConeGeometry(1.25-i*.32,1.7,8).translate(0,i*.95,0))),trunkG=new T.CylinderGeometry(.13,.24,1,6).translate(0,.5,0),boxG=new T.BoxGeometry(1,1,1);
const crownM=flat({color:'#fff',flatShading:true}),trunkM=flat({color:'#4a3626'}),stoneM=flat({color:'#fff',flatShading:true}),poleM=flat({color:'#5a4838'}),barnM=flat({color:'#fff'});
const lampM=new T.MeshBasicMaterial({color:'#ffd98a'});
const skyM=new T.ShaderMaterial({side:T.BackSide,depthWrite:false,fog:false,uniforms:{a:{value:new T.Color},b:{value:new T.Color},d:{value:new T.Vector3},c:{value:new T.Color},n:{value:0}},
 vertexShader:'varying vec3 v;void main(){v=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
 fragmentShader:`varying vec3 v;uniform vec3 a,b,c,d;uniform float n;float h(vec3 p){return fract(sin(dot(p,vec3(12.98,78.2,37.7)))*43758.5);}
 void main(){vec3 q=normalize(v);float e=max(q.y,0.);vec3 k=mix(b,a,pow(e,.55));float s=max(dot(q,normalize(d)),0.);k+=c*(pow(s,350.)*2.+pow(s,9.)*.3);
 float w=sin(q.x*7.+q.z*3.)*sin(q.z*11.+q.y*30.)*sin(q.x*3.-q.y*19.);k=mix(k,b*1.15,smoothstep(.25,.8,w)*.35*smoothstep(0.,.15,e)*(1.-n));
 k+=n*step(.9985,h(floor(q*170.)))*smoothstep(.05,.3,e);gl_FragColor=vec4(k,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }`});
const sky=new T.Mesh(new T.SphereGeometry(1100,32,20),skyM);sky.frustumCulled=false;scene.add(sky);
const sea=new T.Mesh(new T.PlaneGeometry(2400,2400).rotateX(-PI/2),new T.MeshStandardMaterial({color:'#2f5a78',roughness:.18,metalness:.5}));sea.position.y=-5;scene.add(sea);
function build(idx){
 RD=ROADS[idx%3];if(world){scene.remove(world);world.traverse(o=>{if(o.geometry&&o.userData.own)o.geometry.dispose();if(o.isInstancedMesh)o.dispose()})}
 TK=layout(RD);world=new T.Group;scene.add(world);chunks.length=0;const r=seeded(RD.seed+99),C=RD.g.map(c=>new T.Color(c)),dirt=new T.Color(RD.night?'#2f3336':'#7d6a48'),tc=RD.trees.map(c=>new T.Color(c));
 sea.visible=!!RD.sea;skyM.uniforms.a.value.set(RD.sky[0]);skyM.uniforms.b.value.set(RD.sky[1]);skyM.uniforms.c.value.set(RD.sun[0]);skyM.uniforms.d.value.set(...RD.dir);skyM.uniforms.n.value=RD.night?1:0;scene.fog.color.set(RD.fog);
 const L=[-95,-55,-30,-17,-10.5,-7.6,-6.1,6.1,7.6,10.5,17,30,55,95],M4=new T.Matrix4,Q=new T.Quaternion,E=new T.Euler,V=new T.Vector3,SC=new T.Vector3,k={};
 const hgt=(s,l,y)=>{const a=abs(l);let q=a<6.2?-.12:a<8?-.02:a<11?.1:(a-11)*.16+sin(s*.021+l*.09)*a*.07+sin(s*.07-l*.05)*a*.02;if(RD.sea&&l>9)q=-(l-9)*.42;if(s<40&&a>7)q=min(q,.02)-.03;if(s<8)q=-.14;return y+q};
 const CH=200;
 for(let c0=S0;c0<RD.len+600;c0+=CH){const G=new T.Group;G.userData.s=c0+CH/2;world.add(G);chunks.push(G);
  const n=CH/4,p=[],col=[],ix=[],rp=[],ru=[],ri=[],w=new T.Color;
  for(let i=0;i<=n;i++){const s=c0+i*4;at(s,k);const cx=cos(k.h),sx=sin(k.h);
   L.forEach((l,j)=>{p.push(k.x+cx*l,hgt(s,l,k.y),k.z+sx*l);w.copy(abs(l)<7?dirt:C[(floor(s*.05+j*1.7)%3+3)%3]).offsetHSL(0,0,(sin(s*1.3+j*9)*.5)*.03);col.push(w.r,w.g,w.b);
    if(i<n&&j<L.length-1){const a=i*L.length+j,b=a+L.length;ix.push(a,a+1,b,a+1,b+1,b)}});
   for(const l of[-HW,HW]){rp.push(k.x+cx*l,k.y+(s<4?-.03:.0),k.z+sx*l);ru.push(l<0?0:1,s/12)}if(i<n){const a=i*2;ri.push(a,a+1,a+2,a+1,a+3,a+2)}}
  const mk=(p,ix,m,f)=>{const g=new T.BufferGeometry;g.setAttribute('position',new T.Float32BufferAttribute(p,3));f(g);g.setIndex(ix);g.computeVertexNormals();const o=new T.Mesh(g,m);o.receiveShadow=true;o.userData.own=1;G.add(o)};
  mk(p,ix,landMat,g=>g.setAttribute('color',new T.Float32BufferAttribute(col,3)));mk(rp,ri,roadMat,g=>g.setAttribute('uv',new T.Float32BufferAttribute(ru,2)));
  const I={crown:[],pine:[],trunk:[],stone:[],pole:[],lamp:[],barn:[]};
  const put=(a,s,x,dy,sx,sy,sz,ry=0,c)=>{at(s,k);V.set(k.x+cos(k.h)*x,hgt(s,x,k.y)+dy,k.z+sin(k.h)*x);a.push([new T.Matrix4().compose(V.clone(),new T.Quaternion().setFromEuler(E.set(0,ry-k.h,0)),SC.set(sx,sy,sz).clone()),c])};
  for(let i=0;i<78;i++){const s=c0+r()*CH,sd=r()<.5?-1:1,x=sd*(11.5+r()**1.7*62);if(s<45&&abs(x)<17||RD.sea&&x>20)continue;const z=.8+r()*.8;
   if(r()<RD.pine){put(I.pine,s,x,1.6*z,1.5*z,2*z,1.5*z,r()*6,w.set(RD.night?'#1f3a30':'#2f4a2c').offsetHSL(r()*.03,0,r()*.06-.02).clone());put(I.trunk,s,x,-.2,1,2*z,1)}
   else{const h=2.6+r()*2.4;put(I.trunk,s,x,-.2,1.2,h*z+.6,1.2);put(I.crown,s,x,h*z+1.1*z,2.1*z,2*z,2.1*z,r()*6,tc[r()*tc.length|0].clone().offsetHSL(0,0,r()*.1-.05))}}
  if(!RD.sea)for(const sd of[-1,1])if(r()<.7)for(let s=c0+10,e=c0+60+r()*130;s<e;s+=1.15)if(s>60)for(let j=0;j<2;j++)put(I.stone,s+j*.5,sd*(9.6+r()*.25),.2+j*.36,.5,.4,1.05,r()*.5,w.set('#8b877c').offsetHSL(0,0,r()*.16-.1).clone());
  else;if(RD.sea)for(let s=c0;s<c0+CH;s+=2.5)if(s>60){put(I.stone,s,8.3,.35,.12,.8,.14,0,w.set('#e8e2d2').clone());put(I.stone,s+1.25,8.25,.62,.06,.26,2.5,0,w.set('#c9ced0').clone())}
  for(let s=c0+20;s<c0+CH;s+=45)if(s>50){put(I.pole,s,-9,0,.16,7.5,.16);put(I.pole,s,-9,6.7,1.9,.12,.12);if(RD.night){put(I.pole,s,-8,7.2,2.2,.09,.09);put(I.lamp,s,-7,7.12,.7,.09,.3)}}
  if(r()<.6&&c0>100){const s=c0+90,x=(RD.sea?-1:r()<.5?-1:1)*(24+r()*10),c=['#9c2f24','#e6e0d0','#6b7c84'][r()*3|0];put(I.barn,s,x,2.6,8,6,12,r()-.5,w.set(c).clone());put(I.barn,s,x,6.2,6.2,1.6,12.6,0,w.set('#3a3533').clone())}
  for(const[key,g,m,sh]of[['crown',crownG,crownM,1],['pine',pineG,crownM,1],['trunk',trunkG,trunkM],['stone',boxG,stoneM],['pole',boxG,poleM],['lamp',boxG,lampM],['barn',boxG,barnM]]){const a=I[key];if(!a.length)continue;const o=new T.InstancedMesh(g,m,a.length);if(key==='pole'){a.forEach(q=>{const e=q[0].elements;const s=hypot(e[4],e[5],e[6]);if(s>3)e[13]+=s/2})}
   a.forEach((q,i)=>{o.setMatrixAt(i,q[0]);if(q[1])o.setColorAt(i,q[1])});o.computeBoundingSphere();o.receiveShadow=!!sh;G.add(o)}}
 // finish arch
 const arch=new T.Group,chk=tex(256,64,(g,w,h)=>{for(let i=0;i<16;i++)for(let j=0;j<4;j++){g.fillStyle=(i+j)%2?'#111':'#f4f1e6';g.fillRect(i*16,j*16,16,16)}});
 const ar=new T.Mesh(new T.BoxGeometry(15,1.5,.3),new T.MeshStandardMaterial({map:chk}));ar.position.y=6.2;arch.add(ar);for(const x of[-7.4,7.4]){const m=new T.Mesh(new T.BoxGeometry(.4,7,.4),flat({color:'#c4121c'}));m.position.set(x,3.4,0);arch.add(m)}
 const q=place(arch,RD.len,0);arch.rotation.y=-q.h;world.add(arch)}

/* ---------- garage (from the photo: pegboard, bench, hoses, shop vac, hoop, steps) ---------- */
const garage=new T.Group;scene.add(garage);const door=[];
{const G=[],col=new T.Color,add=(g,c,x=0,y=0,z=0,rx=0,ry=0,rz=0)=>{g=g.index?g.toNonIndexed():g;g.deleteAttribute('uv');g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)),new T.Vector3(1,1,1)));col.set(c);const n=g.attributes.position.count,a=new Float32Array(n*3);for(let i=0;i<n;i++)a.set([col.r,col.g,col.b],i*3);g.setAttribute('color',new T.BufferAttribute(a,3));G.push(g)},
 bx=(w,h,d,c,x,y,z,rx,ry,rz)=>add(new T.BoxGeometry(w,h,d),c,x,y,z,rx,ry,rz),cy=(r,h,c,x,y,z,rx,ry,rz,r2=r)=>add(new T.CylinderGeometry(r2,r,h,14),c,x,y,z,rx,ry,rz),r=seeded(4),X=4,Z0=-4.4,Z1=4.8,wd='#4a2f20';
 bx(.1,3.2,9.2,'#38241a',-X,1.6,.2);bx(.1,3.2,9.2,'#38241a',X,1.6,.2);bx(8,3.2,.1,'#38241a',0,1.6,Z1);
 for(let z=-4;z<4.8;z+=.8){bx(.09,2.6,.05,wd,-X+.08,1.5,z);bx(.09,2.6,.05,wd,X-.08,1.5,z)}bx(.18,.45,9.2,'#7e8082',X-.05,.2,.2);bx(.18,.45,9.2,'#7e8082',-X+.05,.2,.2);
 bx(8.4,.1,9.6,'#1c1411',0,3.5,.2);for(let z=-4;z<4.8;z+=.75)bx(8,.16,.06,'#5a3a26',0,3.05,z);
 bx(1.35,3.4,.16,'#ded8c8',-3.4,1.7,Z0);bx(1.35,3.4,.16,'#ded8c8',3.4,1.7,Z0);bx(5.5,.9,.16,'#ded8c8',0,3,Z0);
 // bench + shelves
 bx(4.4,.08,.75,'#b98a55',1.6,.95,4.35);for(const x of[-.5,3.7])bx(.09,.95,.6,'#9a7146',x,.47,4.35);bx(4.2,.05,.6,'#8c6540',1.6,.3,4.35);
 for(const[x,z,ry]of[[-3.6,2.2,PI/2],[-1.6,4.45,0]]){for(let i=0;i<4;i++)bx(1.3,.05,.4,'#a8713c',x,.12+i*.42,z,0,ry);for(const q of[-.65,.65])bx(.05,1.5,.4,'#8f5c30',x+(ry?0:q),.75,z+(ry?q:0),0,ry);
  for(let i=0;i<13;i++){const q=r()*1.1-.55;bx(.1+r()*.16,.1+r()*.16,.2,['#c4242a','#1c1f22','#e0c12f','#2e62a8','#d9d4c4','#e07722'][r()*6|0],x+(ry?0:q),.24+(i%4)*.42,z+(ry?q:0))}}
 for(let i=0;i<20;i++)bx(.1+r()*.22,.08+r()*.18,.14+r()*.14,['#202427','#c8d02c','#c4242a','#8a8f92','#2e62a8','#33373a'][r()*6|0],-.4+r()*4,1.07,4.15+r()*.35,0,r());
 bx(.6,.26,.35,'#1d2226',-1.7,1.55,4.45);for(let i=0;i<24;i++)bx(.1,.07,.1,i%2?'#c4242a':'#2350a8',3.86,1.35+(i%4)*.09,1.6+(i/4|0)*.12);
 // shop vac, hoop, hoses, lumber
 cy(.24,.42,'#e0621c',2.5,.32,3.5);cy(.26,.16,'#1b1d1f',2.5,.6,3.5,0,0,0,.2);add(new T.TorusGeometry(.32,.035,8,24,4.5),'#17191b',2.3,.62,3.3,.6,.5);
 cy(.03,1.9,'#1c1f22',.2,.95,3.6);bx(.5,.06,.4,'#15181a',.2,.04,3.6);bx(.62,.42,.03,'#17191b',.2,1.95,3.6);bx(.5,.3,.035,'#d9d02c',.2,1.95,3.595);bx(.44,.24,.04,'#17191b',.2,1.95,3.59);add(new T.TorusGeometry(.13,.01,6,20),'#d9d02c',.2,1.76,3.44,PI/2);add(new T.SphereGeometry(.11,14,10),'#e6dc2e',.9,.11,3.3);
 for(let i=0;i<9;i++)add(new T.TorusGeometry(.26+r()*.08,.012,6,26),i%2?'#e07a1e':'#e8c81e',3.8,1.75-r()*.25,-.2+r()*.5,0,PI/2+r()*.2-.1,0);
 bx(.04,1.4,2.2,'#a9814e',3.88,1.15,-2.3);bx(.06,1.7,.3,'#c08a50',3.72,.85,-1.1,0,0,.12);for(let i=0;i<4;i++)bx(.05,1.2+r()*.6,.18,'#b98d5a',3.65,.65,2.4+i*.2,0,0,.18);cy(.17,.3,'#8d9194',3.4,.15,.5,0,0,0,.2);
 bx(1.1,.65,.06,'#0d0f10',3.2,2.45,4.2,-.15,-.5);
 for(const[x,c]of[[-3.7,'#d9b978'],[-3.72,'#23262a']])cy(.26,.02,c,x,x>-3.71?2:2.3,3.5+(x>-3.71?0:.5),0,0,PI/2);
 // steps, rail, cans
 for(let i=0;i<4;i++)bx(1.3,.18,.32,'#9b6536',3.2,.09+i*.19,-1.6-i*.3);bx(.08,.08,1.6,'#8a5529',2.5,1.35,-2.1,-.55);for(const z of[-1.5,-2.7])bx(.08,1.1,.08,'#8a5529',2.5,.6+(z<-2?.3:0),z);
 bx(.62,.5,.5,'#4c1518',2.1,.25,-2.9);for(let i=0;i<12;i++)cy(.034,.12,i>9?'#1b1b1b':'#a3182a',1.88+(i%4)*.09,.56,-3.02+(i/4|0)*.1);
 bx(.9,.015,1.5,'#22272d',-2.1,.012,-.8);bx(1.6,.012,2.2,'#6b6960',-2.6,.008,1.6);
 for(let i=0;i<5;i++)bx(.11,.1,.28,['#8a5a34','#d8d2c4','#2b2b2e'][i%3],-3.4+(i%2)*.2,.06,.2+i*.22,0,1.2);
 const m=new T.Mesh(mergeGeometries(G),new T.MeshStandardMaterial({vertexColors:true,roughness:.78}));m.receiveShadow=true;garage.add(m);
 const conc=tex(1024,1024,(g,w,h)=>{g.fillStyle='#8f897b';g.fillRect(0,0,w,h);for(let i=0;i<260;i++){const x=rnd()*w,y=rnd()*h,q=20+rnd()*130,a=g.createRadialGradient(x,y,0,x,y,q);a.addColorStop(0,['#b5ab9422','#5e523c2a','#a08c6424','#77736a30'][rnd()*4|0]);a.addColorStop(1,'#0000');g.fillStyle=a;g.fillRect(0,0,w,h)}for(let i=0;i<26;i++){g.fillStyle='#4a392299';g.beginPath();g.ellipse(rnd()*w,rnd()*h,4+rnd()*26,3+rnd()*10,rnd()*3,0,7);g.fill()}g.strokeStyle='#4d483e';g.lineWidth=1.5;g.beginPath();g.moveTo(300,0);for(let i=1;i<20;i++)g.lineTo(300+i*18+rnd()*20,i*54);g.stroke()});
 const f=new T.Mesh(new T.PlaneGeometry(8,9.4).rotateX(-PI/2),new T.MeshStandardMaterial({map:conc,roughness:.7}));f.position.set(0,.002,.2);f.receiveShadow=true;garage.add(f);
 const dr=new T.Mesh(new T.CylinderGeometry(.16,.16,.01,20),new T.MeshStandardMaterial({color:'#3b372f',metalness:.6,roughness:.5}));dr.position.set(1.3,.01,.6);garage.add(dr);
 const peg=tex(1024,360,(g,w,h)=>{g.fillStyle='#e9e8e2';g.fillRect(0,0,w,h);g.fillStyle='#b4b2aa';for(let x=8;x<w;x+=14)for(let y=8;y<h;y+=14)g.fillRect(x,y,3,3);const c=['#c4242a','#2a2e31','#e8b51e','#3a6ea8','#878c90','#d8d32a','#e0621c'];
  for(let i=0;i<64;i++){const x=20+i*15.6+rnd()*8,y=30+rnd()*190;if(x>330&&x<480||x>730&&x<860)continue;const l=40+rnd()*80;g.save();g.translate(x,y);g.rotate(rnd()*.2-.1);g.fillStyle='#0003';g.fillRect(3,3,8,l);g.fillStyle=c[rnd()*7|0];g.fillRect(0,l*.45,9,l*.55);g.fillStyle='#7d8488';g.fillRect(2,0,5,l*.5);if(i%3==0){g.beginPath();g.arc(4,0,10,0,7);g.lineWidth=5;g.strokeStyle='#70777b';g.stroke()}g.restore()}});
 const pg=new T.Mesh(new T.PlaneGeometry(6,2.1),new T.MeshStandardMaterial({map:peg,roughness:.8}));pg.rotation.y=PI;pg.position.set(.9,2.02,4.74);garage.add(pg);
 const wn=tex(128,160,(g,w,h)=>{const q=g.createLinearGradient(0,0,0,h);q.addColorStop(0,'#dfe9f2');q.addColorStop(.7,'#b9bfc0');q.addColorStop(.75,'#9aa06a');g.fillStyle=q;g.fillRect(0,0,w,h);g.strokeStyle='#7a6f6a';for(let i=0;i<26;i++){g.beginPath();g.moveTo(rnd()*w,h*.75);g.lineTo(rnd()*w,rnd()*60);g.stroke()}g.fillStyle='#5a3a26';g.fillRect(0,h/2-3,w,6);g.lineWidth=12;g.strokeStyle='#5a3a26';g.strokeRect(0,0,w,h)});
 for(const x of[1.0,-1.25]){const q=new T.Mesh(new T.PlaneGeometry(.82,1.05),new T.MeshBasicMaterial({map:wn}));q.rotation.y=PI;q.position.set(x,2.05,4.72);garage.add(q)}
 for(let i=0;i<5;i++){const d=new T.Mesh(new T.BoxGeometry(5.4,.5,.05),flat({color:'#d9d3c3',roughness:.6}));for(let j=0;j<4;j++){const e=new T.Mesh(new T.BoxGeometry(1.15,.32,.07),flat({color:'#c9c2b0'}));e.position.x=-1.95+j*1.3;d.add(e)}garage.add(d);door.push(d)}}
let doorT=0;function setDoor(t){doorT=t;door.forEach((d,i)=>{const h=.27+i*.51+t*2.55,q=2.62,e=smooth((h-q+.25)/.5);d.position.set(0,min(h,q),-4.4+max(0,h-q));d.rotation.x=e*PI/2})}setDoor(0);

/* ---------- audio ---------- */
const A={on:true,c:null};
function audio(){if(A.c){A.c.resume();return}try{const c=A.c=new(window.AudioContext||webkitAudioContext)();A.m=c.createGain();A.m.gain.value=A.on?.7:0;const lim=c.createDynamicsCompressor();A.m.connect(lim).connect(c.destination);
 const nb=c.createBuffer(1,c.sampleRate,c.sampleRate),d=nb.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=rnd()*2-1;A.nb=nb;
 A.eg=c.createGain();A.eg.gain.value=0;A.lp=c.createBiquadFilter();A.lp.frequency.value=400;A.lp.connect(A.eg).connect(A.m);A.os=[[1,'sawtooth',.5],[.5,'square',.4],[1.505,'triangle',.4]].map(([k,t,g])=>{const o=c.createOscillator(),q=c.createGain();o.type=t;q.gain.value=g;o.connect(q).connect(A.lp);o.start();return[o,k]});
 A.w=c.createBufferSource();A.w.buffer=nb;A.w.loop=true;A.wf=c.createBiquadFilter();A.wf.type='bandpass';A.wf.frequency.value=700;A.wg=c.createGain();A.wg.gain.value=0;A.w.connect(A.wf).connect(A.wg).connect(A.m);A.w.start();A.mg=c.createGain();A.mg.gain.value=0;A.mg.connect(A.m);A.nx=0;A.st=0}catch(e){A.c=null}}
function tone(f,d=.12,ty='square',v=.15,f2=f,out,t0){if(!A.c)return;const c=A.c,t=t0||c.currentTime,o=c.createOscillator(),g=c.createGain();o.type=ty;o.frequency.setValueAtTime(f,t);o.frequency.exponentialRampToValueAtTime(max(20,f2),t+d);g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.001,t+d);o.connect(g).connect(out||A.m);o.start(t);o.stop(t+d)}
function noise(d=.15,f=900,v=.3,out,t0,ty='lowpass'){if(!A.c)return;const c=A.c,t=t0||c.currentTime,s=c.createBufferSource(),q=c.createBiquadFilter(),g=c.createGain();s.buffer=A.nb;q.type=ty;q.frequency.value=f;g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.001,t+d);s.connect(q).connect(g).connect(out||A.m);s.start(t,rnd()*.5);s.stop(t+d)}
const BASS=[0,0,7,0,3,3,10,5,0,0,12,7,-2,-2,5,3],LEAD=[12,0,0,15,0,17,0,0,19,0,17,15,0,10,0,0];
function music(){if(!A.c||!A.on)return;const c=A.c,b=60/138/4;if(A.nx<c.currentTime)A.nx=c.currentTime+.05;while(A.nx<c.currentTime+.25){const i=A.st++%16,bar=(A.st>>4)%8,t=A.nx,n=q=>55*2**(q/12);if(i%4===0)tone(130,.13,'sine',.5,45,A.mg,t);if(i%8===4)noise(.14,2200,.28,A.mg,t);noise(.03,7000,i%2?.05:.1,A.mg,t,'highpass');if(i%2===0||bar>3)tone(n(BASS[i]+(bar%4===3?-2:0)),b*1.7,'sawtooth',.13,n(BASS[i]),A.mg,t);if(bar>3&&LEAD[i])tone(n(LEAD[i]+24),b*2.4,'square',.05,n(LEAD[i]+24),A.mg,t);A.nx+=b}}
function engine(v,load,dt){if(!A.c)return;const t=A.c.currentTime,gears=[0,13,23,34,46,99];let g=1;while(v>gears[g]&&g<5)g++;const lo=gears[g-1]*.55,rp=v<1?.17+load*.5:lerp(.32,1,clamp((v-lo)/(min(gears[g],66)-lo)));A.rp=lerp(A.rp||.2,rp,.15);const f=38+A.rp*125;for(const[o,k]of A.os)o.frequency.setTargetAtTime(f*k,t,.03);A.lp.frequency.setTargetAtTime(220+A.rp*900+load*300,t,.05);A.eg.gain.setTargetAtTime(run.engine?.16+load*.06:0,t,.06);A.wg.gain.setTargetAtTime(clamp(v/65)**2*.16,t,.1)}

/* ---------- state ---------- */
const stats={plugs:.45,belts:.45,carbs:.45,oil:.45,wash:.45},ups={speed:0,armor:0,field:0};
const run={mode:'load',engine:false,race:0,cash:0,t:0};
const FOES=[['Gasket Gwen','#c4242a','#26262b'],['Moth','#d8d3c0','#4b4f58'],['Lefty Lugnut','#e07a1e','#5a3a26'],['Deb Diesel','#2f5fae','#c9c4b4'],['Sister Static','#7a2f8f','#e3c53a'],['Biscuit','#e3c53a','#8a5a34'],['Number 15','#5ad63c','#17191b']];
let wing,wp={},rider,catO,steerO,ghost,paint,foes=[],cars=[],parts=new Set;
const bike=new T.Group,lean=new T.Group;bike.add(lean);scene.add(bike);
const P={s:0,x:0,v:0,lv:0,y:0,vy:0,hp:100,f:0,ft:0,crash:0,atk:0,side:1,cd:0,inv:0,air:0,ko:0,near:0};
const inp={steer:0,brake:0,l:0,r:0};

/* ---------- particles + field ---------- */
const PN=160,pp=new Float32Array(PN*3),pc=new Float32Array(PN*3),pv=Array.from({length:PN},()=>({l:0,v:new T.Vector3,g:0}));let pi=0;
const pg=new T.BufferGeometry;pg.setAttribute('position',new T.BufferAttribute(pp,3));pg.setAttribute('color',new T.BufferAttribute(pc,3));
const pts=new T.Points(pg,new T.PointsMaterial({size:.22,vertexColors:true,transparent:true,opacity:.9,depthWrite:false,map:tex(32,32,g=>{const q=g.createRadialGradient(16,16,0,16,16,16);q.addColorStop(0,'#fff');q.addColorStop(1,'#fff0');g.fillStyle=q;g.fillRect(0,0,32,32)})}));pts.frustumCulled=false;scene.add(pts);
const _c=new T.Color,_v=new T.Vector3,_w=new T.Vector3;
function burst(p,n,c,sp=4,g=9){_c.set(c);for(let i=0;i<n;i++){const q=pv[pi];q.l=.4+rnd()*.5;q.g=g;q.v.set(rnd()-.5,rnd()*.8,rnd()-.5).multiplyScalar(sp);pp.set([p.x,p.y,p.z],pi*3);pc.set([_c.r,_c.g,_c.b],pi*3);pi=(pi+1)%PN}}
function dust(dt){for(let i=0;i<PN;i++){const q=pv[i];if(q.l>0){q.l-=dt;q.v.y-=q.g*dt;pp[i*3]+=q.v.x*dt;pp[i*3+1]+=q.v.y*dt;pp[i*3+2]+=q.v.z*dt;if(q.l<=0)pp[i*3+1]=-999}}pg.attributes.position.needsUpdate=pg.attributes.color.needsUpdate=true}
for(let i=0;i<PN;i++)pp[i*3+1]=-999;
const FR=36,FC=22,fg=new T.PlaneGeometry(1,1,FC,FR),fieldM=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide,uniforms:{t:{value:0},a:{value:0}},
 vertexShader:'varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
 fragmentShader:`varying vec2 u;uniform float t,a;void main(){vec2 p=(u-vec2(.5,.3))*vec2(24.,70.);float r=length(p);vec2 g=abs(fract(p*.7)-.5);float l=smoothstep(.44,.5,max(g.x,g.y));float w=.5+.5*sin(r*1.1-t*9.);vec3 c=mix(vec3(.2,.75,1.),vec3(1.,.72,.3),w*w);gl_FragColor=vec4(c*(l*1.1+w*.16),a*smoothstep(1.,.35,r/(24.))*(l+.2));}`}),field=new T.Mesh(fg,fieldM);field.frustumCulled=false;field.visible=false;scene.add(field);
function drawField(t){field.visible=P.ft>0||fieldM.uniforms.a.value>.01;if(!field.visible)return;fieldM.uniforms.t.value=t;const p=fg.attributes.position,k={};for(let j=0;j<=FR;j++){const ds=(j/FR-.3)*70;at(P.s+ds,k);for(let i=0;i<=FC;i++){const l=P.x+(i/FC-.5)*24,r=hypot(l-P.x,ds);p.setXYZ((FR-j)*(FC+1)+i,k.x+cos(k.h)*l,k.y+.12+1.5*exp(-((r-7)**2)/9)+sin(r*1.1-t*9)*.08,k.z+sin(k.h)*l)}}p.needsUpdate=true}
/* pickups */
const nodes=[],nodeG=new T.TorusGeometry(.62,.09,10,30),nodeM=new T.MeshBasicMaterial({color:'#8fefff'}),boxM=new T.MeshStandardMaterial({color:'#d8232a',roughness:.35,emissive:'#5a0508'});
for(let i=0;i<8;i++){const g=new T.Group,a=new T.Mesh(nodeG,nodeM),b=new T.Mesh(nodeG,nodeM);b.rotation.y=PI/2;b.scale.setScalar(.7);const k=new T.Group;k.add(a,b);const q=new T.Group,h=new T.Mesh(new T.BoxGeometry(.8,.45,.42),boxM),u=new T.Mesh(new T.TorusGeometry(.16,.035,6,14,PI),new T.MeshStandardMaterial({color:'#ddd',metalness:1,roughness:.2}));u.position.y=.22;q.add(h,u);g.add(k,q);g.userData={k,q};scene.add(g);nodes.push(g);g.visible=false}

/* ---------- models ---------- */
new GLTFLoader().parse(Uint8Array.from(atob(window.MODELS),c=>c.charCodeAt(0)).buffer,'',g=>{
 const f=n=>g.scene.getObjectByName(n);window.MODELS=null;
 g.scene.traverse(o=>{if(o.isMesh){o.castShadow=o.material.name!=='glass';if(o.material.name==='glass'){o.material.depthWrite=false;o.renderOrder=3}}});
 wing=f('wing');catO=f('cat');for(const n of['shell','seat','windshield','frame','engine','belts','pulleyL','pulleyR','carbs','steer','wheelF','wheelR','r_wrench','r_armL','r_armR','r_legL','r_legR','r_torso',...[0,1,2,3,4,5].map(i=>'plug'+i)])wp[n]=f(n);steerO=wp.steer;
 lean.add(wing);rider=new T.Group;wing.add(rider);for(const n in wp)if(n.startsWith('r_'))rider.add(wp[n]);wp.r_armR.attach(wp.r_wrench);
 wing.traverse(o=>{if(o.isMesh){o.userData.m=o.material;parts.add(o);if(o.material.name==='paint')paint=o.material}});
 ghost=new T.MeshStandardMaterial({color:'#7fb8b0',transparent:true,opacity:.055,depthWrite:false,roughness:.4});
 const rv=f('rival');FOES.forEach(([n,c1,c2],i)=>{const o=rv.clone(true),mm={};o.traverse(q=>{if(q.isMesh&&(q.material.name==='paint'||q.material.name==='body')){const k=q.material.name;q.material=mm[k]||(mm[k]=q.material.clone(),mm[k].color.set(k==='paint'?c1:c2),mm[k])}});
  const grp=new T.Group,l=new T.Group,rd=new T.Group;for(const k of['torso','armL','armR','legL','legR'])rd.add(o.getObjectByName('v_'+k));o.add(rd);l.add(o);grp.add(l);grp.visible=false;scene.add(grp);if(i===6)o.scale.setScalar(.62);
  foes.push({n,g:grp,l,o,rd,aL:rd.children[1],aR:rd.children[2],lL:rd.children[3],lR:rd.children[4],wf:o.getObjectByName('v_wheelF'),wr:o.getObjectByName('v_wheelR')})});
 const mini=rv.clone(true);mini.scale.setScalar(.55);mini.traverse(q=>{if(q.isMesh&&q.material.name==='paint'){q.material=q.material.clone();q.material.color.set('#5ad63c')}});for(const k of['torso','armL','armR','legL','legR'])mini.getObjectByName('v_'+k).visible=false;mini.position.set(1.55,0,.9);mini.rotation.set(0,.5,-.12);garage.add(mini);
 const cc=['#8c1f24','#d9d6cc','#29456b','#3b4a3a','#7d8488','#c98a2b'];for(let i=0;i<11;i++){const ty=i%5===4?'truck':i%3===1?'pickup':'sedan',o=f(ty).clone(true);let m;o.traverse(q=>{if(q.isMesh&&q.material.name==='body')q.material=m||(m=q.material.clone(),m.color.set(cc[i%6]),m)});o.visible=false;scene.add(o);cars.push({o,ty,L:ty==='truck'?3.5:ty==='pickup'?2.7:2.3,T:ty==='truck'?3.2:1.5,s:0,x:0,v:0,fly:0})}
 scene.add(catO);build(run.race);home();size();setDoor(0);R.compile(scene,cam);
 $('ld').textContent=touch?'Six jobs on the lift, then the road.':'Six jobs on the lift, then the road. Arrows steer, Space hits, Shift fires the field.';$('tb').hidden=false;run.mode='title';$('fade').style.opacity=0;requestAnimationFrame(loop)},e=>{$('ld').textContent='The bike model did not load. Reload the page to try again.';console.error(e)});

/* ---------- garage ---------- */
let dirtAmt=1;const pose={p:new T.Vector3(-2.7,1.55,-2.7),l:new T.Vector3(0,.75,.5),f:46},cur={p:new T.Vector3(-3,1.8,-3.2),l:new T.Vector3(0,.7,.5),f:46};
const setPose=(p,l,f=46)=>{pose.p.set(...p);pose.l.set(...l);pose.f=f};
function focus(names){const s=new Set;if(names)for(const n of names)wp[n].traverse(o=>s.add(o));for(const m of parts){const on=!names||s.has(m);m.material=on?m.userData.m:ghost;m.castShadow=on&&m.userData.m.name!=='glass';m.renderOrder=on?0:4}}
function home(){run.engine=false;P.s=P.x=P.v=P.lv=P.y=P.vy=0;P.crash=P.ft=0;bike.position.set(0,0,0);bike.rotation.set(0,0,0);lean.rotation.set(0,0,0);lean.position.set(0,0,0);rider.visible=false;rider.position.set(0,0,0);rider.rotation.set(0,0,0);steerO.rotation.y=.25;foes.forEach(f=>f.g.visible=false);cars.forEach(c=>c.o.visible=false);nodes.forEach(n=>n.visible=false);field.visible=false;garage.visible=true;setDoor(0);scene.add(catO);catO.position.set(-2.1,.02,-.8);catO.rotation.set(0,-2.2,0);focus(null);setPose([-2.7,1.55,-2.7],[0,.75,.5]);cur.p.set(-3.1,1.9,-3.4);cur.l.copy(pose.l)}
function dirt(){const c=paint.userData.c||(paint.userData.c=paint.color.clone());paint.color.copy(c).lerp(_c.set('#6d6652'),dirtAmt*.38);paint.roughness=.2+dirtAmt*.5}
const bottle=new T.Group;{const m=new T.MeshStandardMaterial({color:'#c4242a',roughness:.4});const a=new T.Mesh(new T.CylinderGeometry(.06,.06,.2,18),m),b=new T.Mesh(new T.CylinderGeometry(.016,.045,.08,14),m);b.position.y=.14;bottle.add(a,b);const o=new T.Mesh(new T.CylinderGeometry(.006,.005,.14,8).translate(0,-.07,0),new T.MeshStandardMaterial({color:'#c98a1c',roughness:.1,emissive:'#4a2c00'}));bottle.userData.st=o;garage.add(o);garage.add(bottle)}bottle.visible=bottle.userData.st.visible=false;
const gc=$('gauge').getContext('2d');let gw=0,gh=0;
const ptr={d:false,x:0,y:0,dx:0,tap:false,mv:0},key={};
let job=null,queue=[],qn=0;
const say=(t,p)=>{if(t)$('jt').textContent=t;$('jp').textContent=p};
function stamp(t,c='#f3f1e8'){const e=$('stamp');e.textContent=t;e.style.color=c;e.classList.remove('s');void e.offsetWidth;e.classList.add('s')}
const grade=q=>q>.9?['Showroom','#e2b866']:q>.7?['Dialed in','#f3f1e8']:q>.45?['Good enough','#f3f1e8']:['It’ll hold. Probably','#ff8a7a'];
function bar(x,y,w,h,v,a,b,c){gc.fillStyle='#0008';gc.fillRect(x,y,w,h);gc.fillStyle='#4fbf7a';gc.fillRect(x+w*a,y,w*(b-a),h);gc.fillStyle=c||'#f3f1e8';gc.fillRect(x+w*clamp(v)-3,y-7,6,h+14)}
function txt(t,x,y,s=16,c='#f3f1e8',al='center'){gc.fillStyle=c;gc.textAlign=al;gc.font=`700 ${s}px "Saira Semi Condensed",sans-serif`;gc.fillText(t,x,y)}
const scr=v=>{_v.copy(v).project(cam);return[(_v.x+1)*W/2,(1-_v.y)*H/2]};
const JOBS={
cat:{t:'Find the 10 mm socket',p:'The cat has it. Of course the cat has it. Tap the cat.',btn:'Here, kitty',
 start(){this.i=0;this.go()},go(){const q=[[[-2.1,.02,-.8],-2.4,[-2.9,.9,-2.6],[-2,.2,-.6]],[[1.0,1.0,4.05],PI,[.9,1.7,1.9],[1,1.1,4.1]],[[0,1.18,.98],PI-.5,[-1.5,1.75,2.7],[0,1.15,.8]]][this.i];this.fr=catO.position.clone();this.to=new T.Vector3(...q[0]);this.ry=q[1];this.h=this.i?0:1;setPose(q[2],q[3],44)},
 up(dt){if(this.h<1){this.h=min(1,this.h+dt*1.7);const t=smooth(this.h);catO.position.lerpVectors(this.fr,this.to,t);catO.position.y+=sin(PI*t)*.7;catO.rotation.y=lerp(catO.rotation.y,this.ry,t)}
  else{catO.rotation.y=this.ry;if(ptr.tap){const[x,y]=scr(_w.copy(catO.position).setY(catO.position.y+.2)),b=ptr.btn;if(b||hypot(ptr.x-x,ptr.y-y)<max(70,W*.13)){tone(700,.22,'triangle',.25,1100);this.i++;if(this.i>2){finish(1,null,'Got the 10 mm')}else{say('','She moved. Tap her again.');this.go()}}}}},
 draw(){for(let i=0;i<3;i++){gc.beginPath();gc.arc(gw/2-50+i*50,gh/2,15,0,7);gc.fillStyle=i<this.i?'#e2b866':'#0008';gc.fill()}txt('Tag her three times',gw/2,gh-8,15)}},
plugs:{t:'Seat six spark plugs',p:'Six fresh DPR7EA-9s. Hold to turn the ratchet. Let go in the green, before it strips.',btn:'Hold to tighten',f:['engine','carbs','plug0','plug1','plug2','plug3','plug4','plug5'],
 start(){this.i=0;this.q=0;this.n=0;this.w=0;this.set();for(let i=0;i<6;i++)wp['plug'+i].position.y=wp['plug'+i].userData.y??=wp['plug'+i].position.y;for(let i=0;i<6;i++)wp['plug'+i].position.y+=.16},
 set(){this.n=0;this.g=.6+rnd()*.24;this.z=max(.05,.075-run.race*.008);const s=this.i<3?-1:1;setPose([s*1.25,1.15,-.55],[s*.28,.5,-.1],40)},
 up(dt){const p=wp['plug'+this.i];if(this.w>0){this.w-=dt;if(this.w<=0){this.i++;if(this.i>5)finish(this.q/6,'plugs');else this.set()}return}
  if(ptr.d){this.n+=dt*(.42+this.n*.75);if((this.k=(this.k||0)+dt)>.07){this.k=0;tone(1500+this.n*700,.02,'square',.06)}if(this.n>=1){this.n=1;this.end(0,'Stripped!')}}
  else if(this.n>.12){const d=abs(this.n-this.g),q=d<this.z?1-d/this.z*.12:clamp(.75-(d-this.z)*3);this.end(q,d<this.z?'Torqued':this.n<this.g?'A little loose':'A little tight')}
  p.position.y=p.userData.y+.16*(1-clamp(this.n/.75));p.rotation.y=-this.n*16},
 end(q,m){this.q+=q;this.w=.42;say('',m+'. '+(5-this.i)+' to go.');q>.8?tone(880,.12,'triangle',.25,1320):noise(.12,1500,.2);if(q>.8)burst(wp['plug'+this.i].getWorldPosition(_w),10,'#ffd98a',1.4)},
 draw(){bar(16,gh*.42,gw-32,26,this.n,this.g-this.z,this.g+this.z);txt('Loose',16,gh*.42-12,14,'#f3f1e8','left');txt('Stripped',gw-16,gh*.42-12,14,'#ff8a7a','right');for(let i=0;i<6;i++){gc.fillStyle=i<this.i?'#e2b866':i===this.i?'#f3f1e8':'#fff3';gc.fillRect(gw/2-75+i*26,gh-20,18,10)}}},
belts:{t:'Line up the timing belts',p:'Drag left or right to turn the cam pulley until its yellow mark points straight up. Let go to lock it.',btn:'',f:['belts','pulleyL','pulleyR','engine'],
 start(){this.i=0;this.q=0;this.set();setPose([.0,.75,-2.1],[0,.44,-.4],34)},set(){this.a=(rnd()<.5?-1:1)*(1.5+rnd()*1.3);this.mv=0;this.w=0;wp.pulleyR.rotation.z=this.i?this.a:1.9;if(!this.i)wp.pulleyL.rotation.z=this.a},
 up(dt){const p=wp[this.i?'pulleyR':'pulleyL'];if(this.w>0){this.w-=dt;this.a=damp(this.a,0,this.ok?9:0,dt);p.rotation.z=this.a;if(this.w<=0){this.i++;if(this.i>1)finish(this.q/2,'belts');else{this.set();say('','That one is timed. Now the other side.')}}return}
  const kd=((key.ArrowRight?1:0)-(key.ArrowLeft?1:0))*dt*1.1,d=(ptr.d?ptr.dx*.0085:0)+kd;if(d){this.a+=d;this.mv+=abs(d);if((this.k=(this.k||0)+abs(d))>.13){this.k=0;tone(420,.02,'square',.07)}}
  this.a=((this.a+PI)%(2*PI)+2*PI)%(2*PI)-PI;p.rotation.z=this.a;if(!ptr.d&&!kd&&this.mv>.12){const e=abs(this.a);if(e<.5){const q=clamp(1.08-e*1.8);this.ok=1;this.q+=q;this.w=.7;tone(q>.9?1200:600,.15,'triangle',.25)}this.mv=0}},
 draw(){const x=gw/2,y=gh/2+4,r=gh*.4;gc.lineWidth=5;gc.strokeStyle='#fff4';gc.beginPath();gc.arc(x,y,r,0,7);gc.stroke();gc.strokeStyle='#4fbf7a';gc.lineWidth=9;gc.beginPath();gc.arc(x,y,r,-PI/2-.13,-PI/2+.13);gc.stroke();gc.strokeStyle='#ffd23f';gc.lineWidth=6;gc.beginPath();gc.moveTo(x,y);gc.lineTo(x+sin(this.a)*r*.9,y-cos(this.a)*r*.9);gc.stroke();txt('◀ drag',x-r-50,y+5,16);txt('drag ▶',x+r+50,y+5,16)}},
carbs:{t:'Sync the twin 36 mm carbs',p:'Drag left or right so both vacuum needles sit level. Keep them there until the idle smooths out.',btn:'',f:['carbs','engine'],
 start(){this.b=.5+(rnd()<.5?-.4:.4);this.t=0;this.pr=0;this.el=0;run.engine=true;setPose([-.75,1.35,-1.15],[0,.62,-.1],38)},
 up(dt){this.t+=dt;this.el+=dt;this.b=clamp(this.b+(ptr.d?ptr.dx*.0024:0)+((key.ArrowRight?1:0)-(key.ArrowLeft?1:0))*dt*.35);this.c=.5+.2*sin(this.t*.9)+.07*sin(this.t*2.3);const e=this.e=this.b-this.c,ok=abs(e)<.075;this.pr=clamp(this.pr+dt*(ok?.42:-.12));
  const j=abs(e)*.05;wp.carbs.position.y=(wp.carbs.userData.y??=wp.carbs.position.y)+sin(this.t*70)*j*.3;engine(0,.3+abs(sin(this.t*9)*e)*1.2,dt);if(this.pr>=1){run.engine=false;engine(0,0,dt);finish(clamp(1.25-this.el*.055),'carbs')}},
 draw(){const w=min(90,gw*.2);for(const s of[-1,1]){const x=gw/2+s*w*.75-w/2,v=clamp(.5+s*(this.e||0)*1.1);gc.fillStyle='#0008';gc.fillRect(x,4,w,gh-24);gc.fillStyle=abs(this.e)<.075?'#4fbf7a':'#e2b866';const h=(gh-24)*v;gc.fillRect(x,gh-20-h,w,h)}gc.fillStyle='#fff3';gc.fillRect(16,gh-10,gw-32,7);gc.fillStyle='#4fbf7a';gc.fillRect(16,gh-10,(gw-32)*this.pr,7)}},
oil:{t:'Fill the crankcase',p:'Hold to pour. Stop between the marks. It keeps dribbling after you let go.',btn:'Hold to pour',f:['engine','frame'],
 start(){this.l=.08;this.fl=0;this.w=0;this.g=.68+rnd()*.1;setPose([1.55,1.2,.55],[.15,.55,.0],38);bottle.visible=true},
 up(dt){const st=bottle.userData.st;this.fl=damp(this.fl,ptr.d&&!this.w?1:0,ptr.d?5:2.6,dt);this.l+=this.fl*dt*.3;bottle.position.set(.27,.80,.02);bottle.rotation.z=lerp(.5,2.15,this.fl);st.visible=this.fl>.06;st.position.set(.18,.755,.02);st.scale.set(.4+this.fl,1.15,.4+this.fl);
  if(this.fl>.1&&(this.k=(this.k||0)+dt)>.16){this.k=0;tone(170+rnd()*90+this.l*260,.07,'sine',.16,300)}
  if(!ptr.d&&this.l>.2&&this.fl<.04||this.l>1){this.w+=dt;if(this.w>.35){bottle.visible=st.visible=false;const d=abs(this.l-this.g);finish(d<.06?1-d*1.6:clamp(.85-(d-.06)*2.6),'oil')}}},
 draw(){const w=min(gw-60,360),x=gw/2-w/2,h=gh-44;gc.fillStyle='#0008';gc.fillRect(x,10,w,h);gc.fillStyle='#c98a1c';gc.fillRect(x,10,w*clamp(this.l),h);gc.fillStyle='#4fbf7a';gc.fillRect(x+w*(this.g-.06),4,4,h+12);gc.fillRect(x+w*(this.g+.06),4,4,h+12);txt('Low',x+w*(this.g-.06)-6,gh-10,14,'#f3f1e8','right');txt('Full',x+w*(this.g+.06)+10,gh-10,14,'#f3f1e8','left')}},
wash:{t:'Wipe off the winter',p:'Rub every brown patch until the green comes back.',btn:'',
 start(){this.a=[];this.el=0;setPose([-3.1,1.35,.55],[0,.72,.12],46);bike.updateMatrixWorld(true);const rc=new T.Raycaster,ms=[...parts].filter(m=>['paint','seat','chrome'].includes(m.userData.m.name)&&!m.userData.r);const g=new T.CircleGeometry(.068,14);let n=0;
  while(this.a.length<14&&n++<300){rc.set(_v.set(-3,.45+rnd()*.68,-.85+rnd()*2),_w.set(1,0,0));const h=rc.intersectObjects(ms,false)[0];if(!h||h.object.userData.m.name!=='paint'||this.a.some(o=>o.position.distanceTo(h.point)<.17))continue;const nn=h.face.normal.clone().transformDirection(h.object.matrixWorld);if(nn.x>0)nn.negate();if(nn.x>-.55)continue;
   const m=new T.Mesh(g,new T.MeshStandardMaterial({color:'#8a6a3c',roughness:1,transparent:true,opacity:.92,polygonOffset:true,polygonOffsetFactor:-4,side:T.DoubleSide}));m.scale.set(.75+rnd()*.7,.75+rnd()*.7,1);m.position.copy(h.point).addScaledVector(nn,.018);m.quaternion.setFromUnitVectors(_w.set(0,0,1),nn);scene.add(m);this.a.push(m)}this.n=this.a.length;this.tot=this.n},
 up(dt){this.el+=dt;if((ptr.d||!touch)&&ptr.mv>0||key[' '])for(const m of this.a){if(m.material.opacity<=0)continue;const[x,y]=scr(m.position);if(key[' ']||hypot(ptr.x-x,ptr.y-y)<max(34,H*.045)){m.material.opacity-=key[' ']?dt*.5:min(ptr.mv,60)*.007;if(m.material.opacity<=.05){m.material.opacity=0;m.visible=false;this.n--;tone(900+rnd()*500,.09,'triangle',.16);burst(m.position,5,'#dff5ff',1);break}}}
  dirtAmt=damp(dirtAmt,this.n/this.tot,6,dt);dirt();if(this.n<=0){this.clean();finish(clamp(1.3-this.el*.028,.4),'wash')}},clean(){for(const m of this.a){scene.remove(m);m.material.dispose()}this.a=[];dirtAmt=0;dirt()},
 draw(){txt((this.tot-this.n)+' of '+this.tot+' clean',gw/2,34,26);gc.fillStyle='#0008';gc.fillRect(16,gh-46,gw-32,16);gc.fillStyle='#4fbf7a';gc.fillRect(16,gh-46,(gw-32)*(1-this.n/this.tot),16)}}};
function dots(){$('dots').innerHTML=queue.map((_,i)=>`<i class="${i<qn?'d':i===qn?'n':''}"></i>`).join('')}
function wrench(list){queue=list;qn=0;run.mode='garage';$('title').hidden=true;$('job').hidden=false;next()}
function next(){if(qn>=queue.length){job=null;focus(null);$('job').hidden=true;return ready()}job=JOBS[queue[qn]];job.done=false;$('jt').textContent=job.t;$('jp').textContent=job.p;$('hold').textContent=job.btn;$('hold').style.visibility=job.btn?'visible':'hidden';dots();focus(job.f);ptr.d=ptr.tap=false;job.start();sizeG()}
function finish(q,k,m){if(job.done)return;job.done=true;if(k)stats[k]=q;const[t,c]=grade(q);stamp(m||t,c);tone(q>.7?660:330,.12,'triangle',.25);if(q>.7)setTimeout(()=>tone(990,.2,'triangle',.25),110);later(()=>{qn++;next()},.95)}
function skip(){if(!job||job.done)return;if(job.clean)job.clean();bottle.visible=bottle.userData.st.visible=false;run.engine=false;if(A.c)engine(0,0,.1);for(let i=0;i<6;i++){const p=wp['plug'+i];if(p.userData.y!=null)p.position.y=p.userData.y}qn++;next()}
function sizeG(){const d=min(2,devicePixelRatio||1),e=$('gauge');gw=e.clientWidth;gh=e.clientHeight;e.width=gw*d;e.height=gh*d;gc.setTransform(d,0,0,d,0,0)}
const timers=[];const later=(f,t)=>timers.push({f,t});
function ready(){setPose([-2.5,1.35,-2.6],[0,.75,.3]);card(`<h2>She’s ready</h2><p>${RD.name}. Seven riders are waiting at the end of the driveway. ${touch?'Slide your thumb to steer. The throttle takes care of itself.':'Arrows steer, Down brakes, Space hits, Shift fires the field.'}</p><p>Hit riders when they pull alongside. A full Higgs field switches off your mass: you float over everything, then land hard.</p><button class="go" id="k1">Fire it up</button>`);$('k1').onclick=()=>{uncard();ride()}}
function card(h){$('cd').innerHTML=h;$('card').hidden=false}function uncard(){$('card').hidden=true}

/* ---------- race ---------- */
let launch=0,finishT=0,order=0,camS={x:0,d:4,roll:0,sh:0},carNext=0;
const LANES=[-4.6,-1.6,1.6,4.6];
function ride(){audio();$('title').hidden=true;focus(null);run.mode='ride';run.engine=true;launch=0;finishT=0;order=0;run.hits=0;rider.visible=true;lean.add(catO);catO.position.set(0,1.18,.97);catO.rotation.set(0,0,0);dirtAmt=0;dirt();
 Object.assign(P,{s:0,x:0,v:0,lv:0,y:0,vy:0,hp:100,f:.15+stats.wash*.45,ft:0,crash:0,atk:0,cd:0,inv:0,air:0,ko:0,place:8,done:false});Object.assign(camS,{x:0,d:4,roll:0,sh:0});
 foes.forEach((f,i)=>{Object.assign(f,{s:34+i*6.5,x:LANES[1+i%3]*.9,tx:LANES[1+i%3],v:0,lv:0,y:0,vy:0,hp:3,ko:0,atk:0,wind:0,cd:2+rnd()*4,top:47.5+min(run.race,5)*1.5+i*1.1,fin:0,think:0,out:0});f.g.visible=true;f.rd.position.set(0,0,0);f.rd.rotation.set(0,0,0);f.l.rotation.set(0,0,0);f.l.position.set(0,0,0)});
 cars.forEach((c,i)=>{c.on=i<RD.cars;c.o.visible=false;c.fly=0;if(c.on)spawn(c,230+i*62)});nodes.forEach((n,i)=>pick(n,260+i*150+rnd()*60));$('hud').hidden=false;hud(1);tone(60,.7,'sawtooth',.3,130);noise(.6,300,.3);stamp('Door’s going up')}
function spawn(c,s){const k=rnd()*4|0;c.dir=k<2?-1:1;c.x=LANES[k];c.s=s;c.v=c.dir>0?17+rnd()*5:-(15+rnd()*6);c.fly=0;c.near=0;c.o.rotation.set(0,0,0);for(const d of cars)if(d!==c&&d.on&&abs(d.s-s)<26&&abs(d.x-c.x)<1)c.s+=45}
function pick(n,s){n.userData.s=s;n.userData.x=(rnd()*2-1)*4.7;n.userData.heal=rnd()<.3;n.userData.k.visible=!n.userData.heal;n.userData.q.visible=n.userData.heal;n.visible=s<RD.len-40}
function hurt(d){if(P.inv>0||P.ft>0||P.crash>0)return;P.hp-=d*(1.25-stats.oil*.55)*(1-ups.armor*.18);camS.sh=.35;if(P.hp<=0&&!P.done){P.hp=0;wipe('Totaled');P.ko=1}}
function wipe(m){P.crash=2;P.cv=P.v;camS.sh=.8;stamp(m,'#ff8a7a');noise(.5,700,.6);tone(180,.4,'sawtooth',.2,40);burst(_w.copy(bike.position).setY(bike.position.y+.6),30,'#ffb35a',9)}
function strike(){if(run.mode!=='ride'||P.cd>0||P.crash>0||P.done)return;P.cd=.42;P.atk=.32;let b=null,bd=9;for(const f of foes){if(f.ko>0||f.fin)continue;const ds=f.s-P.s,dx=f.x-P.x;if(abs(ds)<3.8&&abs(dx)<3.1){const d=abs(ds)+abs(dx);if(d<bd)bd=d,b=f}}
 P.side=b?(b.x>P.x?1:-1):inp.steer<-.1?-1:1;P.kick=P.side<0;noise(.1,1800,.16,0,0,'bandpass');if(!b)return;
 b.hp--;b.lv+=P.side*9;b.cd=max(b.cd,1);b.wind=0;camS.sh=.2;P.lv-=P.side*1.5;noise(.12,900,.5);tone(P.kick?120:640,.14,P.kick?'sine':'square',.25,P.kick?50:300);burst(_w.copy(b.g.position).setY(b.g.position.y+1.1),12,'#fff0b8',5);if(b.hp<=0)drop(b,1);else P.f=clamp(P.f+.08)}
function drop(f,mine){if(f.ko>0)return;f.ko=2.6;f.cv=f.v;f.side=f.x>P.x?1:-1;noise(.4,800,.35);if(mine){run.hits++;run.cash+=75;P.f=clamp(P.f+.4);stamp(f.n+' is down','#e2b866')}}
function fire(){if(run.mode!=='ride'||P.f<1||P.crash>0||P.done||launch<3)return;P.ft=4.2+ups.field;P.ft0=P.ft;P.f=0;stamp('Mass: off','#8fefff');tone(200,.9,'sine',.35,1200);tone(301,.9,'triangle',.2,1800)}
function slam(){camS.sh=1;stamp('Mass: back on','#8fefff');tone(140,.7,'sine',.7,28);noise(.7,400,.7);burst(_w.copy(bike.position),50,'#8fefff',14,5);for(const f of foes)if(!f.fin&&abs(f.s-P.s)<24)drop(f,1);for(const c of cars)if(c.on&&abs(c.s-P.s)<26)c.fly=.01;P.inv=1.2}
function step(dt){const k=at(P.s),st=stats;P.cd-=dt;P.atk-=dt;P.inv-=dt;
 const boost=P.ft>0,top=(46+st.belts*9+ups.speed*3)*(boost?1.4:1),off=abs(P.x)>6.6&&!boost;
 if(P.crash>0){P.crash-=dt;P.v=P.cv*max(0,P.crash/2-.25)**1.3*.8;P.s+=P.v*dt;if(P.crash<=0){if(P.ko)return over();P.v=16;P.x=clamp(P.x,-1,4.6);P.inv=2;P.lv=0;for(const c of cars)if(abs(c.s-P.s)<45)spawn(c,P.s+260+rnd()*200)}}
 else if(launch>2.1){let a=(9+st.plugs*7)*(1-(P.v/top)**2)*(P.v>top?2:1);if(boost)a+=16;if(inp.brake)a=-24;if(off&&P.v>21)a=-20;if(P.done)a=-9;P.v=max(P.done?6:0,P.v+a*dt);
  const wide=smooth((P.s-6)/14),hnd=5+st.carbs*4.5;P.lv=damp(P.lv,inp.steer*(3+P.v*.135)*wide,hnd,dt);P.x+=(P.lv-k.k*P.v*P.v*.09*(P.air>0?0:1))*dt;const lim=lerp(1.6,10,wide);if(abs(P.x)>lim){P.x=clamp(P.x,-lim,lim);P.lv*=.5}P.s+=P.v*dt}
 // ride height, jumps, field float
 const g=at(P.s),gy=g.y;if(boost){P.ft-=dt;P.vy=0;P.y=damp(P.y,gy+3.4+sin(run.t*3)*.2,3.5,dt);if(P.ft<=0){P.vy=-26}}
 else{P.vy-=21*dt;P.y+=P.vy*dt;if(P.y<=gy+.02||(P.air<=0&&P.vy>g.m*P.v-1.2&&P.y<gy+.06)){if(P.air>.25&&P.crash<=0){if(P.ft<0){slam()}else{camS.sh=.3;noise(.15,300,.4);if(P.air>.5){P.f=clamp(P.f+.12);run.cash+=20;stamp('Big air')}}}P.ft=0;P.air=0;P.y=gy;P.vy=g.m*P.v}else P.air+=dt}
 if(off&&P.v>8&&P.air<=0&&rnd()<dt*40)burst(_w.copy(bike.position),1,RD.g[0],3,3);
 // foes
 for(const f of foes){const kf=at(f.s);f.cd-=dt;f.atk-=dt;if(f.ko>0){f.ko-=dt;f.v=f.cv*max(0,f.ko/2.6-.3);f.s+=f.v*dt;f.lv=0;if(f.ko<=0){f.hp=2;f.v=20;f.x=clamp(f.x,-4,5)}}
  else if(launch>2.6){const gap=f.s-P.s;let tp=f.top*(1+clamp(-gap/170,-.13,.16));if(f.fin)tp=14;f.v=damp(f.v,tp,.55,dt);f.think-=dt;const near=abs(gap)<16&&P.ft<=0&&P.crash<=0&&!P.done;
   if(f.think<0){f.think=.6+rnd()*1.6;f.tx=near&&rnd()<.62?clamp(P.x+(f.x>P.x?1:-1)*1.5,-5.4,5.4):LANES[1+(rnd()*3|0)]+rnd()-.5}
   for(const c of cars)if(c.on&&!c.fly&&c.s-f.s>0&&c.s-f.s<55&&abs(c.x-f.x)<1.9){f.tx=c.x+(c.x>0?-2.6:2.6);f.think=.5;if(c.s-f.s<3.2&&abs(c.x-f.x)<1.25)drop(f)}
   for(const h of foes)if(h!==f&&abs(h.s-f.s)<3&&abs(h.x-f.x)<1.2)f.lv+=(f.x>=h.x?1:-1)*9*dt;
   f.lv=damp(f.lv,clamp((f.tx-f.x)*1.7,-6,6),3.2,dt);f.x=clamp(f.x+f.lv*dt,-7,7);f.s+=f.v*dt;
   const dx=f.x-P.x,al=abs(gap)<2.8&&abs(dx)<2.5&&near;if(al&&P.air<=.1){if(abs(dx)<1.05&&abs(gap)<2){const q=(dx>0?1:-1)*(1.05-abs(dx))*5;f.lv+=q;P.lv-=q*.6}if(f.cd<0&&!f.wind){f.wind=.45;f.cd=2.4+rnd()*2.5-run.race*.2}}
   if(f.wind>0){f.wind-=dt;if(f.wind<=0){f.wind=0;f.atk=.28;if(al){P.lv-=(dx>0?1:-1)*7;hurt(8+run.race);noise(.12,700,.45);tone(110,.15,'sine',.3,50);burst(_w.copy(bike.position).setY(bike.position.y+1.1),8,'#ffb0a0',4)}}}
   if(f.s>RD.len&&!f.fin)f.fin=++order}
  const gf=at(f.s).y;f.vy-=21*dt;f.y+=f.vy*dt;if(f.y<=gf+.03){f.y=gf;f.vy=kf.m*f.v}}
 // traffic
 for(const c of cars)if(c.on){c.s+=c.v*dt;if(c.fly){c.fly+=dt;if(c.fly>2.2)spawn(c,P.s+300+rnd()*220)}else{if(c.s<P.s-35||c.s>P.s+620)spawn(c,P.s+300+rnd()*240);const ds=abs(c.s-P.s),dx=abs(c.x-P.x);if(launch>2&&P.crash<=0&&P.inv<=0&&!P.done&&P.ft<=0&&ds<c.L+.9&&P.y-at(P.s).y<c.T-.25){if(dx<1.28){hurt(26);if(P.crash<=0)wipe('Walk it off');c.fly=0;c.v*=.4}else if(dx<2.25&&!c.near&&P.v>25){c.near=1;P.f=clamp(P.f+.09);run.cash+=10;stamp('Near miss');noise(.25,1200,.25,0,0,'bandpass')}}}}
 for(const n of nodes)if(n.visible){const u=n.userData,ds=u.s-P.s;if(abs(ds)<1.8&&abs(u.x-P.x)<1.35&&P.crash<=0&&P.ft<=0&&P.air<.4){if(u.heal){P.hp=min(100,P.hp+22);stamp('Spare parts')}else P.f=clamp(P.f+.22);tone(u.heal?520:1040,.18,'triangle',.25,u.heal?780:1560);pick(n,P.s+700+rnd()*350)}else if(ds<-12)pick(n,P.s+700+rnd()*350)}
 if(!P.done){P.place=1+foes.filter(f=>f.fin||f.s>P.s).length;P.f=clamp(P.f+dt*.006);if(P.s>RD.len){P.done=true;P.place=++order;finishT=2.6;stamp(P.place===1?'First!':'Finished '+ord(P.place),'#e2b866')}}
 else{finishT-=dt;if(finishT<0&&run.mode==='ride')result()}}
const ord=n=>n+(['th','st','nd','rd'][n]||'th');
function over(){run.mode='card';$('hud').hidden=true;mg(0);card(`<h2>Bike’s totaled</h2><p>You made it ${Math.round(P.s/RD.len*100)}% of the way down ${RD.name} and dropped ${run.hits} ${run.hits===1?'rider':'riders'}.</p><button class="go" id="k1">Tow it home and fix it</button><button id="k2">Straight back on the road</button>`);$('k1').onclick=()=>back(true);$('k2').onclick=()=>back(false)}
function result(){run.mode='card';$('hud').hidden=true;mg(0);const win=P.place<=4,pay=[0,500,350,250,150,60,40,20,10][P.place];run.cash+=pay;if(win)run.race++;
 const n=ROADS[run.race%3].name;card(`<h2>${ord(P.place)} place</h2><p>${run.hits} ${run.hits===1?'rider':'riders'} down. $${run.cash} in the coffee can.</p><p>${win?`Next road: ${n}. Pick one part for the bike.`:'Top four moves on. Pick a part and run it again.'}</p>`+[['speed','High-flow exhaust','More top speed'],['armor','Crash bars','Hits take less out of you'],['field','Bigger field coil','Float one second longer']].map(([k,a,b])=>`<button data-k="${k}">${a}<small>${b}${ups[k]?` (have ${ups[k]})`:''}</small></button>`).join(''));
 for(const b of $('cd').querySelectorAll('button'))b.onclick=()=>{ups[b.dataset.k]++;if(ups.armor>3)ups.armor=3;back(true);save()}}
const mg=v=>{if(A.c)A.mg.gain.setTargetAtTime(v,A.c.currentTime,.25)};
function back(fix){uncard();$('fade').style.opacity=1;run.mode='wait';run.engine=false;engine(0,0,.1);later(()=>{if(ROADS[run.race%3]!==RD)build(run.race);home();dirtAmt=1;dirt();$('fade').style.opacity=0;if(fix){const a=['plugs','belts','carbs','oil'].sort((p,q)=>stats[p]-stats[q]+(rnd()-.5)*.3).slice(0,2);wrench([...a,'wash'])}else ride()},.5)}
const snap=()=>({race:run.race,cash:run.cash,stats:{...stats},ups:{...ups}}),load=d=>{if(!d||!d.stats)return;run.race=d.race|0;run.cash=d.cash|0;Object.assign(stats,d.stats);Object.assign(ups,d.ups)};
function save(){try{localStorage.setItem('flat6',JSON.stringify(snap()))}catch(e){}}
window.claude?.hot?.snapshot?.(snap);try{load(JSON.parse(localStorage.getItem('flat6')))}catch(e){}load(window.claude?.hot?.data);

/* ---------- drawing the race ---------- */
function riderTumble(r,l,t,T0,sd){const u=clamp(1-t/T0);r.position.set(sd*u*1.6,sin(PI*min(1,u*1.5))*2.1-.55*smooth(u*1.5),-u*7);r.rotation.set(-min(u*1.5,1)*PI*2-(u>.66?0:0),0,sd*u*1.2);l.rotation.z=-sd*smooth(u*2.4)*1.45;l.rotation.y=sd*u*5;l.position.y=.22*smooth(u*3)+abs(sin(u*9))*.5*(1-u)}
function draw3(dt){const k=place(bike,P.s,P.x);bike.position.y=P.y;const air=P.air>.12||P.ft>0;
 bike.rotation.order='YXZ';bike.rotation.y=-k.h-P.lv*.012;bike.rotation.x=damp(bike.rotation.x,air?clamp(Math.atan2(P.vy,max(P.v,8))*.7,-.35,.35):Math.atan(k.m),10,dt);
 if(P.crash>0){riderTumble(rider,lean,P.crash,2,P.lv>0?1:-1);if(catO.parent===lean){bike.add(catO);catO.position.set(.9,0,.4)}}
 else{if(catO.parent===bike){lean.add(catO);catO.position.set(0,1.18,.97)}rider.position.set(0,0,0);rider.rotation.set(0,0,0);lean.position.y=0;lean.rotation.y=0;lean.rotation.z=damp(lean.rotation.z,-clamp(P.lv*.05+k.k*P.v*1.0,-.72,.72)+(P.ft>0?sin(run.t*2.2)*.08:0),9,dt)}
 steerO.rotation.y=damp(steerO.rotation.y,-P.lv*.02,8,dt);wp.wheelF.rotation.x-=P.v*dt/.33;wp.wheelR.rotation.x-=P.v*dt/.32;
 const a=P.atk>0?sin(PI*clamp(P.atk/.32)):0,ar=P.kick?0:a,lg=P.kick?a:0;wp.r_armR.rotation.set(ar*.5,-ar*1.5,ar*.7);wp.r_wrench.visible=ar>0||P.cd>-.6&&!P.kick;wp.r_legL.rotation.set(0,lg*1.3,-lg*.75);
 const ch=catO.getObjectByName('c_head'),ct=catO.getObjectByName('c_tail');ch.rotation.y=sin(run.t*.9)*.6;ct.rotation.y=sin(run.t*3)*.4;
 for(const f of foes){const vis=abs(f.s-P.s)<420;f.g.visible=vis;if(!vis)continue;const q=place(f.g,f.s,f.x);f.g.position.y=f.y;f.g.rotation.order='YXZ';f.g.rotation.y=-q.h;f.g.rotation.x=Math.atan(q.m);
  if(f.ko>0)riderTumble(f.rd,f.l,f.ko,2.6,f.side||1);else{f.rd.position.set(0,0,0);f.rd.rotation.set(0,0,0);f.l.position.y=0;f.l.rotation.y=0;f.l.rotation.z=damp(f.l.rotation.z,-clamp(f.lv*.07+q.k*f.v,-.7,.7),8,dt)}
  f.wf.rotation.x-=f.v*dt/.31;f.wr.rotation.x-=f.v*dt/.31;const L=f.x>P.x,u=f.wind>0?.6:f.atk>0?1:0;f.aL.rotation.z=damp(f.aL.rotation.z,L?-u*1.3:0,16,dt);f.aL.rotation.y=damp(f.aL.rotation.y,L?u*1.2:0,16,dt);f.aR.rotation.z=damp(f.aR.rotation.z,L?0:u*1.3,16,dt);f.aR.rotation.y=damp(f.aR.rotation.y,L?0:-u*1.2,16,dt)}
 for(const c of cars)if(c.on){c.o.visible=c.s-P.s<460&&c.s>60&&c.s<RD.len+500;if(!c.o.visible)continue;const q=place(c.o,c.s,c.x+(c.fly?(c.x<0?-1:1)*c.fly*9:0),c.fly?max(0,c.fly*13-c.fly*c.fly*8):0);c.o.rotation.order='YXZ';c.o.rotation.y=-q.h+(c.dir<0?PI:0)+c.fly*2;c.o.rotation.x=Math.atan(q.m)*c.dir;c.o.rotation.z=c.fly*3}
 for(const n of nodes)if(n.visible){place(n,n.userData.s,n.userData.x,1+sin(run.t*3+n.userData.s)*.12);n.rotation.y=run.t*2.2}
 for(const g of chunks)g.visible=g.userData.s-P.s<620&&g.userData.s-P.s>-160;garage.visible=P.s<140;
 fieldM.uniforms.a.value=damp(fieldM.uniforms.a.value,P.ft>0?.85:0,6,dt);drawField(run.t)}
const cp=new T.Vector3,cl=new T.Vector3,B1={},B2={};
function chase(dt){const por=W<H;camS.x=damp(camS.x,P.x,7,dt);camS.d=lerp(por?3.9:3.7,por?6.6:5.9,smooth(P.s/40))+(P.ft>0?0:0);camS.y=camS.y==null?P.y:P.y-at(P.s,B1).y;camS.ey=damp(camS.ey||0,camS.y,7,dt);
 at(P.s-camS.d,B1);at(P.s+11,B2);const x=camS.x*.86;at(P.s,_a);cp.set(B1.x+cos(B1.h)*x,max(B1.y,lerp(B1.y,_a.y,.5))+lerp(2.05,por?2.9:2.5,smooth(P.s/40))+camS.ey*.85,B1.z+sin(B1.h)*x);cl.set(B2.x+cos(B2.h)*x,B2.y+1.0+camS.ey*.7,B2.z+sin(B2.h)*x);camS.roll=damp(camS.roll,-P.lv*.006-_a.k*P.v*.12,4,dt)}
function view(dt){const race=run.mode==='ride'||run.mode==='card'&&P.s>5;let f,roll=0;
 if(race){chase(dt);const t=smooth((launch-.5)/2.3);cam.position.lerpVectors(cur.p,cp,t);_v.lerpVectors(cur.l,cl,t);f=lerp(cur.f,60+clamp(P.v/62)*13+(P.ft>0?8:0),t);roll=camS.roll*t;camS.sh=max(0,camS.sh-dt*1.6);if(!calm&&camS.sh>0){const q=camS.sh**2*.35;cam.position.x+=sin(run.t*61)*q;cam.position.y+=sin(run.t*73)*q}shift=damp(shift,0,3,dt)}
 else{const q=run.mode==='title'?run.t*.16:0;_w.copy(pose.p);if(q){_w.set(-sin(.75+sin(q)*.28)*3.7,1.45+sin(q*1.3)*.2,-cos(.75+sin(q)*.28)*3.7)}cur.p.x=damp(cur.p.x,_w.x,3.4,dt);cur.p.y=damp(cur.p.y,_w.y,3.4,dt);cur.p.z=damp(cur.p.z,_w.z,3.4,dt);cur.l.x=damp(cur.l.x,pose.l.x,3.6,dt);cur.l.y=damp(cur.l.y,pose.l.y,3.6,dt);cur.l.z=damp(cur.l.z,pose.l.z,3.6,dt);cur.f=damp(cur.f,pose.f,3.6,dt);cam.position.copy(cur.p);_v.copy(cur.l);f=cur.f;shift=damp(shift,$('job').hidden?0:$('job').offsetHeight*.44,5,dt)}
 // keep the subject framed on tall phones: never let the sideways view get narrower than a set angle
 const want=race?.44:Math.tan(cur.f*PI/360)*.86,vf=2*Math.atan(max(Math.tan(f*PI/360),want/cam.aspect))*180/PI;cam.fov=min(vf,race?88:78);cam.lookAt(_v);cam.rotateZ(roll);if(shift>1)cam.setViewOffset(W,H,0,shift,W,H);else cam.clearViewOffset();cam.updateProjectionMatrix();
 // light: shop bulb indoors, sky outdoors
 const o=race?smooth((P.s+2)/16)*1:0,n=RD.night;sun.color.set('#ffe2b8').lerp(_c.set(RD.sun[0]),o);sun.intensity=lerp(2.1,RD.sun[1],o);hemi.color.set('#cfdcec').lerp(_c.set(RD.hemi[0]),o);hemi.groundColor.set('#4a3a2a').lerp(_c.set(RD.hemi[1]),o);hemi.intensity=lerp(.75,RD.hemi[2],o);scene.environmentIntensity=lerp(.42,RD.env,o);
 const b=bike.position;sun.target.position.copy(b);sun.position.set(lerp(1.2,RD.dir[0],o),lerp(6.5,RD.dir[1]+4,o),lerp(1.8,RD.dir[2],o)).add(b);
 if(o>.02){spot.intensity=n?260*o:0;spot.angle=.5;spot.distance=90;place(spot,P.s-1,P.x,2.2);place(spot.target,P.s+22,P.x,0)}else{spot.intensity=26;spot.distance=14;spot.angle=1;spot.position.set(1,2.9,2.4);spot.target.position.set(.8,.8,4.8)}
 sky.position.copy(cam.position);sea.position.x=b.x;sea.position.z=b.z}
let hs='';const H$={pos:$('pos'),mph:$('mph'),hp:$('hp').firstChild,pr:$('pr').firstChild,hg:$('higgs'),foe:$('foe')};
function hud(f){const p=P.place+'|'+Math.round(P.v*2.237)+'|'+Math.round(P.f*50);H$.hp.style.transform=`scaleX(${P.hp/100})`;H$.pr.style.transform=`scaleX(${clamp(P.s/RD.len)})`;if(f)$('who').textContent=RD.name;
 if(p!==hs){hs=p;H$.pos.innerHTML=P.place+'<small>/8</small>';H$.mph.innerHTML=Math.round(P.v*2.237)+'<small>mph</small>'}H$.hg.style.setProperty('--p',(P.ft>0?P.ft/P.ft0:P.f)*100+'%');H$.hg.classList.toggle('r',P.f>=1||P.ft>0);
 let b=null,bd=26;for(const q of foes)if(q.ko<=0&&!q.fin&&q.s-P.s>-2&&q.s-P.s<bd)bd=q.s-P.s,b=q;if(b&&launch>3){const[x,y]=scr(_w.copy(b.g.position).setY(b.g.position.y+2.1));if(H$.foe.k!==b.n+b.hp){H$.foe.k=b.n+b.hp;H$.foe.innerHTML=b.n+'<i></i>'.repeat(max(0,b.hp))}H$.foe.style.opacity=1;H$.foe.style.transform=`translate(${clamp(x-50,8,W-140)}px,${clamp(y,150,H-40)}px)`}else H$.foe.style.opacity=0}

/* ---------- input ---------- */
let sp=null;
$('c').addEventListener('pointerdown',e=>{ptr.d=ptr.tap=true;ptr.btn=false;ptr.x=e.clientX;ptr.y=e.clientY;ptr.dx=0;if(run.mode==='ride'&&!sp){sp={id:e.pointerId,x:e.clientX};$('ring').hidden=false;$('ring').style.transform=`translate(${e.clientX}px,${e.clientY}px)`;$('ring').firstChild.style.transform=''}try{$('c').setPointerCapture(e.pointerId)}catch(_){}});
addEventListener('pointermove',e=>{if(sp&&e.pointerId===sp.id){let d=e.clientX-sp.x;if(abs(d)>62){sp.x=e.clientX-62*Math.sign(d);d=62*Math.sign(d)}inp.t=abs(d)<5?0:d/62;$('ring').firstChild.style.transform=`translateX(${d*.6}px)`}else if(run.mode!=='ride'){ptr.dx+=e.clientX-ptr.x;ptr.mv+=hypot(e.clientX-ptr.x,e.clientY-ptr.y);ptr.x=e.clientX;ptr.y=e.clientY}});
const up=e=>{if(sp&&e.pointerId===sp.id){sp=null;inp.t=0;$('ring').hidden=true}ptr.d=false;$('hold').classList.remove('on')};addEventListener('pointerup',up);addEventListener('pointercancel',up);
$('gauge').addEventListener('pointerdown',e=>{ptr.d=true;ptr.x=e.clientX;ptr.y=e.clientY});
$('hold').addEventListener('pointerdown',e=>{e.preventDefault();ptr.d=ptr.tap=ptr.btn=true;ptr.x=e.clientX;ptr.y=e.clientY;$('hold').classList.add('on')});
$('skip').onclick=skip;$('hit').addEventListener('pointerdown',strike);$('higgs').addEventListener('pointerdown',fire);
for(const[e,v]of[['pointerdown',1],['pointerup',0],['pointercancel',0],['pointerleave',0]])$('brk').addEventListener(e,()=>inp.tb=v);
addEventListener('contextmenu',e=>e.preventDefault());
addEventListener('keydown',e=>{if(e.key==='Escape'||e.key==='p')return pause();const k=e.key;if(k.startsWith('Arrow')||k===' '&&e.target.tagName!=='BUTTON')e.preventDefault();if(e.repeat)return;key[k]=1;if(run.mode==='ride'){if(k===' '){e.preventDefault();strike()}if(k==='Shift'||k==='h')fire()}else if(k===' '&&job){e.preventDefault();ptr.d=ptr.tap=ptr.btn=true}});
addEventListener('keyup',e=>{delete key[e.key];if(e.key===' ')ptr.d=false});addEventListener('blur',()=>{for(const k in key)delete key[k];ptr.d=false});
$('b1').onclick=()=>{audio();wrench(['cat','plugs','belts','carbs','oil','wash'])};$('b2').onclick=()=>{ride()};
$('mute').onclick=()=>{A.on=!A.on;$('mute').style.opacity=A.on?1:.45;if(A.c)A.m.gain.value=A.on?.7:0};
let paused=false;function pause(v=!paused){if(run.mode==='load')return;paused=v;$('pause').textContent=paused?'Play':'Pause';if(A.c)paused?A.c.suspend():A.c.resume()}$('pause').onclick=()=>pause();document.addEventListener('visibilitychange',()=>{if(document.hidden)pause(true)});
$('pause').onpointerdown=$('mute').onpointerdown=e=>e.stopPropagation();

/* ---------- loop ---------- */
let last=0,fa=16,fc=0;
function tick(dt){run.t+=dt;for(let i=timers.length;i--;){const q=timers[i];if((q.t-=dt)<=0){timers.splice(i,1);q.f()}}
 if(run.mode==='garage'&&job){if(!job.done)job.up(dt);if(job&&!job.done){gc.clearRect(0,0,gw,gh);job.draw()}const h=catO.getObjectByName('c_head');h.rotation.y=sin(run.t*.9)*.5;catO.getObjectByName('c_tail').rotation.y=sin(run.t*2.5)*.4}
 if(run.mode==='ride'){launch+=dt;setDoor(smooth(launch/1.8));if(launch>2.6&&!run.go){run.go=1;mg(.55);stamp('Go!','#e2b866')}if(launch<1)run.go=0;
  const ks=(key.ArrowRight||key.d?1:0)-(key.ArrowLeft||key.a?1:0);inp.steer=damp(inp.steer,ks||inp.t||0,ks?9:16,dt);inp.brake=inp.tb||key.ArrowDown||key.s;
  const n=dt>.018?2:1;for(let i=0;i<n&&run.mode==='ride';i++)step(dt/n);music();engine(P.v,launch<2?abs(sin(launch*4))*1.2:P.crash>0?0:.8,dt);if(run.mode==='ride')hud()}
 if(run.mode==='ride'||run.mode==='card'&&P.s>5)draw3(dt);
 ptr.dx=0;ptr.mv=0;ptr.tap=false;dust(dt);view(dt)}
function loop(t){requestAnimationFrame(loop);const ms=t-last;last=t;if(paused)return;const dt=min(ms/1000,.05);tick(dt);R.render(scene,cam);
 if(ms<200){fa+=(ms-fa)*.05;if(++fc>70&&fa>21&&pr>.65){pr=max(.65,pr*.84);fc=0;size();if(pr<.8)sun.shadow.mapSize.set(512,512)}}}
window.addEventListener('resize',()=>job&&sizeG());
window.game={run,P,foes,cars,stats,ptr,JOBS,key,tick,inp,skip,fire,strike,render:()=>R.render(scene,cam),R,at,RD:()=>RD,cam};
