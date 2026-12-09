// 公開前の安全確認（npm run deploy:pages の最初に動く）。docs/公開前のルール.md 参照
// .env.local / .env.production が無い・必要な設定が空のまま公開すると、会員機能が「準備中」になり建物の色・高さが消える
import { existsSync, readFileSync } from "node:fs";
const need = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_NATIONAL_TILES_URL"];
const vals = {};
for (const f of [".env", ".env.local", ".env.production"]) {
  if (!existsSync(f)) continue;
  for (const l of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && m[2].replace(/^["']|["']$/g, "").trim()) vals[m[1]] = true;
  }
}
const missing = need.filter((k) => !vals[k]);
if (missing.length) {
  console.error(`公開を止めました。次の設定がありません: ${missing.join(", ")}\n.env.local と .env.production をこのフォルダに置いてから、もう一度行ってください（docs/公開前のルール.md）。`);
  process.exit(1);
}
console.log("公開前の設定確認: OK");
