/**
 * 地図が「出そろったか」「いま動いているか」の合図（2026-12-22）
 * 地図を動かしている最中に重い処理（全国の会社データの反映など）が入るとカクつくため、止まるまで待つのに使う
 */
let idle = false;
let moving = false;
const idleWaiters = new Set<() => void>();
const calmWaiters = new Set<() => void>();
const NO_MAP = import.meta.env?.MODE === "test";

export function setMapIdle(): void {
  idle = true;
  idleWaiters.forEach((f) => f());
  idleWaiters.clear();
}
export function setMapMoving(v: boolean): void {
  moving = v;
  if (v) return;
  calmWaiters.forEach((f) => f());
  calmWaiters.clear();
}
export const pause = () => new Promise<void>((r) => setTimeout(r, 0));
const wait = (set: Set<() => void>, ms: number) =>
  new Promise<void>((r) => {
    const f = () => {
      clearTimeout(t);
      set.delete(f);
      r();
    };
    const t = setTimeout(f, ms);
    set.add(f);
  });
/** 最初の地図が出そろうまで待つ（地図を出さないページもあるので、最長12秒） */
export async function whenMapIdle(): Promise<void> {
  if (!idle && !NO_MAP) await wait(idleWaiters, 12000);
  idle = true;
}
/** 地図の動きが止まるまで待つ（最長8秒） */
export async function whenCalm(): Promise<void> {
  if (moving && !NO_MAP) await wait(calmWaiters, 8000);
}
