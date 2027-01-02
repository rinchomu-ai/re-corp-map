// Overture の住所の末尾の建物名 × 場所が分からず保留の一覧
import { createReadStream, readFileSync, writeFileSync } from "node:fs"; import { createInterface } from "node:readline";
const W="../re-corp-map-work/",J=f=>JSON.parse(readFileSync(f,"utf8")),H=J("public/data/hints/index.json");
const KEY=s=>s.normalize("NFKC").toLowerCase().replace(/[（(].*?[)）]/g,"").replace(/ビルディング|ビルヂング|bldg\.?|building/g,"ビル").replace(/[\s・･.,\-‐－―ー'’&「」()]/g,"");
const at=new Map();for(const i of[0,1,2])for await(const l of createInterface({input:createReadStream(`${W}ov/hit-${i}.ndjson`)})){const r=JSON.parse(l);if(r[4]>=80)at.set(r[0],r)}
const want=new Map(),add=(n,o)=>{const k=KEY(n);if(k.length<4)return;(want.get(k)??want.set(k,[]).get(k)).push({n,...o})};
for(const x of J(W+"gc23/rest-list.json"))add(x.t,{s:"施工",loc:x.loc,x});for(const x of J(W+"setsubi/miss.json"))add(x.name,{s:"設備",loc:x.place,x});for(const x of J(W+"edinet/miss.json"))add(x.name,{s:"投資法人",loc:"",x});
const pl=J(W+"reitweb/place.json");for(const x of pl)if(!x.cid)add(x.name,{s:"reit",loc:x.addr,x});
const cands=new Map();for await(const l of createInterface({input:createReadStream(W+"ov/pts.ndjson")})){const q=JSON.parse(l);if(!q.a&&!q.n)continue;const s=(q.a??"").normalize("NFKC").trim();const toks=new Set([q.n]);const m=s.match(/\d[\d\-−–—丁目番地号の]*\s*([^\d\s,、-][^,、]{2,40})$/);if(m){toks.add(m[1]);toks.add(m[1].replace(/\s*(?:B?\d{1,4}\s*(?:F|階|号室?)?.*)$/i,""))}for(const t of s.split(/[\s　]+/))toks.add(t.replace(/(?:B|地下)?\d+(?:F|階|号室?).*$/i,""));
for(const t of toks){if(!t)continue;const k=KEY(t);if(!want.has(k))continue;const r=at.get(q.i);const c=cands.get(k)??cands.set(k,[]).get(k);c.push([r?.[1]??null,q.x,q.y,s,q.c,r?.[4],t===q.n?"点":"住所"])}}
const res=[];for(const[k,c]of cands){const by=new Map();for(const x of c)if(x[0])by.set(x[0],(by.get(x[0])??0)+1);const t=[...by].sort((a,b)=>b[1]-a[1]);for(const w of want.get(k))res.push({n:w.n,s:w.s,loc:w.loc,x:w.x,cands:t.slice(0,4).map(([cid,z])=>[cid,z,H.buildings[cid]?.[0]??"",c.find(q=>q[0]===cid)[3]]),all:c.length,pts:c.slice(0,3).map(q=>q.slice(1,4))})}
writeFileSync(W+"ov/bjoin.json",JSON.stringify(res));const st={};for(const r of res){const q=st[r.s]??=[0,0,0];q[0]++;if(r.cands.length)q[1]++;if(r.cands.length===1)q[2]++}console.log("名前が見つかった/棟あり/1棟だけ",st);
for(const r of res.filter((_,i)=>i%Math.ceil(res.length/45)===0))console.log(r.s,r.n,"|",r.loc,"|",r.cands.map(c=>c.join(" ")).join(" // ").slice(0,170));process.exit(0);
