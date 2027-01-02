import { readFileSync, writeFileSync } from "node:fs";
const W="../re-corp-map-work/",J=f=>JSON.parse(readFileSync(f,"utf8")),X=J("public/data/hints/index.json"),H=X.buildings,R=J(W+"ov/bjoin.json"),press=J(W+"reitweb/press.json");
const KEY=s=>String(s).normalize("NFKC").toLowerCase().replace(/[（(].*?[)）]/g,"").replace(/ビルディング|ビルヂング|bldg\.?|building/g,"ビル").replace(/[\s・･.,\-‐－―ー'’&「」()]/g,"");
const nm={};for(const r of R)nm[KEY(r.n)]=1;const out=[];const seen=new Set();
for(const r of R){const c=r.cands;if(!c.length)continue;if(c.length>1&&!(c[0][1]>=3*c[1][1]&&c[0][1]>=3))continue;const[cid,z,name,addr]=c[0];const k=KEY(r.n);const nk=KEY(name);if(name&&!(nk.includes(k)||k.includes(nk)&&nk.length>=4)&&!/が入る建物/.test(name))continue;
if(r.loc){const city=String(r.loc).match(/([^都道府県]{1,6}[区])|([^都道府県]{1,6}市)/g)?.at(-1)?.replace(/^.*市(?=.+区)/,"");}
const has=new Set((H[cid]?.[4]??[]).filter(q=>!q[4]).map(q=>q[1])),x=r.x,rel=[];
if(r.s==="施工"&&!has.has(1))rel.push(["contractor",x.b,x.url]);
if(r.s==="投資法人"){if(x.gc&&!has.has(1))rel.push(["contractor",x.gc,x.id]);if(x.design&&!has.has(0))rel.push(["architect",x.design,x.id])}
if(r.s==="設備"&&!has.has(3)&&!x.lease)rel.push(["owner",x.co,x.f]);
if(r.s==="reit"){if(!x.sold&&!has.has(3))rel.push(["owner",x.corp,x.url]);const p=press.find(p=>p.s===x.s&&p.id===x.id&&(p.gc||p.design));if(p?.gc&&!has.has(1))rel.push(["contractor",p.gc,p.url]);if(p?.design&&!has.has(0))rel.push(["architect",p.design,p.url])}
if(!rel.length)continue;const id=cid+r.s;if(seen.has(id))continue;seen.add(id);out.push({cid,n:r.n,s:r.s,loc:r.loc,name,addr,z,rel,corp:x.corp,date:x.date})}
writeFileSync(W+"ov/bj2.json",JSON.stringify(out));console.log(out.length,out.reduce((a,b)=>a+b.rel.length,0));out.forEach((o,i)=>console.log(i,o.s[0],o.n.slice(0,24),"|",String(o.loc).slice(0,22),"|",o.name.slice(0,16),"|",o.addr.slice(0,42),"|",o.rel.map(r=>r[0][0]+":"+r[1].replace(/株式会社/g,"㈱").slice(0,26)).join(" ")));
