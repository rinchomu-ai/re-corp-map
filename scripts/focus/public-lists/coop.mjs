// 農協・漁協・森林組合・信用組合・生協などの名前の建物（2027-01-01）→ data/focus/tenants/name-coop.json
//   cd ../re-corp-map-work/opendata && grep -aE "組合|共済|公社" ../houjin-dl/zen/00_zenkoku_all_*.csv > kumiai.csv && node coop.mjs
import {readFileSync as R,writeFileSync as W} from "node:fs";const J=f=>JSON.parse(R(f,"utf8"));const N=s=>s.normalize("NFKC").replace(/[\s・･.,'\-‐－―"]/g,"").replace(/ヶ/g,"ケ");
const cols=l=>[...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(m=>m[1].replace(/^"|"$/g,""));
const K=/(?:農業協同組合(?:連合会)?|漁業協同組合(?:連合会)?|森林組合(?:連合会)?|信用組合|生活協同組合(?:連合会)?|農業共済組合|土地改良区|事業協同組合|協同組合|協業組合)$/;
const by=new Map();for(const l of R("kumiai.csv","utf8").split(/\r?\n/)){const c=cols(l);if(c.length<24||c[18]||c[23]!=="1")continue;const n=N(c[6]);if(!/組合/.test(n)||/マンション|管理組合|再開発組合|労働組合/.test(n))continue;(by.get(n)??by.set(n,[]).get(n)).push({no:c[1],full:c[6].normalize("NFKC").replace(/\s+/g,""),pref:+c[13]})}console.log("組合の名前",by.size);
const P=J("../ksj/p29x/P29-23.geojson").features.map(f=>[f.geometry.coordinates[0],f.geometry.coordinates[1],+f.properties.P29_001.slice(0,2)]);const g=new Map();for(const p of P){const k=Math.floor(p[0]*10)+","+Math.floor(p[1]*10);(g.get(k)??g.set(k,[]).get(k)).push(p)}
const pref=(x,y)=>{let b=null,bd=1e9;const X=Math.floor(x*10),Y=Math.floor(y*10);for(let i=-2;i<3;i++)for(let j=-2;j<3;j++)for(const p of g.get((X+i)+","+(Y+j))??[]){const d=Math.hypot((p[0]-x)*.82,p[1]-y);if(d<bd)bd=d,b=p[2]}return b};
const PN="北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const pick=(n,pf)=>{const a=by.get(n)??[];if(a.length===1&&a[0].pref===pf)return a[0];const s=a.filter(x=>x.pref===pf);return s.length===1?s[0]:null};
export function find(name,x,y){const s=N(name);const pf=pref(x,y);if(!pf||/旧|跡|駐車|バス停/.test(s)||/^JA.*(?:厚生連|病院|医療|全農|中央会|共済連|信連|中央|連合会)/.test(s)&&!/^JA.{2,5}中央.*(?:店|所|センター)$/.test(s))return null;
 // ①正式名が先頭から入っている（長いほうを先に）
 for(let i=Math.min(s.length,26);i>=6;i--){const k=s.slice(0,i);if(K.test(k)){const h=pick(k,pf);if(h)return[h,"名前"]}}
 // ②JA○○・JF○○：後ろを短くしながら「○○農業協同組合」がその県に1つだけあるか
 const m=s.match(/^(JA|JF|農協)(.+)$/i);if(m){const t=m[2].replace(/^(?:グループ|バンク)/,"");const kind=/^JF/i.test(m[1])?"漁業協同組合":"農業協同組合";for(let i=Math.min(t.length,12);i>=2;i--){const c=t.slice(0,i);const h=pick(c+kind,pf)??(c===PN[pf-1].replace(/[都府県]$/,"")&&c!=="岡山"?null:pick(c+"市"+kind,pf));if(h)return[h,"略称"]}
  if(kind==="農業協同組合"){const short=PN[pf-1].replace(/[都府県]$/,"");for(const w of [PN[pf-1],short])if(t.startsWith(w)){const h=pick(PN[pf-1]+kind,pf);if(h)return[h,"略称（県の名前）"]}}}
 return null}
const H=J("../../re-corp-map/public/data/hints/index.json"),T="../../re-corp-map/data/focus/tenants/name-coop.json";let old={};try{old=J(T)}catch{}
const out={},ex=[],bad=[];let ok=0,ng=0;const key=s=>N(s).replace(/農業協同組合|漁業協同組合|^JA|^JF/g,"");
for(const[c,name,x,y,has]of [...Object.entries(H.buildings).map(([c,v])=>[c,v[0],v[2],v[3],true]),...[1,2,3].flatMap(i=>Object.entries(J(`nr${i}.json`)).filter(([c])=>!H.buildings[c]).map(([c,v])=>[c,v[0],v[2],v[3],false]))]){if(!name||x==null||!/組合|^\s*[JＪ][AＡFＦ]|^農協/i.test(name))continue;const f=find(name,x,y);if(!f)continue;if(has&&!old[c]){const g=H.buildings[c][4].filter(r=>!/入居/.test(H.roles[r[1]][1])||true).map(r=>H.companies[r[0]][1]).filter(z=>/組合|農協|^JA|漁協/i.test(z));if(g.length){if(g.some(z=>key(z)===key(f[0].full)||N(z).includes(key(f[0].full))||key(f[0].full).includes(key(z))))ok++;else{ng++;bad.push(name+"｜"+f[0].full+"｜"+g[0])}continue}}
out[c]={name,lng:x,lat:y,checked_at:"2027-01-01",relations:[{role:"operator",company:f[0].full,source_url:`https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${f[0].no}`,note:`入居（支店・店舗）：建物名が、同じ都道府県に1つだけある組合の${f[1]}と一致・未確認`}]};ex.push([has,name+"｜"+f[0].full])}
W(T,"{\n"+Object.entries(out).map(([c,v])=>JSON.stringify(c)+":"+JSON.stringify(v)).join(",\n")+"\n}\n");console.log("建物",ex.length,"会社情報なし",ex.filter(e=>!e[0]).length,"答え合わせ",ok,ng);console.log(bad.slice(0,16).join("\n"));console.log("--");console.log(ex.filter((_,i)=>i%Math.ceil(ex.length/34)===0).map(e=>e[1]).join("\n"));
