// 番地の座標を国土地理院に1秒1件で聞く。途中保存・再開つき
//   node geo.mjs <入力.json [{pref,addr}]> <保存先.json> [最大分]
import {readFileSync as R,writeFileSync as W,existsSync as X} from "node:fs";
const [inp,cf,mm="110"]=process.argv.slice(2);const c=X(cf)?JSON.parse(R(cf,"utf8")):{};const end=Date.now()+mm*6e4;
const key=x=>{let a=x.addr.normalize("NFKC").replace(/\s+/g,"").replace(/[（(].*?[)）]/g,"").split(/[、,]/)[0];const p=x.pref??"";return(a.startsWith(p)?a:p+a).slice(0,60)};
const ks=[...new Set(JSON.parse(R(inp,"utf8")).map(key))].filter(k=>k&&!(k in c));console.log("残り",ks.length);let n=0,bad=0;
for(const k of ks){if(Date.now()>end)break;const t=Date.now();try{const r=await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q="+encodeURIComponent(k),{signal:AbortSignal.timeout(15000),headers:{"User-Agent":"re-corp-map-ingest/0.1"}});if(!r.ok)throw new Error(r.status);const j=await r.json();c[k]=j.slice(0,3).map(h=>[h.properties.title,...h.geometry.coordinates]);bad=0;n++}catch(e){if(++bad>8){console.log("続けて失敗、停止",String(e));break}await new Promise(r=>setTimeout(r,8000))}
 if(n%50===0)W(cf,JSON.stringify(c));await new Promise(r=>setTimeout(r,Math.max(0,1050-(Date.now()-t))))}
W(cf,JSON.stringify(c));console.log("取得",n,"計",Object.keys(c).length);
