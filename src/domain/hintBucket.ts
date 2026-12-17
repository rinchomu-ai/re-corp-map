/**
 * 建物の詳細（出典URL・注意書き）を、サーバー経由でだけ返すための分け方（2026-12-17 閲覧制限をサーバー側で守る 第1段階）
 *
 * - publish.ts が public/data/hd/<番号>.json に、建物ID（cid）から決まる番号ごとに分けて置く（1つ数百KB。関数が毎回読んでも軽い）
 * - /data/hd/ と、従来の地域ごとの詳細 /data/hints/r/ は、関数（functions/data/…）が 404 を返すので直接は開けない
 * - 画面は /api/detail?cid=… に聞き、サーバーが無料の件数を確かめてから、その1棟分だけを返す
 */
export const HD_BUCKETS = 1024;

/** 建物ID（"way/123"。先頭の "osm:" は外す）→ 置き場所の番号 */
export function hintBucket(cid: string): number {
  const key = cid.replace(/^osm:/, "");
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % HD_BUCKETS;
}

/** /api/detail が受け付ける建物ID */
export const validDetailCid = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 200 && /^[\w:./-]+$/.test(s);
