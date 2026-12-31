// med-points1〜3.json と name-med.json → data/focus/tenants/{name-med,med-tenants}.json
import {readFileSync as R,writeFileSync as W} from "node:fs";const J=f=>JSON.parse(R(f,"utf8"));const T="../../re-corp-map/data/focus/tenants/";
const line=o=>"{\n"+Object.entries(o).map(([c,v])=>JSON.stringify(c)+":"+JSON.stringify(v)).join(",\n")+"\n}\n";
const nm=J("name-med.json");W(T+"name-med.json",line(nm));
const N=s=>s.normalize("NFKC").toLowerCase().replace(/[\s・･.,\-‐－―ー'’&()]/g,"").replace(/ヶ/g,"ケ");const URL="https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html";
const done=new Set(Object.values(nm).map(v=>v.relations[0].note.match(/ネットの「(.*?)」/)[1]+"|"+v.relations[0].company));
const out={};const st={ビル名一致:0,"3階以上":0};
for(const i of [1,2,3])for(const[c,x]of Object.entries(J(`med-points${i}.json`))){for(const[n,o,k,b]of x.items){if(done.has(n+"|"+o))continue;const q=x.name?N(x.name):"";const hit=b&&b.length>=4&&q.length>=4&&(q.includes(b)||b.includes(q));const ok=hit||(x.lv>=3&&(!x.name||!b||hit));if(!ok)continue;const e=(out[c]??={name:x.name??"",lng:x.lng,lat:x.lat,relations:[]});if(e.relations.some(r=>r.company===o))continue;e.relations.push({role:"operator",company:o,source_url:URL,note:`入居（支店・店舗）：${n}（${k}。開設者は地方厚生局の一覧、2026年12月）。${hit?"住所のビル名と建物名が一致":"医療情報ネットの座標がこの建物の中。未確認"}`});st[hit?"ビル名一致":"3階以上"]++}}
W(T+"med-tenants.json",line(out));const H=J("../../re-corp-map/public/data/hints/index.json").buildings;console.log(st,"建物",Object.keys(out).length,"新しい建物",Object.keys(out).filter(c=>!H[c]).length,"名前で",Object.keys(nm).length);
