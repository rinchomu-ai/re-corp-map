/**
 * 会社の索引（hints/index.json は約25MB）を丸ごと読むと、通信の遅い環境で十数秒かかる。
 * 地域（0.25度格子）ごとに分けた hints/ix/ を、見ている場所の周りから先に読み、残りは裏で読む。
 * 地図を動かしたら（rcm:view）、新しい場所に近い順に読み直す。
 */
import { versioned } from "./dataVersion";
import { expandHintBuilding, type HintIndexBuilding, type HintShard, type HintsDictFile, type HintsIndexFile } from "../domain/hints";
import { companyKey, roleAliasCompany } from "../domain/companyName";
import { baseBuildingName } from "../domain/siblings";
import { pause, whenCalm, whenMapIdle } from "../map/calm";

const NEAR_DEG = 0.3; // この範囲（約30km四方。0.25度の地域で3×3ほど）を最初にまとめて読んで反映する。広いと東京のような大きい地域ばかりで反映が遅れる

/** iPhone・iPad の Safari は、ページが使えるメモリが小さく（会社データ全件で約400MB超になると強制終了され、「問題が繰り返し起きました」になる）、読む建物の数に上限を置く。近い地域から読むので、見ている場所の周りは必ず入る */
const isIOS = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
const IOS_BUILDING_CAP = 50000;

function regionCenter(key: string): [number, number] | null {
  const m = /^(-?\d+)_(-?\d+)$/.exec(key);
  return m ? [(+m[2] + 0.5) / 4, (+m[1] + 0.5) / 4] : null; // [lng, lat]
}

/** 分割された索引を読む。使えない（古い配信・失敗）ときは false を返し、呼び出し側が index.json に切り替える */
export async function loadHintShards(base: string, center: () => [number, number], onData: (ix: HintsIndexFile) => void): Promise<boolean> {
  let dict: HintsDictFile | null = null;
  try {
    const r = await fetch(versioned(`${base}data/hints/ix/dict.json`), { priority: "low" } as RequestInit);
    dict = r.ok ? ((await r.json()) as HintsDictFile | null) : null;
  } catch {
    return false;
  }
  if (!dict?.regions || !dict.companies) return false;
  const d = dict;
  const keys = Object.keys(d.regions);
  const total = keys.length;
  const buildings: Record<string, HintIndexBuilding> = {};
  const done = new Set<string>();
  const inflight = new Set<string>();
  const dist = (k: string, c: [number, number]) => {
    const p = regionCenter(k);
    return p ? Math.max(Math.abs(p[0] - c[0]), Math.abs(p[1] - c[1])) : 1e9; // 位置不明（x）は最後
  };
  let cur = center();
  let flushedAt = 0; // 最後に反映したときの読み込み済み数
  let failed = 0;
  let loadedBuildings = 0;
  const flush = () => {
    flushedAt = done.size;
    const { regions: _r, ...rest } = d;
    void _r;
    onData({ ...rest, buildings }); // 全件のコピーは作らない（約21万件のコピーで一時的にメモリが跳ねる）。受け側は読むだけ
  };
  /** 届いた分の重い計算（会社名・建物名をそろえる）を、画面を止めないよう約8ミリ秒ずつに分けて先に済ませる。反映のときは覚えた結果を使う（2026-12-22） */
  const warm = async (cids: string[]) => {
    let t = performance.now();
    for (const cid of cids) {
      const b = expandHintBuilding(d, buildings[cid]);
      baseBuildingName(b.building_label);
      for (const i of b.items) companyKey(roleAliasCompany(i.company, i.role));
      if (performance.now() - t > 8) {
        await pause();
        t = performance.now();
      }
    }
  };
  const nearPending = () => keys.some((k) => !done.has(k) && dist(k, cur) <= NEAR_DEG);
  const load = async (k: string) => {
    inflight.add(k);
    try {
      const r = await fetch(versioned(`${base}data/hints/ix/${k}.json`), { priority: "low" } as RequestInit);
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as HintShard;
      // 会社の表は地域ごとに持つ（辞書は空）。届いた分を会社番号の位置に入れる
      for (const [n, c] of Object.entries(j.companies ?? {})) d.companies[+n] = c;
      Object.assign(buildings, j.buildings);
      const cids = Object.keys(j.buildings);
      loadedBuildings += cids.length;
      await warm(cids);
      done.add(k);
    } catch {
      failed++;
      done.add(k); // 1回失敗した地域は諦める（足りない分は index.json に頼らない。再読み込みで直る）
    } finally {
      inflight.delete(k);
    }
  };
  const onView = (e: Event) => {
    const dt = (e as CustomEvent<{ lng: number; lat: number }>).detail;
    if (dt) cur = [dt.lng, dt.lat];
  };
  window.addEventListener("rcm:view", onView);
  try {
    // 反映は大きい処理（全件の索引・色・ピンの作り直し）なので、①今いる場所の周り（動かしたら新しい場所の周り）②全部読み終わったとき、にとどめる
    // 動かして新しい場所の周りが読み終わったときも、1回だけ反映する
    let nextBulk = 2; // 途中の大きな反映はしない（反映のたびに全件の索引を作り直すため、約2秒止まる）。今いる場所の周りと、最後だけ
    let nearFlushed = false;
    const queue = () => keys.filter((k) => !done.has(k) && !inflight.has(k)).sort((a, b) => dist(a, cur) - dist(b, cur));
    let lastNearKey = "";
    const step = async (): Promise<void> => {
      for (;;) {
        const q = queue();
        if (!q.length) return;
        const k = q[0];
        // 遠い地域は、iOS では上限まで読んだらそれ以上読まない（近い地域は上限に関係なく読む）
        if (isIOS && dist(k, cur) > NEAR_DEG && loadedBuildings >= IOS_BUILDING_CAP) {
          // 反映してから、地図が動くのを待つ（新しい場所の近くの地域は読む）
          if (done.size > flushedAt) flush();
          await new Promise<void>((r) => window.addEventListener("rcm:view", () => r(), { once: true }));
          continue;
        }
        // 遠い地域は、最初の地図が出そろってから・地図を動かしていないときに読む（地図の表示と動きを優先。2026-12-22）
        if (dist(k, cur) > NEAR_DEG) {
          await whenMapIdle();
          await whenCalm();
          if (done.has(k) || inflight.has(k)) continue;
        }
        await load(k);
        const nearKey = `${Math.round(cur[0] * 4)}_${Math.round(cur[1] * 4)}`;
        if (nearKey !== lastNearKey) {
          lastNearKey = nearKey;
          nearFlushed = false;
        }
        if (!nearFlushed && !nearPending() && done.size > flushedAt) {
          nearFlushed = true;
          await whenCalm();
          flush();
        } else if (done.size / total >= nextBulk && done.size > flushedAt) {
          nextBulk = nextBulk < 0.8 ? 0.8 : 2;
          flush();
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, () => step()));
    if (done.size > flushedAt) {
      await whenCalm();
      flush();
    }
    // 入居（本店・支店・店舗）だけの地域ファイル（t_<地域>）は、入居以外を読み終えてから読む。今いる場所の周りを先に読んで1回反映し、最後にもう1回（2026-12-17）
    // iOS はメモリが小さいので、今いる場所の周りだけ
    const tenantKeys = Object.keys(d.tenantRegions ?? {});
    if (tenantKeys.length) {
      const tdone = new Set<string>();
      let tNearFlushed = false;
      const tstep = async (): Promise<void> => {
        for (;;) {
          const k = tenantKeys.filter((x) => !tdone.has(x)).sort((x, y) => dist(x, cur) - dist(y, cur))[0];
          if (!k) return;
          tdone.add(k);
          if (isIOS && dist(k, cur) > NEAR_DEG) continue;
          try {
            const r = await fetch(versioned(`${base}data/hints/ix/t_${k}.json`), { priority: "low" } as RequestInit);
            if (!r.ok) continue;
            const j = (await r.json()) as HintShard;
            for (const [n, c] of Object.entries(j.companies ?? {})) d.companies[+n] = c;
            for (const [cid, b] of Object.entries(j.buildings)) {
              const m = buildings[cid];
              buildings[cid] = m ? [m[0], m[1], m[2], m[3], [...m[4], ...b[4]]] : b;
            }
            await warm(Object.keys(j.buildings));
          } catch {
            // 入居が読めなくても、ほかの情報はそのまま使える
          }
          if (!tNearFlushed && !tenantKeys.some((x) => !tdone.has(x) && dist(x, cur) <= NEAR_DEG)) {
            tNearFlushed = true;
            await whenCalm();
            flush();
          }
        }
      };
      await Promise.all(Array.from({ length: 6 }, () => tstep()));
      await whenCalm();
      flush();
    }
    if (failed === total) return false;
    return true;
  } finally {
    window.removeEventListener("rcm:view", onView);
  }
}
