import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { applySplitTakes, isOwnShape, splitFeatures, withoutCleared, type BuildingSplits } from "../src/domain/buildingSplits";
import { insidePoint } from "../src/domain/insidePoint";

const splits = JSON.parse(readFileSync("data/curated/building-splits.json", "utf8")) as BuildingSplits;

test("分ける表: 番号が重ならず、輪郭が閉じていて、中の点が取れる", () => {
  expect(new Set(splits.parts.map((p) => p.cid)).size).toBe(splits.parts.length);
  for (const p of splits.parts) {
    const polys = p.geometry.type === "Polygon" ? [p.geometry.coordinates] : p.geometry.coordinates;
    for (const r of polys.flat()) expect(r[0]).toEqual(r[r.length - 1]);
    expect(insidePoint([p.geometry])).not.toBeNull();
  }
});

test("同じ cid の候補は置き換え、fid は重ならない", () => {
  const f = [1, 2].map((n) => ({ id: n, properties: { fid: n, candidate_id: n === 1 ? "osm:way/5" : `osm:${splits.parts[0].cid}` } }));
  const out = splitFeatures(f, splits) as typeof f;
  expect(out.length).toBe(1 + splits.parts.length);
  expect(new Set(out.map((x) => x.properties.fid)).size).toBe(out.length);
});

test("会社は移すだけで、減らない", () => {
  const h = { "way/315455100": { building_label: "病院", wikidata_item: "", lng: 0, lat: 0, items: [{ company: "済生会" }, { company: "日本プライムリアルティ投資法人", flags: ["住所の位置の20m以内の建物", "信託"] }] } } as never as Parameters<typeof applySplitTakes>[0];
  expect(applySplitTakes(h, splits)).toBe(1);
  expect(h["way/315455100"].items.map((i) => i.company)).toEqual(["済生会"]);
  const to = h["way/900000000001"].items[0];
  expect(to.company).toBe("日本プライムリアルティ投資法人");
  expect(to.flags?.[0]).toBe("信託");
});

test("独自の番号だけ OSM リンクを出さない", () => {
  expect(isOwnShape("osm:way/900000000001")).toBe(true);
  expect(isOwnShape("way/1567079472")).toBe(false);
});

test("資料の高さがある棟は、階数からの推定ではなくその高さで描く", () => {
  const out = splitFeatures([], splits) as { properties: { candidate_id: string; height_m: number | null; render_height: number; render_height_basis: string } }[];
  const p = (cid: string) => out.find((f) => f.properties.candidate_id === `osm:${cid}`)!.properties;
  expect(p("way/1592281404")).toMatchObject({ height_m: 199.45, render_height: 199.45, render_height_basis: "source_height" });
  expect(p("way/900000000001")).toMatchObject({ height_m: null, render_height: 42.9, render_height_basis: "levels_estimate" });
});

test("建て替えの敷地の中の古い建物だけを除く", () => {
  const at = (x: number, y: number) => ({ geometry: { coordinates: [[[x, y], [x + 0.00001, y], [x, y + 0.00001], [x, y]]] } });
  const inside = at(139.7795, 35.6631), outside = at(139.7811, 35.6631);
  expect(withoutCleared([inside, outside], splits)).toEqual([outside]);
});
