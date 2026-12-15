/**
 * 地図の建物ごとの状態（会社の色・直した高さ・実測の高さ・名前の色など）を覚えておき、いつでも付け直せるようにする。
 * 2026-12-06 ユーザー指示「自動で再読み込みされたりしたら、建物の色が消えたり高さが反映されなかったりする。一度変えたら常にその表示に」。
 * 地図の描画（WebGL）が作り直されたとき（スマホでアプリを切り替えて戻ったときなど）、MapLibre 側の状態が描画に乗らないことがあり、
 * こちらは「付け済み」と覚えていて付け直さなかった。付けた状態をすべてここに残し、戻ったときに丸ごと付け直す
 */
import type { Map as MlMap } from "maplibre-gl";

type Target = { source: string; sourceLayer?: string; id: string | number };
type Entry = { target: Target; state: Record<string, unknown> };

const memo = new WeakMap<MlMap, Map<string, Entry>>();

/** map.setFeatureState と同じ。付けた状態を覚えておく */
export function setFS(map: MlMap, target: Target, state: Record<string, unknown>): void {
  map.setFeatureState(target, state);
  let m = memo.get(map);
  if (!m) memo.set(map, (m = new Map()));
  const k = `${target.source}|${target.sourceLayer ?? ""}|${target.id}`;
  const cur = m.get(k);
  m.set(k, { target, state: cur ? { ...cur.state, ...state } : { ...state } });
}

/** 覚えている状態を付け直す。件数が多い（全国で数万〜）と一度にやるとスマホが固まり、戻った直後にメモリ不足で落ちるため、1回2000件ずつ間を空けて行う。最初に全件の数を返す */
export function replayFS(map: MlMap): number {
  const m = memo.get(map);
  if (!m) return 0;
  const it = m.values();
  const run = () => {
    let n = 0;
    for (let r = it.next(); !r.done; r = it.next()) {
      const { target, state } = r.value;
      if (map.getSource(target.source)) map.setFeatureState(target, state);
      if (++n >= 2000) {
        setTimeout(run, 16);
        return;
      }
    }
    map.triggerRepaint();
  };
  run();
  return m.size;
}

/** 覚えている状態（テスト用） */
export function memoOf(map: MlMap): ReadonlyMap<string, Entry> | undefined {
  return memo.get(map);
}
