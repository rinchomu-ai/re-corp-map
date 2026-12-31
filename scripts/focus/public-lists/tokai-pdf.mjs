import {readFileSync as R,writeFileSync as W} from "node:fs";
const PR={16:"富山県",17:"石川県",21:"岐阜県",22:"静岡県",23:"愛知県",24:"三重県"};const out=[];
for(const k in PR){const P=JSON.parse(R(`pdf/${k}.json`));for(const pg of P){const rows=[];const S=pg.filter(x=>x[0]>=132).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const st=S.filter(x=>x[1]<66&&/^\d+ [\d,-]+$/.test(x[2].trim())||x[1]<56&&/^\d+$/.test(x[2].trim())).map(x=>x[0]).filter((v,i,a)=>!i||v-a[i-1]>5);
 st.forEach((y,i)=>{const e=st[i+1]??1e9;const c=S.filter(x=>x[0]>=y-2&&x[0]<e-2);const col=(a,b,sp="")=>{const L={};for(const x of c.filter(x=>x[1]>=a&&x[1]<b))(L[x[0]]??=[]).push(x);return Object.keys(L).map(Number).sort((p,q)=>p-q).map(r=>L[r].sort((p,q)=>p[1]-q[1]).map(x=>x[2]).join(sp)).join("")};
  const kind=c.some(x=>x[1]>=770&&x[2].includes("病院"));if(!kind)return;const est=col(456,539," ").replace(/([^\s])理 *事長/,"$1 理事長");const beds=c.filter(x=>x[1]>=735&&x[1]<775&&/^\d+$/.test(x[2].trim())).reduce((a,x)=>a+ +x[2],0);
  out.push({name:col(148,250),addr:col(250,371).replace(/〒[\d－-]+/,"").replace(/[\s　]/g,""),est,pref:PR[k],kind:"病院",beds})})}}
W("tokai.json",JSON.stringify(out));const c={};for(const x of out)c[x.pref]=(c[x.pref]??0)+1;console.log(out.length,c);for(const x of out.filter((_,i)=>i%Math.floor(out.length/25)===0))console.log(x.name,"|",x.addr,"|",x.est,"|",x.beds);
