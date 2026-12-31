import {readFileSync as R,writeFileSync as W} from "node:fs";
function parseCsv(t){const o=[];let r=[],c="",q=false;for(let i=0;i<t.length;i++){const h=t[i];if(q){if(h==='"'){if(t[i+1]==='"'){c+='"';i++}else q=false}else c+=h}else if(h==='"')q=true;else if(h===","){r.push(c);c=""}else if(h==="\n"){r.push(c);o.push(r);r=[];c=""}else c+=h}return o}
const out=[];const rows=parseCsv(R("wam32.csv","utf8").replace(/^\ufeff/,""));const H=rows[0];const i=n=>H.indexOf(n);const seen=new Set();
for(const r of rows.slice(1)){const name=r[i("事業所の名称")],city=r[i("事業所住所（市区町村）")]??"";if(!name||!r[i("事業所緯度")])continue;const k=name+city;if(seen.has(k))continue;seen.add(k);out.push({t:"障害者支援施設",name,org:r[i("法人の名称")],pref:city.match(/^(北海道|東京都|京都府|大阪府|.{2,3}県)/)?.[1]??"",addr:city+r[i("事業所住所（番地以降）")],bld:"",lat:+r[i("事業所緯度")],lng:+r[i("事業所経度")],size:+r[i("定員")]||null,url:"https://www.wam.go.jp/content/wamnet/pcpub/top/sfkopendata/"})}
W("wam.json",JSON.stringify(out));console.log(out.length,out[5]);
