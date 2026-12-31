import {readFileSync as R,writeFileSync as W} from "node:fs";const J=f=>JSON.parse(R(f,"utf8"));const K=J("koko.json");const idx=J("../out/osm-name-index-plus.json");
const nn=s=>s.normalize("NFKC").toLowerCase().replace(/[\s・･\-‐－ー—()「」『』"'、。.]/g,"").replace(/(?:幼保連携型|幼稚園型|保育所型|地方裁量型)?認定こども園|社会福祉法人|学校法人|宗教法人|認可保育所/g,"").replace(/保育所$/,"保育園");
const ix=new Map();for(const[k,L]of Object.entries(idx)){if(!/園|保育|こども|幼稚|ナーサリ|キッズ|スクール|チャイルド|きっず/.test(k))continue;const n=nn(k);if(n.length<3)continue;(ix.get(n)??ix.set(n,[]).get(n)).push(...L.map(x=>({...x,k})))}
// 市区町村の物差し
const cities=new Map();for(const x of K)(cities.get(x.pref)??cities.set(x.pref,new Set()).get(x.pref)).add(x.city);const cl=new Map([...cities].map(([p,s])=>[p,[...s].sort((a,b)=>b.length-a.length)]));
const ref=new Map();const add=(pref,addr,lng,lat)=>{const a=addr.normalize("NFKC").replace(/\s/g,"").replace(pref,"").replace(/^.{1,5}?郡/,"");const c=(cl.get(pref)??[]).find(c=>c&&a.startsWith(c.replace(/^.{1,5}?郡/,"")));if(!c)return;const k=pref+c;(ref.get(k)??ref.set(k,[]).get(k)).push([lng,lat])};
for(const x of J("kaigo.raw.json"))if(x.lat)add(x.pref,x.addr,x.lng,x.lat);for(const x of J("hosp3.first.json"))if(x.lat)add(x.pref,x.addr,x.lng,x.lat);
const dist=(a,b)=>Math.hypot((a[0]-b[0])*91,(a[1]-b[1])*111);
const ORG=x=>{let c=x.corp.normalize("NFKC").replace(/\s+/g," ").trim();if(!c)return null;const k=x.kind;if(/地方公共団体/.test(k)){const m=(x.pref+x.city).match(/^(?:北海道|東京都|京都府|大阪府|.{2,3}県)(?:.{1,5}?郡)?(.+?市|.+?[区町村])/);if(k.includes("都道府県"))return{pub:x.pref};const b=c.replace(/^.{2,3}[都道府県]/,"").replace(/^.{1,5}?郡/,"");return /^[^\s]{1,7}[市区町村]$/.test(b)&&x.city.includes(b)?{pub:b}:null}
 if(k==="個人")return null;const P={社会福祉法人:"社会福祉法人",学校法人:"学校法人",宗教法人:"宗教法人","NPO 法人":"特定非営利活動法人"}[k];c=c.replace(/ (?=.)/g,m=>m).replace(/(法人|会社) /g,"$1").replace(/ (株式会社|有限会社|合同会社)/g,"$1").replace(/^NPO法人/,"特定非営利活動法人").replace(/\(株\)/,"株式会社").replace(/\(有\)/,"有限会社").replace(/\(福\)|\(社福\)/,"社会福祉法人").replace(/\(学\)/,"学校法人");if(/法人|会社|組合|協同/.test(c))return{org:c.replace(/ ?(理事長|代表).*$/,"")};if(P)return{org:P+c.replace(/ ?(理事長|代表).*$/,"")};return null};
const cnt={};const inc=k=>cnt[k]=(cnt[k]??0)+1;const byCid=new Map();
const nameCount=new Map();for(const x of K){const k=nn(x.name)+x.pref+x.city;nameCount.set(k,(nameCount.get(k)??0)+1)}
for(const x of K){if(x.bld){inc("ビルの中（建物名あり）");continue}const o=ORG(x);if(!o){inc("個人・種類不明");continue}const n=nn(x.name);const L=ix.get(n);if(!L){inc("地図に同じ名前なし");continue}if(nameCount.get(n+x.pref+x.city)>1){inc("同じ市に同名の園");continue}
 const rf=ref.get(x.pref+x.city);if(!rf){inc("物差しなし");continue}const near=L.map(l=>({l,d:Math.min(...rf.map(r=>dist([l.lng,l.lat],r)))})).filter(z=>z.d<3);if(!near.length){inc("別の市の同名");continue}
 const o0=near[0].l;if(near.some(z=>dist([z.l.lng,z.l.lat],[o0.lng,o0.lat])>0.3)){inc("近くに同名が複数");continue}
 // 同じ名前の園が隣の市にもあり、どちらの物差しにも近いときは使わない
 const riv=K.filter(y=>y!==x&&y.pref===x.pref&&nn(y.name)===n&&y.city!==x.city).some(y=>(ref.get(y.pref+y.city)??[]).some(r=>dist([o0.lng,o0.lat],r)<3));if(riv){inc("隣の市にも同名");continue}
 for(const z of near)(byCid.get(z.l.cid)??byCid.set(z.l.cid,[]).get(z.l.cid)).push({x,o,l:z.l});inc("一致")}
W("koko-hit.json",JSON.stringify([...byCid]));console.log(cnt,"建物",byCid.size);for(const [c,v] of [...byCid].filter((_,i)=>i%Math.floor(byCid.size/25)===0))console.log(c,v[0].l.k,"|",v[0].x.city,v[0].x.name,"|",JSON.stringify(v[0].o));
