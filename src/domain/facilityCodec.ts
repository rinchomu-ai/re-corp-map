/**
 * 施設の表（facility-groups.json）を小さくする書き方（2027-01-03）。棟の番号を並べ替え、前の番号との差を36進数で書く（約5分の1）
 * 例：["way/100","way/136","relation/5"] → "2s.10~5"（~ の後ろは relation。それ以外の番号は ! の後ろにそのまま）
 */
export function packCids(cids: string[]): string {
  const num = (p: string) => cids.filter((c) => c.startsWith(p) && /^\d+$/.test(c.slice(p.length))).map((c) => Number(c.slice(p.length))).sort((a, b) => a - b);
  const d = (a: number[]) => a.map((v, i) => (v - (i ? a[i - 1] : 0)).toString(36)).join(".");
  const r = num("relation/");
  const o = cids.filter((c) => !/^(?:way|relation)\/\d+$/.test(c));
  return d(num("way/")) + (r.length ? `~${d(r)}` : "") + (o.length ? `!${o.join(",")}` : "");
}
export function unpackCids(s: string): string[] {
  const [main, other] = s.split("!");
  const [w, r] = main.split("~");
  const u = (t: string | undefined, p: string) => {
    if (!t) return [];
    let v = 0;
    return t.split(".").map((x) => p + (v += parseInt(x, 36)));
  };
  return [...u(w, "way/"), ...u(r, "relation/"), ...(other ? other.split(",") : [])];
}
/** 1施設：[番号, 名前, 種類の番号, 棟, 役割が違う棟] */
export type PackedGroup = [string, string, number, string, string?];
export interface PackedFacilities {
  kinds: string[];
  packed: PackedGroup[];
}
