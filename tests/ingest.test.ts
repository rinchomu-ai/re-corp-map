import { describe, expect, it } from "vitest";
import { assembleRings, osmAddress, osmElementToCandidate, parseMeters } from "../scripts/ingest/adapters/osm-overpass";
import { detectDuplicates, diffCandidates, type BuildingCandidate } from "../scripts/lib/candidate";

const sq = (x: number, y: number, d = 0.0002) => [
  { lon: x, lat: y },
  { lon: x + d, lat: y },
  { lon: x + d, lat: y + d },
  { lon: x, lat: y + d },
  { lon: x, lat: y },
];

function cand(id: number, x: number, y: number, tags: Record<string, string> = {}): BuildingCandidate {
  const c = osmElementToCandidate({ type: "way", id, tags: { building: "yes", ...tags }, geometry: sq(x, y) }, "v1", "2026-11-04T00:00:00Z");
  if ("error" in c) throw new Error(c.error);
  return c;
}

describe("OSMアダプター", () => {
  it("ウェイを建物候補に正規化し、ソース情報・ライセンスを保持", () => {
    const c = cand(42, 139.7, 35.66, { name: "テストビル", height: "45.5 m", "building:levels": "12" });
    expect(c.candidate_id).toBe("osm:way/42");
    expect(c.source_version_or_date).toBe("v1");
    expect(c.license_reference).toBe("osm");
    expect(c.height_m).toBe(45.5);
    expect(c.levels).toBe(12);
    expect(c.coverage_status).toBe("building_candidate");
  });

  it("不正な高さは採用しない（推測しない）", () => {
    expect(parseMeters("約50m")).toBeNull();
    expect(parseMeters("30")).toBe(30);
  });

  it("断片的な住所は表示しない", () => {
    expect(osmAddress({ "addr:housenumber": "12" })).toBeNull();
    expect(osmAddress({ "addr:city": "渋谷区", "addr:quarter": "渋谷", "addr:housenumber": "12" })).toBe("渋谷区 渋谷 12");
  });

  it("閉じていないウェイはエラーとして記録", () => {
    const r = osmElementToCandidate({ type: "way", id: 1, geometry: sq(0, 0).slice(0, 4) }, "v", "t");
    expect("error" in r).toBe(true);
  });

  it("分割されたマルチポリゴン外周を連結", () => {
    const { rings, unclosed } = assembleRings([
      [[0, 0], [1, 0], [1, 1]],
      [[0, 0], [0, 1], [1, 1]],
    ]);
    expect(unclosed).toBe(0);
    expect(rings).toHaveLength(1);
  });
});

describe("差分更新・重複候補", () => {
  it("追加・削除・変更を検出", () => {
    const a = cand(1, 139.7, 35.66);
    const b = cand(2, 139.701, 35.66);
    const b2 = cand(2, 139.701, 35.66, { name: "改名" });
    const c = cand(3, 139.702, 35.66);
    const d = diffCandidates([a, b], [b2, c], "osm", "v2", "v1");
    expect(d.added).toEqual(["osm:way/3"]);
    expect(d.removed).toEqual(["osm:way/1"]);
    expect(d.changed).toEqual(["osm:way/2"]);
  });

  it("同位置の二重登録・近接同名を重複候補にする（自動統合はしない）", () => {
    const a = cand(1, 139.7, 35.66);
    const a2 = cand(2, 139.70001, 35.66001);
    const far = cand(3, 139.71, 35.67);
    const n1 = cand(4, 139.705, 35.661, { name: "同名ビル" });
    const n2 = cand(5, 139.7055, 35.661, { name: "同名ビル" });
    const dups = detectDuplicates([a, a2, far, n1, n2]);
    expect(dups.get("osm:way/1")).toBe(dups.get("osm:way/2"));
    expect(dups.has("osm:way/3")).toBe(false);
    expect(dups.get("osm:way/4")).toBe(dups.get("osm:way/5"));
    expect(dups.get("osm:way/1")).not.toBe(dups.get("osm:way/4"));
  });
});
