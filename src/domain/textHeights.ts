/**
 * 調査データの文章から取り出した階数・高さ（scripts/heights/text-heights.ts → public/data/heights/text.json）。
 * 実測（PLATEAU）・OSM の高さや階数・指摘で直した値がない建物の、仮の9mの代わりに使う（2026-12-03 ユーザー指示）。未確認
 */
import { useEffect, useState } from "react";
import { versioned } from "../data/dataVersion";

export const FLOOR_M = 3.3;
export type TextHeight = { height: number | null; levels: number | null; /** 地下の階数（2026-12-06） */ basement?: number | null; /** 同じ種類・広さ・まわりの様子が似た、実測のある建物からの目安（m）。ほかに何もないときだけ（2026-12-30。scripts/heights/type-heights.ts） */ guess?: number | null };
const map = new Map<string, TextHeight>();
let loading: Promise<Map<string, TextHeight>> | null = null;
const listeners = new Set<() => void>();

/** 1回だけ読む（全国で数千棟・数十KB） */
export function loadTextHeights(): Promise<Map<string, TextHeight>> {
  const get = (name: string) =>
    fetch(versioned(`${import.meta.env.BASE_URL}data/heights/${name}.json`))
      .then((r) => (r.ok ? r.json() : { heights: {} }))
      .catch(() => ({ heights: {} }));
  loading ??= Promise.all([get("text"), get("type")])
    .then(([f, g]: [{ heights?: Record<string, (number | null)[]> } | null, { heights?: Record<string, number> } | null]) => {
      for (const [cid, v] of Object.entries(f?.heights ?? {})) if (Array.isArray(v)) map.set(cid, { height: v[0] ?? null, levels: v[1] ?? null, basement: v[2] ?? null });
      for (const [cid, h] of Object.entries(g?.heights ?? {})) if (h > 0) map.set(cid, { ...(map.get(cid) ?? { height: null, levels: null }), guess: h });
      listeners.forEach((l) => l());
      return map;
    });
  return loading;
}

/** 地図の立体に使う高さ（m）。高さがあればそれ、なければ階数×3.3m */
export function textRenderHeight(t: TextHeight): number | null {
  return t.height ?? (t.levels ? Math.round(t.levels * FLOOR_M * 10) / 10 : (t.guess ?? null));
}

/** 建物（cid）の資料の階数・高さ。読み終えたら再描画する */
export function useTextHeight(cid: string | null | undefined): TextHeight | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    void loadTextHeights();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return (cid && map.get(cid.replace(/^osm:/, ""))) || null;
}
