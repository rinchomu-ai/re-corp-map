// 法人番号ごとに、法人の種類まで入った名前を選んで、省略された名前を直す（kaigo.json・wam.json）
import {readFileSync as R,writeFileSync as W} from "node:fs";
import {createRequire} from "node:module";
const FORM=/法人|会社|機構|連合会|赤十字|組合|連合$|企業団|公社|(?:市|町|村|区|県|都|府|道)$|社会福祉協議会$|社会福祉事業団$/;
const t=s=>s.normalize("NFKC").replace(/社会福祉法;人/,"社会福祉法人").replace(/\(社福\)/,"社会福祉法人").replace(/^\(医\)/,"医療法人").replace(/\(株\)/,"株式会社").replace(/\(有\)/,"有限会社").replace(/^(?:\S )+\S$/,m=>m.replace(/ /g,"")).replace(/^((?:\S ){4,}.*)$/,m=>m.replace(/ /g,"")).replace(/\s+/g," ").trim().replace(/ ?(?:代表役員|代表取締役|代表社員|代表理事|理事長|支部長).*$/,"");
const K=JSON.parse(R("kaigo.json","utf8"));const lines=R("wam32.csv","utf8");const M=JSON.parse(R("wam.json","utf8"));
const by=new Map();for(const x of K){const n=t(x.org);if(x.no&&FORM.test(n)){const m=by.get(x.no)??by.set(x.no,new Map()).get(x.no);m.set(n,(m.get(n)??0)+1)}}
let fix=0,drop=0;const ng=[];for(const x of [...K,...M]){let n=t(x.org);if(!FORM.test(n)){const m=x.no&&by.get(x.no);if(m){n=[...m].sort((a,b)=>b[1]-a[1])[0][0];fix++}else{ng.push(n);n="";drop++}}x.org=n}
W("kaigo.json",JSON.stringify(K.filter(x=>x.org)));W("wam.json",JSON.stringify(M.filter(x=>x.org)));console.log("直した",fix,"外した",drop,[...new Set(ng)].slice(0,30).join(" / "));
