// 文部科学省「全国大学一覧」（令和3年度）→ uni.json {大学名: 設置者}
import {writeFileSync as W,existsSync as X,readFileSync as R} from "node:fs";import {sheets} from "./xlsx.mjs";
const B="https://www.mext.go.jp/content/";const U=[["01",B+"20220627_mxt_daigakuc01_000021808_01.xlsx"],["02",B+"20230126_mxt_daigakuc01_000021808_02.xlsx"],..."123456789".split("").map(i=>["03-"+i,B+`20220415_mxt_daigakuc01_000021808_03-${i}.xlsx`])];const o={};
for(const[k,u]of U){const f=`g/uni-${k}.xlsx`;if(!X(f)){const r=await fetch(u,{signal:AbortSignal.timeout(60000)});if(!r.ok){console.log(k,r.status);continue}W(f,Buffer.from(await r.arrayBuffer()))}
for(const s of sheets(R(f))){const r=[...s].map(x=>[...x].map(c=>String(c??"").replace(/\s+/g," ").trim()).filter(Boolean)).filter(x=>x.length);const h=r.slice(0,3).flat().join(" ").match(/(国立|公立|私立) ([^\s(（]+大学(?:院大学)?)/);const i=r.findIndex(x=>x[0]==="設置者"&&x[1]==="役職");const c=r[i+1]?.[0];if(h&&c&&/法人|組合|[都道府県市]$|会社/.test(c))o[h[2]]=c.normalize("NFKC").replace(/\s/g,"")}}
W("uni.json",JSON.stringify(o));const e=Object.entries(o);console.log(e.length,e.filter((_,i)=>i%90===0).map(x=>x.join("→")).join(" / "));
