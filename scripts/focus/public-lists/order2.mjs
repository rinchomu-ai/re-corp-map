import {readFileSync as R,writeFileSync as W} from "node:fs";
let H=JSON.parse(R("hotel.json","utf8"));const n0=H.length;const HN=/ホテル|旅館|hotel|イン(?![ァ-ヴ])|\binn\b|荘|館|亭|リゾート|温泉|の湯|ゲスト|hostel|ホステル|宿/i;
H=H.filter(x=>{const u=x.bld+" "+x.addr;if(/号室|\d{3,4}$|[A-Z]?\d{3}号/.test(u.trim())&&x.t==="旅館"&&!/番|-\d+$/.test(u.trim().slice(-6)))return false;if(/号室/.test(u))return false;if(x.t==="旅館"&&x.rooms&&x.rooms<8)return false;if(x.t==="旅館"&&!x.rooms&&!HN.test(x.name))return false;return true});
for(const x of H){const m=x.addr.match(/^(.*?(?:\d|[一二三四五六七八九十])(?:番地?の?\d*号?|丁目|[-‐−–]|\d|号|の\d+|番地)*)/);if(m)x.addr=m[1].replace(/[‐−–]/g,"-")}
W("hotel2.json",JSON.stringify(H));const idx=JSON.parse(R("../out/osm-name-index-plus.json","utf8"));const nn=s=>s.normalize("NFKC").toLowerCase().replace(/[\s・･\-‐－ー—()（）「」『』"'、。.〈〉<>]/g,"");const ks=new Set(Object.keys(idx).map(nn));
const hs=JSON.parse(R("geo-in.json","utf8"));const c=JSON.parse(R("geo-hosp.json","utf8"));const a=H.filter(x=>!x.lat);const p1=a.filter(x=>x.t==="特建"||ks.has(nn(x.name))),p2=a.filter(x=>!p1.includes(x));const f=x=>({pref:x.pref,addr:x.addr});
W("geo-in3.json",JSON.stringify([...hs.slice(0,1597),...p1.map(f),...hs.slice(1597),...p2.map(f)]));console.log("宿・特建",n0,"→",H.length,"先に",p1.length,"後で",p2.length,"座標取得済み",Object.keys(c).length);
