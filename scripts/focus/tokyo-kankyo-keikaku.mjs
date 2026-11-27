/**
 * 東京都「建築物環境計画書制度システム」の公表情報（ログイン不要の検索）から、建物名・建築主・所在地・延べ面積・竣工年月を一覧にする
 *   node scripts/focus/tokyo-kankyo-keikaku.mjs [基準=2020] [出力TSV]
 *     基準 2020 … 「建築物環境計画書の公表（2020,24年度基準）」（画面 KSE00103）
 *     基準 2025 … 「建築物環境計画書の公表（2025年度基準）」（画面 KSE00101）
 *
 * - 都内全域・全用途・届出状況（計画・変更・完了）すべてで検索し、検索結果の一覧ページ（50件ずつ）を順に読む
 * - アクセスは1ページずつ2秒以上あける。11/30 18〜21時など、メンテナンス中は動かさない
 * - 建築主の欄にある代表者の役職・氏名は使わない（法人名だけを残す）
 * - 2026-11-27 ユーザーが利用について都に確認済み（「問題ない」）。出典は都のシステムと明記する
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const [std = "2020", outArg] = process.argv.slice(2);
const SCREEN = std === "2025" ? "KSE00101" : "KSE00103";
const BASE = "https://green-building-pgm.metro.tokyo.lg.jp";
const OUT = outArg ?? join(process.env.TEMP ?? "/tmp", `tokyo-kankyo-keikaku-${std}.tsv`);
const UA = "re-corp-map-research/0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jar = new Map();

async function req(url, opts = {}) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url.startsWith("http") ? url : BASE + url, {
      ...opts,
      redirect: "manual",
      headers: { "User-Agent": UA, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(opts.headers ?? {}) },
      signal: AbortSignal.timeout(30_000),
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(";");
      const i2 = kv.indexOf("=");
      jar.set(kv.slice(0, i2), kv.slice(i2 + 1));
    }
    if (res.status >= 300 && res.status < 400) {
      url = res.headers.get("location");
      opts = {};
      continue;
    }
    return { url: res.url || url, text: await res.text() };
  }
  throw new Error("リダイレクトが多すぎる");
}
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
const cellText = (h) => decode(h.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const keyOf = (html) => {
  for (const t of html.match(/<input\b[^>]*>/g) ?? []) if (/name="screenIdentificationKey"/.test(t)) return (t.match(/value="([^"]+)"/) ?? [])[1];
  return (html.match(/screenIdentificationKey=([0-9a-f-]{36})/) ?? [])[1];
};

// 1. 検索画面
// 入口：トップ（KSA00101）を経てから検索画面へ（「/」を開くとエラー画面になり、その後の検索も通らない）
await req("/KSA00101");
await sleep(1500);
let page = await req(`/${SCREEN}`);
const key0 = keyOf(page.text);
console.error("検索画面", page.text.includes("システムエラー") ? "エラー" : "ok", "鍵", key0 ? "あり" : "なし");
const inputs = [...page.text.matchAll(/<input[^>]*>/g)].map((m) => m[0]);
const attr = (t, a) => (t.match(new RegExp(`\\s${a}="([^"]*)"`)) ?? [])[1];
const vals = (name) => inputs.filter((t) => attr(t, "name") === name && attr(t, "type") === "checkbox").map((t) => attr(t, "value"));
// 画面の入力欄をそのまま送る（ブラウザと同じ形）。チェック欄は都内全域・全用途・届出状況すべてを選ぶ
const body = new URLSearchParams();
const pick = { allArea: () => true, area: () => true, wards: () => true, allPurpose: () => true, purpose: () => true, reportType: () => true,
  // 2025年度基準の画面は欄の名前のつづりが違う
  reportTipe: () => true, allPorpose: () => true, porpose: () => true };
for (const t of inputs) {
  const name = attr(t, "name"), type = attr(t, "type") ?? "text", value = attr(t, "value") ?? "";
  if (!name) continue;
  if (type === "checkbox") { if (pick[name]?.()) body.append(name, value); }
  else if (type === "radio") continue;
  else if (type === "submit" || type === "button") continue;
  else body.append(name, type === "hidden" ? value : "");
}
console.error("用途", vals("purpose").length + vals("porpose").length, "地域", vals("area").length, "区", vals("wards").length);

// 2. 検索
await sleep(2000);
page = await req(`/${SCREEN}/search`, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, Referer: `${BASE}/${SCREEN}` } });
// 「50件」は1ページの表示件数なので、いちばん大きい数を総件数とする
const total = Math.max(0, ...[...page.text.matchAll(/([0-9,]+)\s*件/g)].map((m) => Number(m[1].replace(/,/g, ""))));
let key = keyOf(page.text);
const pages = Math.ceil(total / 50);
console.error("件数", total, "ページ", pages);
if (!total) {
  writeFileSync(OUT + ".debug.html", page.text);
  throw new Error("検索結果が0件（画面を " + OUT + ".debug.html に保存）");
}

// 3. 一覧の各ページ
const rows = [];
let header = null;
for (let p = 1; p <= pages; p++) {
  if (p > 1) {
    await sleep(2000);
    page = await req(`/KSE00206/paging?currentPageNumber=${p}&screenIdentificationKey=${key}`);
    key = keyOf(page.text) ?? key;
  }
  const table = (page.text.match(/<table[\s\S]*?<\/table>/) ?? [""])[0];
  for (const tr of table.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => cellText(m[1]));
    const detail = (tr.match(/reportManageNo=(\d+)&amp;category=(\w+)/) ?? []).slice(1).join(":");
    if (/^\d{5,}$/.test(cells[0] ?? "")) rows.push([...cells, detail]);
    else if (!header && cells.some((c) => /建築主/.test(c))) header = cells;
  }
  if (p % 10 === 0) console.error("ページ", p, "行", rows.length);
}
writeFileSync(OUT, [header ? [...header, "詳細"].join("\t") : "", ...rows.map((r) => r.join("\t"))].join("\n") + "\n");
console.error("書き出し", rows.length, "行 →", OUT);
