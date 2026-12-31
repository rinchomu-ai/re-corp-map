// 住居番号の座標（geo-abr.json）が付いた園を、public-list-match.ts の形（kokom.json）にする
import {readFileSync as R,writeFileSync as W} from "node:fs";const J=f=>JSON.parse(R(f,"utf8"));const K=J("koko.json"),G=J("geo-abr.json");
const src=R("koko-match.mjs","utf8");const ORG=new Function("x",src.match(/const ORG=x=>\{([\s\S]*?)\};\nconst cnt/)[1]);
const key=x=>{let a=x.addr.normalize("NFKC").replace(/\s+/g,"").replace(/[（(].*?[)）]/g,"").split(/[、,]/)[0];return(a.startsWith(x.pref)?a:x.pref+a).slice(0,60)};
const out=[],pub=[];const c={};const inc=k=>c[k]=(c[k]??0)+1;for(const x of K){if(x.bld){inc("ビルの中");continue}if(/家庭的保育|居宅訪問/.test(x.type)){inc("家庭的");continue}if(/階|[0-9０-９][FＦ]|号室|ビル|マンション/.test(x.addr)){inc("住所に階・ビル名");continue}const o=ORG(x);if(!o){inc("個人・不明");continue}const addr=x.addr.replace(/\s/g,"").includes(x.city)?x.addr:x.city+x.addr;const g=G[key({pref:x.pref,addr})]?.[0];if(!g){inc("座標なし");continue}
const it={t:"保育園・幼稚園",name:x.name,org:o.org??o.pub,pub:!!o.pub,pref:x.pref,addr,url:"https://www.wam.go.jp/kokodesearch/ANN010100E00.do",bld:"",lng:g[1],lat:g[2]};out.push(it);inc(o.pub?"自治体":"法人")}
W("kokom.json",JSON.stringify(out));console.log(c,out.length);
