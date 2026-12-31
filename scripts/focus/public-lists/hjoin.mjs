import {readFileSync as R,writeFileSync as W} from "node:fs";import {unzip} from "./xlsx.mjs";
function parseCsv(t){const o=[];let r=[],c="",q=false;for(let i=0;i<t.length;i++){const h=t[i];if(q){if(h==='"'){if(t[i+1]==='"'){c+='"';i++}else q=false}else c+=h}else if(h==='"')q=true;else if(h===","){r.push(c);c=""}else if(h==="\n"){r.push(c);o.push(r);r=[];c=""}else c+=h}return o}
const rows=parseCsv(unzip(R("iryo.zip"))[0].data().toString("utf8").replace(/^\ufeff/,"")).slice(1);
const LG=/独立行政法人|地方独立行政法人|国立大学法人|公立大学法人|学校法人|社会福祉法人|公益財団法人|一般財団法人|公益社団法人|一般社団法人|宗教法人|社会医療法人|特定医療法人|医療法人|財団|社団/g;
const n=s=>s.normalize("NFKC").replace(/[\s・･\-‐－ー—()（）「」]/g,"").replace(/髙/g,"高").replace(/﨑/g,"崎");const ad=s=>(n(s).match(/\d+/g)??[]).slice(0,3).join("-");const tail=s=>n(s.normalize("NFKC").trim().split(/\s+/).at(-1));
const PC="北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const by={};for(const r of rows){(by[PC[+r[7]-1]]??=[]).push({name:r[1],a:r[9],lat:+r[10],lng:+r[11]})}
const H=JSON.parse(R("hosp2.json","utf8"));let ok=0;for(const x of H){const L=by[x.pref]??[];const N=n(x.name),T=tail(x.name),core=n(x.name.replace(LG,""));let c=L.filter(y=>n(y.name)===N);if(c.length!==1)c=L.filter(y=>{const m=n(y.name);return(m===N||m.endsWith(T)&&T.length>=4||n(y.name.replace(LG,""))===core)&&ad(y.a)!==""&&ad(y.a).split("-").slice(0,2).join()===ad(x.addr).split("-").slice(0,2).join()});if(c.length>=1&&c[0].lat){x.lat=c[0].lat;x.lng=c[0].lng;ok++}}
W("hosp3.json",JSON.stringify(H));console.log("病院",H.length,"座標が付いた",ok);
