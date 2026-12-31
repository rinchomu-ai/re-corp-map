// 地方厚生局の一覧（医科・歯科・薬局の全部）→ med.json [{name,addr,org,pref}]。開設者が個人のものは残さない（数だけ数える）
import {readFileSync as R,readdirSync as D,writeFileSync as W} from "node:fs";import {unzip,sheets} from "./xlsx.mjs";
const K="../kousei/f/";const PREF="北海道 青森 岩手 宮城 秋田 山形 福島 茨城 栃木 群馬 埼玉 千葉 東京 神奈川 新潟 富山 石川 福井 山梨 長野 岐阜 静岡 愛知 三重 滋賀 京都 大阪 兵庫 奈良 和歌山 鳥取 島根 岡山 広島 山口 徳島 香川 愛媛 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄".split(" ");
const RO={hokkaido:"北海道",fukui:"福井",hyogo:"兵庫",kyoto:"京都",nara:"奈良",osaka:"大阪",shiga:"滋賀",wakayama:"和歌山",fukuoka:"福岡",saga:"佐賀",nagasaki:"長崎",kumamoto:"熊本",ooita:"大分",miyazaki:"宮崎",kagoshima:"鹿児島",okinawa:"沖縄"};
const full=p=>p==="北海道"?p:p==="東京"?"東京都":/^(大阪|京都)$/.test(p)?p+"府":p+"県";
const REP=/ (?:(?:代表)?理事長|代表理事|代表取締役|代表社員|代表者|取締役|代表|会長|理事|学長|総長|社長|院長|知事|市長|町長|村長|区長|管理者|病院事業管理者|企業長|事業管理者|支部長|清算人|執行役員|職務執行者|組合長|業務執行社員).*$/;
const GOOD=/(?:会|院|科|クリニック|診療所|会社|組合|機構|団|社|所|園|センター|連|局|堂|館|ズ|ス|ト)$/;
// 「医療法人○○会 山田 太郎」「株式会社○○ 山田 太郎」：後ろの人の名前を落とす
const NM=/^(.*(?:会|院|科|クリニック|診療所|会社|組合|機構|連|薬局|[ァ-ヶー]{3,})) [^ ]{1,4}(?: [^ ]{1,4})?$/;
const org=s=>{const t=(s??"").normalize("NFKC").replace(/\s+/g," ").trim();let u=t.replace(REP,"").replace(NM,(m,a,b)=>GOOD.test(m)?m:a).replace(/(?:代表取締役|代表理事|理事長|代表社員|取締役社長|市長|町長|村長).*$/,"").replace(/\s/g,"").replace(/\(株\)|㈱/g,"株式会社").replace(/\(有\)|㈲/g,"有限会社");
 if(/(?:法人|会社|組合|機構|赤十字社?|済生会|共済会?|連合会)/.test(u)&&u.length>=5&&u.length<=40){if(/^(?:医療|社会医療|特定医療|一般社団|公益)/.test(u)&&!GOOD.test(u)&&/[一-龥]{3,}$/.test(u.replace(/^.*(?:法人(?:社団|財団)?)/,"")))bad.push(u);else return u;return null}if(/^(?:.{2,3}[都道府県])?[^\d]{1,6}[市町村区]$/.test(u)&&/[市町村区]長/.test(t))return u;return null};
const bad=[];const out=[];let all=0;const files=[];
for(const n of D(K)){const b=R(K+n);if(n.endsWith(".xlsx"))files.push([n,b]);else for(const e of unzip(b))if(/\.xlsx$/i.test(e.name)&&!/heisetu|heisetsu|併設/i.test(e.name))files.push([n+"/"+e.name,e.data(1e9)])}
const st={};for(const[n,b]of files){const base=n.split("/").pop();let pref=PREF.find(p=>base.includes(p))??RO[Object.keys(RO).find(k=>n.includes(k))]??null;let c=0,o=0;for(const rows of sheets(b))for(const r of rows){const h=(r[1]??"").match(/^\[(.+?)[都府県]?\]$/);if(h){const p=PREF.find(p=>h[1].startsWith(p));if(p)pref=p}
 if(/^\d+$/.test((r[0]??"").trim())&&r[3]){all++;c++;const g=org(r[5]);if(!g||!pref)continue;o++;out.push({name:r[2].replace(/[\s　]+/g," ").trim(),addr:r[3].replace(/^〒[\d－-]+/,"").replace(/[\s　]+/g,""),org:g,pref:full(pref)})}}st[base.slice(-34)]=c+"→"+o}
console.log("個人名が残りそうで外した",bad.length,bad.filter((_,i)=>i%Math.ceil(bad.length/12)===0).join(" / "));W("med.json",JSON.stringify(out));console.log("全",all,"法人・自治体",out.length);console.log(JSON.stringify(st).slice(0,2600));console.log(out.filter((_,i)=>i%Math.floor(out.length/25)===0).map(x=>x.name+"|"+x.org).join(" / "));
