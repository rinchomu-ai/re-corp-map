/**
 * 生成済み公開データの整合性チェック（npm run data:all の後に意味を持つ）
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PublicBundle } from "../src/domain/types";

const load = (p: string) => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as PublicBundle) : null);
const real = load("public/data/real/bundle.json");
const demo = load("public/data/demo/bundle.json");

describe.skipIf(!real || !demo)("公開データ", () => {
  it("実データに架空レコードが混入していない", () => {
    for (const x of [...real!.buildings, ...real!.companies, ...real!.relationships, ...real!.evidence])
      expect((x as { is_fictional?: boolean }).is_fictional).not.toBe(true);
  });

  it("実データの公開関係はすべて verified・レビュー済み・出典付き", () => {
    const ev = new Map(real!.evidence.map((e) => [e.source_id, e]));
    for (const r of real!.relationships) {
      expect(r.verification_status).toBe("verified");
      expect(r.reviewed_by).toBeTruthy();
      expect(r.source_ids.length).toBeGreaterThan(0);
      for (const s of r.source_ids) expect(ev.get(s)?.accessed_at).toBeTruthy();
    }
  });

  it("デモデータはすべて架空フラグ付きで、名称に（架空）を含む", () => {
    for (const x of [...demo!.buildings, ...demo!.companies]) {
      expect(x.is_fictional).toBe(true);
      expect(x.name).toContain("架空");
    }
    for (const r of demo!.relationships) expect(r.is_fictional).toBe(true);
  });

  it("デモの未レビュー関係は公開バンドルに含まれない", () => {
    expect(demo!.relationships.every((r) => r.verification_status === "verified")).toBe(true);
    expect(demo!.stats.withheld_relationship_count).toBeGreaterThan(0);
  });
});
