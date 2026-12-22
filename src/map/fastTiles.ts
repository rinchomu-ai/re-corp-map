/**
 * 全国の建物の形（タイル）の読み込み（2026-12-22）
 * 元の置き場（Cloudflare R2 の r2.dev の URL）は配信網のキャッシュが効かず、1枚に0.4〜10秒かかることがある。
 * そこで、建物の多い街のタイルはサイト本体と同じ配信網に1枚ずつ置き（scripts/tiles/fast-tiles.ts。公開のときに作る）、そこから読む。
 * ないタイル・読めなかったタイルは、これまでどおり元の置き場から読む
 */
import { PMTiles } from "pmtiles";

export const FAST_SCHEME = "rcmb";
/** 手元に残すタイルの数（1枚は展開して数百KB〜1MB） */
const KEEP = 24;
interface FastIndex {
  v: string;
  /** ズーム → x → y の一覧 */
  t: Record<string, Record<string, number[]>>;
}
const base = import.meta.env.BASE_URL;
let index: Promise<{ v: string; has: Set<string> } | null> | null = null;
function fastIndex() {
  index ??= fetch(`${base}data/bt.json`)
    .then((r) => (r.ok && /json/.test(r.headers.get("content-type") ?? "") ? (r.json() as Promise<FastIndex>) : null))
    .then((j) => {
      if (!j) return null;
      const has = new Set<string>();
      for (const [z, xs] of Object.entries(j.t)) for (const [x, ys] of Object.entries(xs)) for (const y of ys) has.add(`${z}-${x}-${y}`);
      return { v: j.v, has };
    })
    .catch(() => null);
  return index;
}

/** gzip を展開する。使えないブラウザでは例外になり、元の置き場から読む */
async function gunzip(b: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** 地図のタイル読み込み（maplibregl.addProtocol に渡す） */
export function fastTileLoader(pmtilesUrl: string) {
  const origin = new PMTiles(pmtilesUrl);
  void fastIndex();
  // 近づいた表示では、同じタイルが何度も頼まれる（1枚を4回など）。直近の分は手元に残して、取りに行くのは1回にする
  const recent = new Map<string, Job>();
  return async (req: { url: string }, abort: AbortController): Promise<{ data: ArrayBuffer }> => {
    const m = /(\d+)\/(\d+)\/(\d+)$/.exec(req.url);
    if (!m) throw new Error(`タイルの番号が読めません: ${req.url}`);
    const key = `${m[1]}-${m[2]}-${m[3]}`;
    let job = recent.get(key);
    if (!job) {
      const ctl = new AbortController();
      const j: Job = { ctl, waiting: 0, done: false, data: load(key, +m[1], +m[2], +m[3], ctl.signal) };
      const forget = () => {
        if (recent.get(key) === j) recent.delete(key);
      };
      j.data.then(() => (j.done = true), forget);
      // 頼んだ側が全員やめたら（通り過ぎた場所など）、読み込みも取り消す。残しておくと、いま見ている場所の読み込みが順番待ちになる
      j.leave = () => {
        if (j.done || --j.waiting > 0) return;
        ctl.abort();
        forget();
      };
      if (recent.size >= KEEP) recent.delete(recent.keys().next().value!);
      job = j;
    } else recent.delete(key);
    recent.set(key, job); // 使ったものを後ろへ（古いものから捨てる）
    job.waiting++;
    abort.signal.addEventListener("abort", () => job.leave?.(), { once: true });
    return { data: (await job.data).slice(0) }; // 渡した中身は地図の側へ移って空になるので、写しを渡す
  };
  async function load(key: string, z: number, x: number, y: number, signal: AbortSignal): Promise<ArrayBuffer> {
    const ix = await fastIndex();
    if (ix?.has.has(key)) {
      try {
        const r = await fetch(`${base}bt/${ix.v}/${key}.bin`, { signal, priority: "high" } as RequestInit);
        if (r.ok && !/html/.test(r.headers.get("content-type") ?? "")) return await gunzip(await r.arrayBuffer());
      } catch (e) {
        if (signal.aborted) throw e;
        /* 読めなかったら元の置き場から読む */
      }
    }
    return (await origin.getZxy(z, x, y, signal))?.data ?? new ArrayBuffer(0);
  }
}
interface Job {
  ctl: AbortController;
  waiting: number;
  done: boolean;
  data: Promise<ArrayBuffer>;
  leave?: () => void;
}
