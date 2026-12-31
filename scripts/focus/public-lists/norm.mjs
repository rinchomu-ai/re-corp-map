import {readFileSync as R,writeFileSync as W,readdirSync as D} from "node:fs";
const meta=JSON.parse(R("ryokan-meta.json","utf8"));const PREF={福岡市:"福岡県",三重県:"三重県",静岡市:"静岡県",大津市:"滋賀県",四日市市:"三重県",寝屋川市:"大阪府",大阪市:"大阪府",大分県:"大分県",北九州市:"福岡県",熊本県:"熊本県",長崎市:"長崎県",静岡県:"静岡県",富山県:"富山県",岐阜県:"岐阜県"};
const CORP=/会社|法人|組合|機構|公社|協会|財団|社団|\(株\)|\(有\)|\(同\)|㈱|㈲|連合会|市$|町$|村$|県$/;
const pick=(h,res)=>{for(const re of res){const i=h.findIndex(c=>re.test(c));if(i>=0)return i}return -1};
const out=[];const stat={};
for(const f of D("f")){const k=f.replace(".json","");const rows=JSON.parse(R("f/"+f,"utf8"));const hi=rows.findIndex(r=>r.filter(c=>/名称|施設名|屋号|所在|氏名|営業者|申請者|所有|届出者/.test(c)).length>=2);if(hi<0)continue;const h=rows[hi].map(c=>c.replace(/\s/g,""));
 const city=k.split("_")[0];const tk=/特建/.test(k);
 const iN=pick(h,[/^名称$/,/^施設_?名称$/,/施設屋号|営業所屋号/]),iA=pick(h,[/^所在地_連結表記$/,/^施設_?所在地$/,/施設住所|営業所住所/]),iO=pick(h,[/申請者法人名|法人営業者名称|氏名\(法人\)|^法人名$/,/^営業者(氏名|名)(（名称）)?$/,/^開設者(氏名|名（法人名）)$/,/^申請者_?氏名$/,/^届出者名$/]),iK=pick(h,[/^営業形態$/,/^旅館業の種別$/,/^営業の種(類|別)別?$/,/^(業種|種別|業務種別|業種名称|営業種別)$/]),iB=pick(h,[/^建物名等\(方書\)$/,/^施設ビル名$/,/施設_?方書|^方書$/]),iY=pick(h,[/^緯度$/,/施設_所在地_緯度/]),iX=pick(h,[/^経度$/,/施設_所在地_経度/]),iR=pick(h,[/客室数/]),iS=pick(h,[/延面積/]);
 const s=stat[k]={行:rows.length-hi-1,法人:0,個人等:0,簡易:0};if(iN<0||iA<0||iO<0){s.列なし=[iN,iA,iO].join();continue}
 for(const r of rows.slice(hi+1)){const g=i=>i<0?"":(r[i]??"").normalize("NFKC").replace(/\s+/g," ").trim();const name=g(iN),addr=g(iA).replace(/ /g,"");let op=g(iO);if(!name||!addr)continue;const kind=g(iK);if(!tk&&/簡易|下宿/.test(kind)&&!/ホテル/.test(kind)){s.簡易++;continue}
  if(!CORP.test(op)){s.個人等++;continue}
  op=op.replace(/\(株\)|㈱/g,"株式会社").replace(/\(有\)|㈲/g,"有限会社").replace(/\(同\)/g,"合同会社").replace(/ (代表取締役|代表社員|取締役|代表理事|理事長|支配人|代表者).*$/,"").replace(/(株式会社|有限会社|合同会社) /g,"$1").replace(/ (株式会社|有限会社|合同会社)/g,"$1");
  if(op.length>40||/代表取締役|支配人/.test(op)){s.個人等++;continue}
  s.法人++;const p=PREF[city]??"東京都";const cityless=/市$|区$/.test(city)&&!addr.includes(city);out.push({k,pref:p,addr:(addr.startsWith(p)?"":cityless?city:"")+addr,name,op,bld:g(iB),lat:+g(iY)||null,lng:+g(iX)||null,rooms:+g(iR)||null,kind,m2:+g(iS)||null,url:meta[k].url,t:tk?"特建":"旅館"})}}
console.table(stat);W("hotel.json",JSON.stringify(out));console.log(out.length,"座標あり",out.filter(x=>x.lat).length);for(const x of out.filter((_,i)=>i%Math.floor(out.length/36)===0))console.log([x.k,x.name,x.addr,x.bld,x.op,x.kind,x.rooms].join(" | "));
W("geo-in2.json",JSON.stringify(out.map(x=>({pref:x.pref,addr:x.addr}))));
