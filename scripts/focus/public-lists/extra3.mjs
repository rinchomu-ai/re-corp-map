// 3回目の自治体の一覧（浜松市・新宿区・中野区・札幌市：座標か住居番号＋延床面積）→ extra3.json
import {readFileSync as R,writeFileSync as W} from "node:fs";import {execFileSync} from "node:child_process";
const J=f=>JSON.parse(R(f,"utf8"));const nn=s=>s.normalize("NFKC").replace(/\s/g,"");const num=s=>+String(s??"").replace(/,/g,"")||null;const out=[];
const NG=/倉庫|便所|トイレ|ポンプ|物置|駐輪|車庫|公園|広場|運動場|墓|橋|跡$|用地|備蓄|無線|放課後|児童会$|学童|投票|相談|包括支援|出張所内|借上/;
const add=o=>{if(o.name.length<3||NG.test(o.name))return;out.push({t:/[市区町村都道府県]営住宅|団地/.test(o.name)?"公営住宅":"公共施設",bld:"",size:null,...o})};
for(const r of J("g/浜松市_建物.json").slice(1)){if(!+r[9])continue;const a=num(r[14]);if(a&&a<150)continue;add({name:nn(r[2]),bld:nn(r[7]??""),org:"浜松市",pref:"静岡県",addr:r[8],lng:+r[9],lat:+r[10],area:a,floors:num(r[15]),title:"浜松市公共施設情報（建物）",url:"https://static.hamamatsu.odpf.net/opendata/v01/tatemono_hamamatsu/tatemono_hamamatsu.xlsx"})}
for(const r of J("g/新宿区_公共施設.json").slice(1)){if(!+r[18]||r[17]||/内$|階/.test(r[12]))continue;add({name:nn(r[3]),org:"新宿区",pref:"東京都",addr:r[12],lat:+r[18],lng:+r[19],title:"新宿区の公共施設一覧",url:"https://www.city.shinjuku.lg.jp/content/000399965.csv"})}
const N=new Map();for(const r of J("g/中野区_固定資産台帳_事業用資産_建物等_資産別.json").slice(1)){if(!+r[12]||!r[1])continue;const k=nn(r[1]);const z=N.get(k)??{r,a:0};if(r[4]==="建物"&&/平方メートル|㎡/.test(r[6]))z.a+=num(r[5])??0;N.set(k,z)}
for(const[k,z]of N)if(z.a>=150)add({name:k,org:"中野区",pref:"東京都",addr:"東京都中野区"+z.r[3],lng:+z.r[12],lat:+z.r[13],area:Math.round(z.a),title:"中野区 固定資産台帳（建物等）",url:"https://www2.wagmap.jp/nakanodatamap/nakanodatamap/opendatafile/map_22/CSV/opendata_5000505.csv"});
const S=J("g/札幌市_札幌市公共施設一覧.json"),i=S.findIndex(r=>r.some(c=>/施設名称/.test(c)));const sp=[];
for(const r of S.slice(i+1)){const a=num(r[21]);if(!a||a<150||r[19]!=="-"||(r[16]==="有"&&r[17]!=="-"&&nn(r[17])!==nn(r[1])))continue;sp.push({pref:"北海道",addr:r[2],name:nn(r[1]),org:"札幌市",area:a,floors:num(r[23]),title:"札幌市公共施設一覧",url:"https://ckan.pf-sapporo.jp/dataset/18355704-3066-44eb-b120-aeb0e81fe0e2"})}
W("geo-in9.json",JSON.stringify(sp));console.log(execFileSync("node",["abr-geo.mjs","geo-in9.json","geo-sp.json"],{encoding:"utf8"}).trim());
const g=J("geo-sp.json");const key=x=>{let a=x.addr.normalize("NFKC").replace(/\s+/g,"").replace(/[（(].*?[)）]/g,"").split(/[、,]/)[0];return(a.startsWith(x.pref)?a:x.pref+a).slice(0,60)};let h=0;const cnt={};sp.forEach(x=>cnt[key(x)]=(cnt[key(x)]??0)+1);
for(const x of sp){const q=g[key(x)]?.[0];if(!q)continue;h++;add({...x,lng:q[1],lat:q[2],glv:"号",dup:cnt[key(x)]>1})}
const c={};out.forEach(x=>c[x.org]=(c[x.org]??0)+1);console.log(c,"札幌",sp.length,"座標",h);W("extra3.json",JSON.stringify(out));
