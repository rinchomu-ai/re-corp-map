import {readFileSync as R,writeFileSync as W} from "node:fs";let s=R("tko-blk.mjs","utf8").replace(/import [^;]*;/,"").replace(/export /g,"");
const pre=s.slice(0,s.indexOf("const res=[]")),mid=s.slice(s.indexOf("const res=[]"),s.indexOf("const T=")),T=s.slice(s.indexOf("const T="),s.indexOf("const F="));
const f=new Function("R","W",pre+T+`
const run=(Gx,lo,hi)=>{const G=Gx;`+mid.replace("r>=.72&&r<=1.12","r>=lo&&r<=hi")+`;return res};
const ks=[...G.keys()];const shuf=(sd)=>{const M=new Map();const fl=ks.map(k=>G.get(k).map(x=>x.floor));ks.forEach((k,i)=>{const L=G.get(k);let j=(i*7919+sd*104729)%ks.length;let F=fl[j];M.set(k,L.map((x,q)=>({...x,floor:F[q%F.length]*(q>=F.length?1+.3*q:1)})))});return M};
const res3=r=>/居宅|共同/.test(r.x.kind);const okB=r=>T(r.x,r.b)!==0;
const F={"全部":r=>1,"2棟以上":r=>r.hit>=2,"2棟以上6割":r=>r.hit>=2&&r.hit>=.6*r.rows,"割5":r=>r.share>=.5,"割7":r=>r.share>=.7,"2棟+割5":r=>r.hit>=2&&r.share>=.5,"3棟+割5":r=>r.hit>=3&&r.share>=.5,"全棟2以上":r=>r.hit>=2&&r.hit===r.rows,"全棟2以上+割5":r=>r.hit>=2&&r.hit===r.rows&&r.share>=.5,"300㎡割5":r=>r.b[2]>=300&&r.share>=.5,"3階以上2棟割5":r=>r.l>=3&&r.hit>=2&&r.share>=.5,"3階300㎡":r=>r.l>=3&&r.b[2]>=300,"3階300㎡割3":r=>r.l>=3&&r.b[2]>=300&&r.share>=.3};
for(const[lo,hi]of [[.72,1.12],[.8,1.05],[.85,1.02]]){const a=run(G,lo,hi).filter(r=>res3(r)&&okB(r));const z=[1,2,3,4].map(i=>run(shuf(i),lo,hi).filter(r=>res3(r)&&okB(r)));for(const[k,g]of Object.entries(F)){const n=a.filter(g).length,m=z.reduce((s,q)=>s+q.filter(g).length,0)/4;console.log(lo,hi,k,"実",n,"偶然",m.toFixed(0),"誤りの見込み",(100*m/n).toFixed(0)+"%")}}`);f(R,W);
