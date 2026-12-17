import { describe, expect, it, vi, afterEach } from "vitest";
import { allowDetail, detailLimit, onRequestGet } from "../functions/api/detail";
import { hintBucket, HD_BUCKETS, validDetailCid } from "../src/domain/hintBucket";
import { onRequest as blocked } from "../functions/data/hd/[[path]]";

afterEach(() => vi.unstubAllGlobals());

const building = { building_label: "テストビル", wikidata_item: "", lng: 139.7, lat: 35.6, items: [{ role: "owner", company: "テスト社", reference_urls: ["https://example.com/a"] }] };
const assets = (cid: string) => ({ fetch: vi.fn(async (u: string) => (u.endsWith(`/data/hd/${hintBucket(cid)}.json`) ? new Response(JSON.stringify({ [cid]: building })) : new Response("", { status: 404 }))) });
const req = (cid: string) => new Request(`https://x.test/api/detail?cid=${encodeURIComponent(cid)}`, { headers: { "cf-connecting-ip": "203.0.113.1" } });

/** Supabase の REST を真似る。used = その接続元の今月の件数、seen = この建物を見たことがあるか */
function supabaseMock(used: number, seen: boolean, settings: Record<string, number> = { guest: 20 }) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.includes("/detail_views") && init?.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${used}` } });
      if (u.includes("/detail_views") && init?.method === "POST") return new Response(null, { status: 201 });
      if (u.includes("/detail_views")) return new Response(JSON.stringify(seen ? [{ cid: "way/1" }] : []));
      if (u.includes("/app_settings")) return new Response(JSON.stringify([{ value: settings }]));
      return new Response("[]");
    }),
  );
  return calls;
}
const env = (cid: string) => ({ SUPABASE_URL: "https://sb.test", SUPABASE_SERVICE_ROLE_KEY: "k", ASSETS: assets(cid) });

describe("閲覧制限をサーバー側で守る（/api/detail）", () => {
  it("置き場所の番号は建物IDだけで決まり、osm: の有無で変わらない", () => {
    expect(hintBucket("osm:way/123")).toBe(hintBucket("way/123"));
    expect(hintBucket("way/123")).toBeGreaterThanOrEqual(0);
    expect(hintBucket("way/123")).toBeLessThan(HD_BUCKETS);
    expect(validDetailCid("way/1")).toBe(true);
    expect(validDetailCid("../x?y")).toBe(false);
  });

  it("上限：未会員の接続元は guest × 3、会員は採用された指摘の分だけ増える", () => {
    expect(detailLimit({ guest: 20 }, false, 0)).toBe(60);
    expect(detailLimit({ guest: 20, guest_ip: 10 }, false, 0)).toBe(10);
    expect(detailLimit({ member: 100, report_bonus: 20 }, true, 2)).toBe(140);
    expect(allowDetail(true, 999, 10)).toBe(true);
    expect(allowDetail(false, 9, 10)).toBe(true);
    expect(allowDetail(false, 10, 10)).toBe(false);
  });

  it("上限内なら詳細を返し、見た建物として記録する", async () => {
    const calls = supabaseMock(3, false);
    const r = await onRequestGet({ request: req("way/1"), env: env("way/1") } as never);
    const j = (await r.json()) as { b: unknown; locked?: boolean };
    expect(j.b).toEqual(building);
    expect(j.locked).toBeUndefined();
    expect(calls.some((c) => c.startsWith("POST") && c.includes("/detail_views"))).toBe(true);
  });

  it("上限に届いていれば、まだ見ていない建物の詳細は返さない", async () => {
    const calls = supabaseMock(60, false);
    const j = (await (await onRequestGet({ request: req("way/1"), env: env("way/1") } as never)).json()) as { b: unknown; locked?: boolean };
    expect(j).toMatchObject({ b: null, locked: true });
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("上限に届いていても、今月もう見た建物は返す", async () => {
    supabaseMock(60, true);
    const j = (await (await onRequestGet({ request: req("way/1"), env: env("way/1") } as never)).json()) as { b: unknown };
    expect(j.b).toEqual(building);
  });

  it("記録の表がまだない（SQL の実行前）ときは隠さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (u.includes("/detail_views") ? new Response("{}", { status: 404 }) : new Response("[]"))));
    const j = (await (await onRequestGet({ request: req("way/1"), env: env("way/1") } as never)).json()) as { b: unknown };
    expect(j.b).toEqual(building);
  });

  it("詳細ファイルを直接開くと 404", async () => {
    expect(blocked().status).toBe(404);
  });
});
