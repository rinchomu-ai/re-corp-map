// 開設者を決めなおし、個人名を落とす。地図に名前のありそうな病院を先に並べる
import {readFileSync as R,writeFileSync as W} from "node:fs";
const h=JSON.parse(R("hosp.json","utf8"));const idx=JSON.parse(R("../out/osm-name-index-plus.json","utf8"));
const CORP=/法人|会社|機構|連合会|赤十字|済生会|組合|連合$|企業団|大学|公社|協会/;const MUNI=/^(?:北海道|東京都|京都府|大阪府|.{2,3}県|[^\s]{1,8}?[市町村]|[^\s]{1,4}区)$/;
for(const x of h){const e=x.est.replace(/[\s　]+/g," ").trim();let o=null;
 const toks=e.split(" ");const m=toks.map(t=>t.match(/^(.{1,9}[市町村区都道府県])(?:長|知事)$/)?.[1]).find(Boolean);
 if(x.org&&CORP.test(x.org))o=x.org;
 else if(m&&!/組合/.test(e))o=m;
 else if(/防衛省|防衛大臣|厚生労働省|法務省/.test(e))o="国";
 else if(toks.length===1&&MUNI.test(e)&&x.addr.normalize("NFKC").includes(e.replace(/[市町村区]$/,"")))o=e; 
 else if(toks.length>=2&&MUNI.test(toks[0])&&/長|管理者|知事/.test(e))o=toks[0];
 if(o){o=o.normalize("NFKC").replace(/^(.{2,8}[都道府県市町村])\1$/,"$1");if(/(理事長|代表者|院長)/.test(o))o=o.split(/理事長|代表者|院長/)[0]}
 x.op=o||null}
W("hosp2.json",JSON.stringify(h));const k=h.filter(x=>x.op);console.log("運営者あり",k.length,"なし",h.length-k.length);
const c={};for(const x of k)if(!CORP.test(x.op))c[x.op]=(c[x.op]??0)+1;console.log(Object.entries(c).sort((a,b)=>b[1]-a[1]).map(x=>x.join("")).join(" ").slice(0,2500));
console.log("長い名前",[...new Set(k.filter(x=>x.op.length>28).map(x=>x.op))].slice(0,15));
const nn=s=>s.normalize("NFKC").toLowerCase().replace(/[\s・･\-‐－ー—()（）「」『』"'、。.]/g,"");const ks=new Set(Object.keys(idx).map(nn));
const short=x=>nn(x.name.replace(/^.*(?:法人|会|団|機構)[\s　]+(?=\S+$)/,""));const pr=k.filter(x=>ks.has(nn(x.name))||ks.has(short(x)));console.log("名前が地図の索引にある",pr.length);
W("geo-in.json",JSON.stringify([...pr,...k.filter(x=>!pr.includes(x))].map(x=>({pref:x.pref,addr:x.addr}))));
