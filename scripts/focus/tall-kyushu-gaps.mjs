// 九州・沖縄の高さ50m以上（高さ不明は10階以上）で、施工・開発・所有のどれかが未確認の建物一覧
// 入力: data/focus/<県>.json（rows）と research.json  出力: data/focus/pending/tall-kyushu-gaps.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const P = ["fukuoka","saga","nagasaki","nagasaki-pref","kumamoto","oita","miyazaki","kagoshima","okinawa"];
const res = JSON.parse(readFileSync("data/focus/research.json","utf8")).buildings;
const out = []; const seen = new Set();
for (const p of P) {
  const f = `data/focus/${p}.json`; if (!existsSync(f)) { console.log("なし", p); continue; }
  for (const r of JSON.parse(readFileSync(f,"utf8")).rows ?? []) {
    if (seen.has(r.cid)) continue;
    const tall = r.height != null ? r.height >= 50 : (r.levels ?? 0) >= 10;
    if (!tall) continue;
    seen.add(r.cid);
    const have = Object.keys(r.roles ?? {});
    const rs = res[r.cid]; for (const x of rs?.relations ?? []) if (!have.includes(x.role)) have.push(x.role);
    const missing = ["general_contractor","developer","owner"].filter(k => !have.includes(k) && !(k==="owner" && have.includes("operator")));
    const unk = rs?.unknown ?? [];
    if (!missing.length) continue;
    out.push({ cid:r.cid, name:r.name, height:r.height, levels:r.levels, pref:p, lng:r.lng, lat:r.lat, missing, have, checked_unknown: unk.filter(u=>missing.includes(u)) });
  }
}
writeFileSync("data/focus/pending/tall-kyushu-gaps.json", JSON.stringify({about:"九州・沖縄の高さ50m以上（不明は10階以上）で施工・開発・所有が未確認",buildings:out},null,1));
const byP={}; for(const b of out){byP[b.pref]=(byP[b.pref]||0)+1} console.log(out.length,byP, "名前あり",out.filter(b=>b.name).length, "調査済み不明",out.filter(b=>b.checked_unknown.length).length);
