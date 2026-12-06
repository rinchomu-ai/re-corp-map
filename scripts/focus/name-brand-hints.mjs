// 建物名に明示された不動産・商業施設ブランドから、ブランド事業者候補を推定する。
// この結果は物件個別の所有者・発注者・運営会社を確認したものではない。
// ブランド → 会社の表は data/curated/brands.json（2026-12-06 からこの表だけを使う。scripts/lib/brands.ts・画面のブランド一覧も同じ表）
import FILE from "../../data/curated/brands.json" with { type: "json" };
const rules = FILE.brands.map((b) => [b.inside ? new RegExp(`(?:${b.pattern})|(?:${b.inside})`, b.flags ?? "") : new RegExp(b.pattern, b.flags ?? ""), b.company, b.name, b.source ?? "", b.area?.map((a) => FILE.areas[a]) ?? null, b.role, b.category]);

/** lng・lat を渡すと、範囲の決まりがあるブランドは範囲の中の建物だけに当てる（渡さないときは範囲を見ない） */
export function inferBrandCompany(title = "", lng, lat) {
  const normalized = String(title).normalize("NFKC").trim();
  for (const [pattern, company, brand, basisUrl, area, role, category] of rules) {
    if (area && lng != null && lat != null && !area.some(([w, s, e, n]) => lng >= w && lng <= e && lat >= s && lat <= n)) continue;
    const match = normalized.match(pattern);
    if (match) return { company, brand, basisUrl, role, category };
  }
  return { company: "", brand: "", basisUrl: "", role: "", category: "" };
}
