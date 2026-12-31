// 旅館業の台帳（2回目）と札幌市・浜松市の有料老人ホームなど：営業者が法人のものだけ → extra4.json
import {readFileSync as R,writeFileSync as W} from "node:fs";import {execFileSync} from "node:child_process";
const J=f=>JSON.parse(R(f,"utf8"));const U=J("glist3.json");const n=s=>String(s??"").normalize("NFKC").replace(/\s+/g," ").trim();
const LG=[[/^\(株\)|\(株\)$/,"株式会社"],[/^\(有\)|\(有\)$/,"有限会社"],[/^\(同\)|\(同\)$/,"合同会社"],[/^\(福\)/,"社会福祉法人"],[/^\(医\)/,"医療法人"]];
const org=s=>{s=n(s).replace(/㈱/g,"(株)").replace(/㈲/g,"(有)");for(const[a,b]of LG)s=s.replace(a,b);s=s.replace(/\s*(代表取締役|代表社員|代表者|取締役|職務執行者).*$/,"").trim();return/(株式|有限|合同|合資|合名)会社|法人|組合|公社|機構|協会/.test(s)?s:""};
const out=[],c={};const add=(k,o)=>{const z=c[k]??={行:0,法人:0};if(!o.label&&o.t)o.label=k.split(" ")[0]+"の"+o.t+"一覧の設置者・事業者";z.行++;o.org=org(o.org);if(!o.org||!o.name)return;z.法人++;out.push({t:"旅館",bld:"",size:null,...o})};
for(const w of ["千代田区","江東区","豊島区","大田区","荒川区","葛飾区","板橋区"]){const r=J(`g/旅館_${w}.json`),H=r[0].map(n),i=q=>H.findIndex(h=>h.startsWith(q));
 for(const x of r.slice(1))add(w,{name:n(x[i("名称")]),org:x[i("営業者氏名")],pref:"東京都",addr:n(x[i("所在地_連結表記")]).startsWith("東京都")?n(x[i("所在地_連結表記")]):"東京都"+(n(x[i("所在地_連結表記")]).startsWith(w)?"":w)+n(x[i("所在地_連結表記")]),bld:n(x[i("建物名等")]),lat:+x[i("緯度")]||null,lng:+x[i("経度")]||null,size:+x[H.findIndex(h=>/客室数/.test(h))]||null,url:U["旅館_"+w]})}
for(const x of J("g/旅館_保健福祉部（保健所）.json").slice(1))add("宇都宮市",{name:n(x[1]),org:x[4],pref:"栃木県",addr:n(x[2]).replace(/^(?!栃木県)/,"栃木県"),size:+x[11]||null,url:U["旅館_保健福祉部（保健所）"]});
for(const x of J("g/札幌_旅館（ホテル.json").slice(1))add("札幌市",{name:n(x[1]),org:x[6],pref:"北海道",addr:"北海道"+n(x[3]),bld:n(x[4]),size:+x[10]||null,url:U["札幌_旅館（ホテル"]});
for(const x of J("g/札幌市_有料老人ホーム一.json").slice(1))add("札幌市 有老",{t:"有料老人ホーム",name:n(x[2]),org:x[9],pref:"北海道",addr:"北海道札幌市"+n(x[5]),size:+x[3]||null,url:U["札幌市_有料老人ホーム一"]});
for(const x of J("g/静岡県_有料老人ホーム施.json").slice(1))add("浜松市 有老",{t:"有料老人ホーム",name:n(x[4]),org:x[6],pref:"静岡県",addr:"静岡県"+n(x[9]).replace(/^静岡県/,""),lat:+x[11],lng:+x[12],size:+x[7]||null,url:U["静岡県_有料老人ホーム施"]});
for(const x of J("g/静岡県_サービス付き高齢.json").slice(1))add("浜松市 サ高住",{t:"サービス付き高齢者向け住宅",name:n(x[3]),org:x[7],pref:"静岡県",addr:n(x[4]),lat:+x[5],lng:+x[6],size:null,url:U["静岡県_サービス付き高齢"]});
for(const x of J("g/札幌_興行場（映画.json").slice(1))add("札幌市 興行場",{t:"興行場",name:n(x[1]),org:x[6],pref:"北海道",addr:"北海道"+n(x[3]),bld:n(x[4]),url:U["札幌_興行場（映画"]});
console.table(c);const need=out.filter(x=>!x.lat);W("geo-in10.json",JSON.stringify(need));console.log(execFileSync("node",["abr-geo.mjs","geo-in10.json","geo-e4.json"],{encoding:"utf8"}).trim());
const g=J("geo-e4.json");const key=x=>{let a=x.addr.normalize("NFKC").replace(/\s+/g,"").replace(/[（(].*?[)）]/g,"").split(/[、,]/)[0];return(a.startsWith(x.pref)?a:x.pref+a).slice(0,60)};let h=0;for(const x of need){const q=g[key(x)]?.[0];if(q){h++;x.lng=q[1];x.lat=q[2];x.glv="号"}}console.log("座標なし",need.length,"→ついた",h);W("extra4.json",JSON.stringify(out.filter(x=>x.lat&&!(x.t==="旅館"&&((x.size??0)<10||/号室|\d{3}$|,|-\d$/.test(x.bld)||/-\d{3}$/.test(x.addr))))));W("extra4-nogeo.json",JSON.stringify(out.filter(x=>!x.lat)));
