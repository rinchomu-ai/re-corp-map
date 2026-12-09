import fs from "fs";
const P=["hokkaido","aomori","iwate","miyagi","akita","yamagata","fukushima"];
const rs=JSON.parse(fs.readFileSync("data/focus/research.json","utf8")).buildings;
const out=[];
for(const p of P){const d=JSON.parse(fs.readFileSync(`data/focus/${p}.json`,"utf8"));
 console.log(p,d.rows.length,d.measured_at);
 for(const r of d.rows){const tall=(r.height!=null&&r.height>=50)||(r.height==null&&r.levels>=15);if(!tall)continue;
  const roles=r.roles??{};const rr=rs[r.cid];
  for(const x of rr?.relations??[]) (roles[x.role]??=[]).push(x.company);
  const need=["general_contractor","developer","owner","designer"].filter(k=>!roles[k]?.length);
  const ckd=rr?.unknown??[];
  if(!need.length)continue;
  out.push({cid:r.cid,pref:p,name:r.name,height:r.height,levels:r.levels,lng:r.lng,lat:r.lat,need,have:Object.keys(roles),checked:!!rr,unk:ckd,memo:rr?.memo??null});}}
out.sort((a,b)=>(b.height??b.levels*3.3)-(a.height??a.levels*3.3));
fs.writeFileSync("data/focus/pending/tohoku-tall-gaps.json",JSON.stringify({about:"北海道・東北の高さ50m以上（不明は15階以上）で施工・開発・所有・設計のどれかが未確認",buildings:out},null,1));
console.log(out.length, out.filter(o=>o.checked).length, out.filter(o=>o.name).length);
const by={};out.forEach(o=>by[o.pref]=(by[o.pref]||0)+1);console.log(by);
