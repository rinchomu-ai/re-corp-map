import {readFileSync as R,readdirSync as D,writeFileSync as W} from "node:fs";import {unzip,sheets} from "./xlsx.mjs";
const K="../kousei/f/";const PREF="北海道 青森 岩手 宮城 秋田 山形 福島 茨城 栃木 群馬 埼玉 千葉 東京 神奈川 新潟 富山 石川 福井 山梨 長野 岐阜 静岡 愛知 三重 滋賀 京都 大阪 兵庫 奈良 和歌山 鳥取 島根 岡山 広島 山口 徳島 香川 愛媛 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄".split(" ");
const full=p=>p==="北海道"?p:p==="東京"?"東京都":/^(大阪|京都)$/.test(p)?p+"府":p+"県";
const ORG=/法人|組合|会社|機構|連合会|赤十字|済生会|国$|厚生労働省|防衛|[都道府県市区町村]$|[都道府県市区町村]長|知事|広域|企業団|協会|共済|大学|公社|財団|社団|学園|センター|管理者/;
const REP=/[\s　]*(?:(?:代表)?理事長|代表理事|代表取締役|代表社員|代表者|会長|理事|学長|総長|社長|院長|知事|[^\s　]*長|管理者|病院事業管理者|企業長|事業管理者|支部長|清算人)[\s　].*$/;
function org(s){let t=(s??"").replace(/[\s　]+/g," ").trim();if(!t)return null;let u=t.replace(REP,"").trim();u=u.replace(/ (?:理事長|代表|会長)$/,"").replace(/(医療法人|社団|財団|社会医療法人|学校法人|社会福祉法人|会|法人) /g,"$1").replace(/[ 　]/g,"");if(!ORG.test(u)||u.length<3)return null;return u}
const out=[];const files=[];
for(const n of D(K)){if(/_shika|yakkyoku|509061|509063|509065/.test(n))continue;const b=R(K+n);if(n.endsWith(".xlsx"))files.push([n,b]);else for(const e of unzip(b))if(/\.xlsx$/i.test(e.name)&&!/shika|歯科|yakkyoku|薬局|heisetu/i.test(e.name))files.push([e.name,e.data()])}
for(const [n,b] of files){let pref=PREF.find(p=>n.includes(p))??(n.includes("hokkaido")?"北海道":null);for(const rows of sheets(b)){let cur=null;for(const r of rows){const h=(r[1]??"").match(/^\[(.+?)[都府県]?\]$/);if(h){const p=PREF.find(p=>h[1].startsWith(p));if(p)pref=p}
 if(/^\d+$/.test((r[0]??"").trim())&&r[3]){cur={name:r[2].replace(/[\s　]+/g," ").trim(),addr:r[3].replace(/^〒[\d－-]+/,"").replace(/[\s　]+/g,""),est:r[5]??"",kind:r[9]??"",beds:0,pref:pref?full(pref):null};out.push(cur)}
 if(cur&&(r[9]??"").includes("病院"))cur.kind="病院";const m=(r[8]??"").replace(/[\s　]/g,"").match(/^(一般|療養|精神|結核|感染|一般（.*?）)(\d+)$/);if(cur&&m)cur.beds+=+m[2]}}}
const hos=out.filter(x=>x.kind!=="病院"&&x.beds>0);for(const h of hos)h.org=org(h.est);
W("clinic.json",JSON.stringify(hos));console.log("全",out.length,"有床",hos.length,"県不明",hos.filter(h=>!h.pref).length,"法人の開設者",hos.filter(h=>h.org).length);const c={};for(const h of hos)c[h.pref]=(c[h.pref]??0)+1;console.log(Object.keys(c).length+"都道府県");
const rnd=(a,n)=>a.filter((_,i)=>i%Math.max(1,Math.floor(a.length/n))===0).slice(0,n);for(const h of rnd(hos.filter(h=>h.org),32))console.log(h.name,"|",h.addr,"|",h.org,"|",h.beds);console.log("--個人・不明として外した例");for(const h of rnd(hos.filter(h=>!h.org),12))console.log(h.est.replace(/[\s　]+.*$/,"").slice(0,12));
