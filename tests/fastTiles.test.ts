// @vitest-environment node
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

const getZxy = vi.fn(async (_z: number, _x: number, _y: number, signal?: AbortSignal) => {
  void signal;
  return { data: new Uint8Array([9]).buffer };
});
vi.mock("pmtiles", () => ({ PMTiles: class { getZxy = getZxy; } }));

async function loader(files: Record<string, () => Response | Promise<Response>>) {
  vi.resetModules();
  getZxy.mockClear();
  const f = vi.fn(async (u: string, o?: RequestInit) => {
    void o;
    const k = Object.keys(files).find((x) => String(u).endsWith(x));
    return k ? files[k]() : new Response("<html>", { headers: { "content-type": "text/html" } });
  });
  vi.stubGlobal("fetch", f);
  const { fastTileLoader } = await import("../src/map/fastTiles");
  return { load: fastTileLoader("https://example.test/a.pmtiles"), f };
}
const index = () => new Response(JSON.stringify({ v: "1", t: { 14: { 5: [6] } } }), { headers: { "content-type": "application/json" } });
const req = (t: string) => ({ url: `rcmb://b/${t}` });
afterEach(() => vi.unstubAllGlobals());

describe("建物の形のタイルの読み込み", () => {
  it("速い置き場にあるタイルはそこから読み、同時に頼まれても1回だけ取りに行く", async () => {
    const { load, f } = await loader({ "bt.json": index, "14-5-6.bin": () => new Response(gzipSync(Buffer.from([1, 2, 3]))) });
    const [a, b] = await Promise.all([load(req("14/5/6"), new AbortController()), load(req("14/5/6"), new AbortController())]);
    expect([...new Uint8Array(a.data)]).toEqual([1, 2, 3]);
    expect([...new Uint8Array(b.data)]).toEqual([1, 2, 3]);
    expect(a.data).not.toBe(b.data);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith(".bin"))).toHaveLength(1);
    expect(getZxy).not.toHaveBeenCalled();
  });
  it("一覧にないタイル・ファイルが消えていたタイルは、元の置き場から読む", async () => {
    const { load } = await loader({ "bt.json": index });
    expect([...new Uint8Array((await load(req("14/7/7"), new AbortController())).data)]).toEqual([9]);
    expect([...new Uint8Array((await load(req("14/5/6"), new AbortController())).data)]).toEqual([9]);
  });
  it("一覧そのものがなくても動く", async () => {
    const { load } = await loader({});
    expect([...new Uint8Array((await load(req("14/5/6"), new AbortController())).data)]).toEqual([9]);
  });
  it("頼んだ側が全員やめたら取り消し、次に頼まれたら読み直す", async () => {
    const { load } = await loader({});
    const signals: AbortSignal[] = [];
    getZxy.mockImplementationOnce((_z, _x, _y, s) => new Promise((_, rej) => (signals.push(s!), s!.addEventListener("abort", () => rej(new Error("abort"))))));
    const [a, b] = [new AbortController(), new AbortController()];
    const p = [load(req("14/1/1"), a), load(req("14/1/1"), b)].map((x) => x.catch((e: Error) => e.message));
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    a.abort();
    expect(signals[0].aborted).toBe(false);
    b.abort();
    expect(await Promise.all(p)).toEqual(["abort", "abort"]);
    expect([...new Uint8Array((await load(req("14/1/1"), new AbortController())).data)]).toEqual([9]);
  });
});
