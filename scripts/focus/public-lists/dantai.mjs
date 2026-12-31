// 商工会・社会福祉協議会・医師会・土地改良区などの名前の建物（2027-01-01）→ data/focus/tenants/name-dantai.json（coop.mjs と同じ当て方）
//   cd ../re-corp-map-work/opendata && grep -aE "商工会|社会福祉協議会|…" ../houjin-dl/zen/00_zenkoku_all_*.csv > dantai.csv && node dantai.mjs
import {readFileSync as R,writeFileSync as W} from "node:fs";const J=f=>JSON.parse(R(f,"utf8"));const N=s=>s.normalize("NFKC").replace(/[\s・･.,'\-‐－―"]/g,"").replace(/ヶ/g,"ケ");
const cols=l=>[...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(m=>m[1].replace(/^"|"$/g,""));
const K=/(?:商工会議所|商工会|社会福祉協議会|歯科医師会|医師会|薬剤師会|土地改良区(?:連合)?|シルバー人材センター|観光協会|交通安全協会|[建設造]業協会|法人会|青年会議所|振興財団|公社|事業団|共済組合)$/;
const by=new Map();for(const l of R("dantai.csv","utf8").split(/\r?\n/)){const c=cols(l);if(c.length<24||c[18]||c[23]!=="1")continue;const n=N(c[6]).replace(/^(?:公益|一般|特定|特例)?(?:社団|財団)法人|^社会福祉法人|^特別民間法人|^地方独立行政法人/,"");if(!K.test(n))continue;(by.get(n)??by.set(n,[]).get(n)).push({no:c[1],full:c[6].normalize("NFKC").replace(/\s+/g,""),pref:+c[13]})}console.log("組合の名前",by.size);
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
const H=J("../../re-corp-map/public/data/hints/index.json"),T="../../re-corp-map/data/focus/tenants/name-dantai.json";let old={};try{old=J(T)}catch{}
const out={},ex=[],bad=[];let ok=0,ng=0;const key=s=>N(s).replace(/農業協同組合|漁業協同組合|^JA|^JF/g,"");
for(const[c,name,x,y,has]of [...Object.entries(H.buildings).map(([c,v])=>[c,v[0],v[2],v[3],true]),...[1,2,3].flatMap(i=>Object.entries(J(`nr${i}.json`)).filter(([c])=>!H.buildings[c]).map(([c,v])=>[c,v[0],v[2],v[3],false]))]){if(!name||x==null||!/商工会|福祉協議会|医師会|薬剤師会|土地改良区|シルバー人材|観光協会|交通安全協会|業協会|法人会|青年会議所|財団|公社|事業団|共済組合/.test(name))continue;const f=find(name,x,y);if(!f)continue;if(has&&!old[c]){const g=H.buildings[c][4].filter(r=>!/入居/.test(H.roles[r[1]][1])||true).map(r=>H.companies[r[0]][1]).filter(z=>/商工会|協議会|医師会|薬剤師会|改良区|シルバー|協会|法人会|会議所|財団|公社|事業団|共済/.test(z));if(g.length){if(g.some(z=>key(z)===key(f[0].full)||N(z).includes(key(f[0].full))||key(f[0].full).includes(key(z))))ok++;else{ng++;bad.push(name+"｜"+f[0].full+"｜"+g[0])}continue}}
out[c]={name,lng:x,lat:y,checked_at:"2027-01-01",relations:[{role:"operator",company:f[0].full,source_url:`https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${f[0].no}`,note:`運営：建物名が、同じ都道府県に1つだけある団体の${f[1]}と一致・未確認`}]};ex.push([has,name+"｜"+f[0].full])}
W(T,"{\n"+Object.entries(out).map(([c,v])=>JSON.stringify(c)+":"+JSON.stringify(v)).join(",\n")+"\n}\n");console.log("建物",ex.length,"会社情報なし",ex.filter(e=>!e[0]).length,"答え合わせ",ok,ng);console.log(bad.slice(0,16).join("\n"));console.log("--");console.log(ex.filter((_,i)=>i%Math.ceil(ex.length/34)===0).map(e=>e[1]).join("\n"));
