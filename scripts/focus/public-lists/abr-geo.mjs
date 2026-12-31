// 住所 → 座標を、手元のアドレス・ベース・レジストリ（住居マスター位置参照）だけで求める。通信なし
//   PART=1/3 node abr-geo.mjs <入力.json [{pref,addr}]>[,<入力2>…] <保存先.json>
// 出力は geo.mjs と同じ形 {住所: [["…号", 経度, 緯度]]}。住居番号まで一致したものだけ
import {readFileSync as R,writeFileSync as W,existsSync as X} from "node:fs";import {unzip} from "./xlsx.mjs";
const PREF="北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
const[inp,out]=process.argv.slice(2);const[pi,pn]=(process.env.PART??"1/1").split("/").map(Number);
export const key=x=>{let a=x.addr.normalize("NFKC").replace(/\s+/g,"").replace(/[（(].*?[)）]/g,"").split(/[、,]/)[0];const p=x.pref??"";return(a.startsWith(p)?a:p+a).slice(0,60)};
const KD={一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};const kan=s=>{if(/^\d+$/.test(s))return s;let n=0;const m=s.match(/^(.)?十(.)?$/);if(m)n=(m[1]?KD[m[1]]:1)*10+(m[2]?KD[m[2]]:0);else n=KD[s]??0;return n?String(n):s};
const nt=s=>s.normalize("NFKC").replace(/\s/g,"").replace(/([一二三四五六七八九十]+|\d+)丁目/g,(_,d)=>kan(d)+"-").replace(/大字|(?<=[市区町村])字/g,"").replace(/[ヶケがガ]/g,"ケ").replace(/[之ノ]/g,"の").replace(/[龍]/g,"竜").replace(/[澤]/g,"沢").replace(/[濱濵]/g,"浜").replace(/[曾]/g,"曽").replace(/[藪]/g,"薮");
/** 候補の鍵（確かな順） */
const cand=(p,a)=>{let s=nt(a.slice(p.length)).replace(/[‐‑‒–—―−ー－\-](?=\d)/g,"-").replace(/番地?の?|の(?=\d)/g,"-").replace(/(\d)号.*$/,"$1").replace(/-+/g,"-");const m=s.match(/^(.*?[^\d-])(\d+(?:-\d+){1,3})(?![\d])/);if(!m)return[];const bases=[m[1],m[1].replace(/^[^市区]{1,5}?郡/,"")];const n=m[2].split("-");const o=[];for(const b of new Set(bases))for(let k=n.length;k>=2;k--)o.push(b+n.slice(0,k).join("-"));return o};
function*lines(b){const S=1<<26;let i=0;while(i<b.length){let e=Math.min(i+S,b.length);if(e<b.length)e=b.lastIndexOf(10,e)+1;yield*b.toString("utf8",i,e).split("\n");i=e}}
const need=new Map();for(const f of inp.split(","))for(const x of JSON.parse(R(f,"utf8"))){const k=key(x);const p=PREF.find(p=>k.startsWith(p));if(p)(need.get(p)??need.set(p,new Set()).get(p)).add(k)}
const res={};const st={};for(const[i,p]of PREF.entries()){if(i%pn!==pi-1||!need.has(p))continue;const n=String(i+1).padStart(2,"0");const f1=`abr/mt_rsdtdsp_rsdt-${n}.zip`,f2=`abr/mt_rsdtdsp_rsdt_pos-${n}.zip`;if(!X(f1)||!X(f2)){st[p]="未取得";continue}
 const C=new Map([...need.get(p)].map(k=>[k,cand(p,k)]));const want=new Set([...C.values()].flat());const id=new Map();
 for(const l of lines(unzip(R(f1))[0].data(1.5e9))){const c=l.split(",");if(c.length<14||c[0]==="lg_code")continue;const t=nt(c[5]+c[6]+c[7]+c[8]+c[9])+c[11]+"-"+c[12]+(c[13]?"-"+c[13]:"");if(want.has(t)&&c[12])id.set(c.slice(0,5).join(),t)}
 const pos=new Map();for(const l of lines(unzip(R(f2))[0].data(1.5e9))){const k5=l.split(",",9);const t=id.get(k5.slice(0,5).join());if(!t||!k5[7])continue;const q=[+k5[7],+k5[8]];if(!pos.has(t))pos.set(t,[q]);else pos.get(t).push(q)}
 let h=0;for(const[k,cs]of C){const t=cs.find(t=>pos.has(t));if(!t)continue;const v=pos.get(t);if(v.some(q=>Math.hypot((q[0]-v[0][0])*91e3,(q[1]-v[0][1])*111e3)>15))continue;res[k]=[[p+t+"号",...v[0]]];h++}st[p]=`${h}/${C.size}`}
W(out,JSON.stringify(res));console.log(JSON.stringify(st));
