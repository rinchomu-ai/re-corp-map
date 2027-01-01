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

/** 入居だけの地域ファイルを、会社データのすぐ後に読む範囲（今いる地域と隣まで） */
const TENANT_NEAR_DEG = 0.3;

/** iPhone・iPad の Safari は、ページが使えるメモリが小さく（会社データ全件で約400MB超になると強制終了され、「問題が繰り返し起きました」になる）、読む建物の数に上限を置く。近い地域から読むので、見ている場所の周りは必ず入る */
const isIOS = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
const IOS_BUILDING_CAP = 50000;

function regionCenter(key: string): [number, number] | null {
  const m = /^(-?\d+)_(-?\d+)$/.exec(key);
  return m ? [(+m[2] + 0.5) / 4, (+m[1] + 0.5) / 4] : null; // [lng, lat]
}

/** 真ん中までの遠さ（度）。位置不明（x）は最後 */
function distTo(p: [number, number] | null, c: [number, number]): number {
  return p ? Math.max(Math.abs(p[0] - c[0]), Math.abs(p[1] - c[1])) : 1e9;
}

/**
 * まだ読んでいない地域を、近い順に1つずつ出す。並べ直すのは、見ている場所が変わったときだけ。
 * 前は1つ選ぶたびに約1,350地域を並べ直し、6本が同時に繰り返したので、裏で読む間に画面が数秒固まった（2026-12-23）
 * taken は「読み始めた・読み終わった」。一度 true になったら戻らないこと（先頭から飛ばしていくため）
 */
export function nearestFirst(keys: string[], here: () => [number, number], taken: (k: string) => boolean) {
  const centers = new Map(keys.map((k) => [k, regionCenter(k)]));
  let order: { k: string; d: number }[] = [];
  let from: [number, number] | null = null;
  let i = 0;
  const refresh = () => {
    const h = here();
    if (from && from[0] === h[0] && from[1] === h[1]) return;
    from = [h[0], h[1]];
    order = keys.map((k) => ({ k, d: distTo(centers.get(k) ?? null, h) })).sort((a, b) => a.d - b.d);
    i = 0;
  };
  return {
    /** 次に読む地域。無ければ undefined */
    peek(): string | undefined {
      refresh();
      while (i < order.length && taken(order[i].k)) i++;
      return order[i]?.k;
    },
    /** この範囲に、まだ終わっていない地域があるか */
    pendingWithin(deg: number, done: (k: string) => boolean): boolean {
      refresh();
      for (const o of order) {
        if (o.d > deg) return false;
        if (!done(o.k)) return true;
      }
      return false;
    },
  };
}

/** 会社データを読んでいる途中か、と、画面に反映し終わった地域（null は、まだ地域の一覧も届いていない） */
let loading = false;
let shown: Set<string> | null = null;
let known: Set<string> = new Set();
/** この場所の会社データがまだ届いていないか。届く前に「企業関係未確認」と出すと、情報があるのに無いように見えるため（2026-12-23） */
export function isAreaPending(lng: number, lat: number): boolean {
  if (!loading) return false;
  if (!shown) return true;
  const k = `${Math.floor(lat * 4)}_${Math.floor(lng * 4)}`;
  return known.has(k) && !shown.has(k);
}

/** 会社データをまだ読んでいる途中か（近い地域から順に増える） */
export const isHintsLoading = () => loading;

/** 分割された索引を読む。使えない（古い配信・失敗）ときは false を返し、呼び出し側が index.json に切り替える */
export async function loadHintShards(base: string, center: () => [number, number], onData: (ix: HintsIndexFile) => void): Promise<boolean> {
  let dict: HintsDictFile | null = null;
  // 地図の移動は、地域の一覧が届く前から聞いておく。前は届いてから聞いていたため、長崎の建物リンクを開いても東京の周りから読み、
  // 長崎の会社データがいつまでも出なかった（2026-12-23）
  let moved: [number, number] | null = null;
  let wake: () => void = () => {};
  let nextView = new Promise<void>((r) => (wake = r));
  const onView = (e: Event) => {
    const dt = (e as CustomEvent<{ lng: number; lat: number }>).detail;
    if (dt) moved = [dt.lng, dt.lat];
    const w = wake;
    nextView = new Promise<void>((r) => (wake = r));
    w();
  };
  window.addEventListener("rcm:view", onView);
  loading = true;
  shown = null;
  try {
    return await run();
  } finally {
    loading = false;
    window.removeEventListener("rcm:view", onView);
  }

  async function run(): Promise<boolean> {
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
  const dist = (k: string, c: [number, number]) => distTo(regionCenter(k), c);
  known = new Set(keys);
  const here = (): [number, number] => moved ?? center();
  let flushedAt = 0; // 最後に反映したときの読み込み済み数
  let failed = 0;
  let loadedBuildings = 0;
  const flush = () => {
    flushedAt = done.size;
    shown = new Set(done);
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
  const next = nearestFirst(keys, here, (k) => done.has(k) || inflight.has(k));
  const nearPending = () => next.pendingWithin(NEAR_DEG, (k) => done.has(k));
  // 入居（本店・支店・店舗）だけの地域ファイル（t_<地域>。2026-12-17）。入居しか分かっていない建物が約14.5万棟あり、これを読むまで「参考情報あり」の色が付かない。
  // 前は全国の会社データを読み終えてから読んでいたので、目の前の建物の色がいちばん最後になった。今いる場所の周りだけは先に読む（2027-01-01 利用者の指摘「情報あるのに色がない」）
  const tenantKeys = Object.keys(d.tenantRegions ?? {});
  const tTaken = new Set<string>();
  const tDone = new Set<string>();
  const tnext = nearestFirst(tenantKeys, here, (x) => tTaken.has(x));
  const tenantNearPending = () => tnext.pendingWithin(TENANT_NEAR_DEG, (x) => tDone.has(x));
  /** 入居を足すのは、その地域の会社データが入った後（先に足すと、後から届いた会社データで上書きされて消える） */
  const loadTenants = async (k: string) => {
    tTaken.add(k);
    try {
      const r = await fetch(versioned(`${base}data/hints/ix/t_${k}.json`), { priority: "low" } as RequestInit);
      if (!r.ok) throw new Error(String(r.status));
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
    tDone.add(k);
  };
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
    // 反映は大きい処理（全件の索引・色・ピンの作り直し）なので、①今いる場所の周り（動かしたら新しい場所の周り）②全部読み終わったとき、にとどめる
    // 動かして新しい場所の周りが読み終わったときも、1回だけ反映する
    let nextBulk = 2; // 途中の大きな反映はしない（反映のたびに全件の索引を作り直すため、約2秒止まる）。今いる場所の周りと、最後だけ
    let nearFlushed = false;
    let lastNearKey = "";
    /** 今いる場所の周りの入居を読んで、1回反映する */
    const nearTenants = async () => {
      if (!tenantNearPending()) return;
      const one = async () => {
        for (let k = tnext.peek(); k && dist(k, here()) <= TENANT_NEAR_DEG && !nearPending(); k = tnext.peek()) await loadTenants(k);
      };
      await Promise.all([one(), one(), one()]);
      await whenCalm();
      flush();
    };
    const step = async (): Promise<void> => {
      for (;;) {
        const k = next.peek();
        if (!k) return;
        // 遠い地域は、iOS では上限まで読んだらそれ以上読まない（近い地域は上限に関係なく読む）
        if (isIOS && dist(k, here()) > NEAR_DEG && loadedBuildings >= IOS_BUILDING_CAP) {
          // 反映してから、地図が動くのを待つ（新しい場所の近くの地域は読む）
          if (done.size > flushedAt) flush();
          await nextView;
          continue;
        }
        // 遠い地域は、最初の地図が出そろってから・地図を動かしていないときに読む（地図の表示と動きを優先。2026-12-22）
        if (dist(k, here()) > NEAR_DEG) {
          let calm = false;
          await Promise.race([whenMapIdle().then(whenCalm).then(() => void (calm = true)), nextView]);
          // 待っている間に地図が動いたら、新しい場所の近くから選び直す。ここから load までの間で待たない（待つと6本が同じ地域を読む）
          if (!calm || next.peek() !== k) continue;
        }
        await load(k);
        const nearKey = `${Math.round(here()[0] * 4)}_${Math.round(here()[1] * 4)}`;
        if (nearKey !== lastNearKey) {
          lastNearKey = nearKey;
          nearFlushed = false;
        }
        if (!nearFlushed && !nearPending() && done.size > flushedAt) {
          nearFlushed = true;
          await whenCalm();
          flush();
          await nearTenants();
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
    // 残りの地域の入居は、入居以外を読み終えてから読み、最後に1回反映する。iOS はメモリが小さいので、今いる場所の周りだけ
    if (tenantKeys.length) {
      const tstep = async (): Promise<void> => {
        for (;;) {
          const k = tnext.peek();
          if (!k) return;
          if (isIOS && dist(k, here()) > NEAR_DEG) tTaken.add(k);
          else await loadTenants(k);
        }
      };
      await Promise.all(Array.from({ length: 6 }, () => tstep()));
      await whenCalm();
      flush();
    }
    if (failed === total) return false;
    return true;
  }
}
