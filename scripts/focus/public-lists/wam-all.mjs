// 障害福祉サービス等情報公表システムのオープンデータ（グループホーム33は利用者の住まいなので取らない）→ wamall/<番号>.csv
import {unzip} from "./xlsx.mjs";import {writeFileSync as W,existsSync as X} from "node:fs";
for(const c of process.argv.slice(2)){if(X(`wamall/${c}.csv`))continue;const r=await fetch(`https://www.wam.go.jp/content/files/pcpub/top/sfkopendata/202609/sfkopendata_202609_${c}.zip`,{signal:AbortSignal.timeout(60000),headers:{"User-Agent":"re-corp-map-ingest/0.1"}});if(!r.ok){console.log(c,r.status);continue}
for(const e of unzip(Buffer.from(await r.arrayBuffer()))){const d=e.data();let s=new TextDecoder("utf-8").decode(d);if(!s.slice(0,2000).includes("法人の名称"))s=new TextDecoder("shift_jis").decode(d);W(`wamall/${c}.csv`,s);console.log(c,s.split("\n").length)}await new Promise(r=>setTimeout(r,1000))}
