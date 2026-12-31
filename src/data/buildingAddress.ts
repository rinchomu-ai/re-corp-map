/**
 * 建物ID → 住所（番まで）。デジタル庁「アドレス・ベース・レジストリ」の住居番号の点から求めたもの（scripts/addr/build.ts。2027-01-01）
 * 公式の住所が分かる建物で番まで98%正しい。分からない建物は載せていない（そのときは町丁目までの目安を出す）
 */
import { versioned } from "./dataVersion";
import { placeBucket } from "./buildingPlace";

const cache = new Map<number, Promise<Record<string, string>>>();
export async function loadBuildingAddress(cid: string): Promise<string | null> {
  const key = cid.replace(/^osm:/, "");
  const n = placeBucket(key);
  let p = cache.get(n);
  if (!p) {
    p = fetch(versioned(`${import.meta.env.BASE_URL}data/addr/${n}.json`)).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<Record<string, string>>;
    });
    p.catch(() => cache.delete(n)); // 失敗は覚えない
    cache.set(n, p);
  }
  return p.then((m) => m?.[key] ?? null, () => null);
}
