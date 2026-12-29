/**
 * 豆知識（動画内の発言）。元データは data/curated/trivia.json、配信は public/data/trivia.json
 * すべて未確認の発言として扱い、動画URLと時刻を出典として付ける
 */
export interface TriviaVideo {
  title: string;
  url: string;
  added_at: string;
  note?: string;
  /** "report"＝動画ではなく、利用者の指摘を公開資料と照らしたもの（時刻なし・url は照らした資料） */
  kind?: "report";
}

export interface TriviaItem {
  id: string;
  /** 地図の建物ID（"way/123" など）。空なら地図上の建物は未特定 */
  cids: string[];
  name: string;
  text: string;
  /** videos のキー（YouTube の動画ID） */
  video: string;
  /** 動画内の時刻 "mm:ss" または "h:mm:ss"（利用者の指摘は空） */
  t: string;
  place_note?: string;
}

export interface TriviaFile {
  about?: string;
  videos: Record<string, TriviaVideo>;
  items: TriviaItem[];
}

/** "mm:ss" / "h:mm:ss" → 秒。形式が違えば null */
export function toSeconds(t: string): number | null {
  if (!/^\d{1,2}(:\d{2}){1,2}$/.test(t)) return null;
  return t.split(":").reduce((s, x) => s * 60 + Number(x), 0);
}

/** 時刻付きの動画URL */
export function videoAt(v: TriviaVideo, t: string): string {
  const s = toSeconds(t);
  if (s === null) return v.url;
  return `${v.url}${v.url.includes("?") ? "&" : "?"}t=${s}s`;
}

export const normCid = (cid: string) => cid.replace(/^osm:/, "");

/** 建物ID → 豆知識 */
export function buildTriviaIndex(f: TriviaFile | null): Map<string, TriviaItem[]> {
  const m = new Map<string, TriviaItem[]>();
  for (const it of f?.items ?? [])
    for (const c of it.cids) {
      const k = normCid(c);
      m.set(k, [...(m.get(k) ?? []), it]);
    }
  return m;
}

/** 配信前の検査。問題があればメッセージの配列を返す */
export function validateTrivia(f: TriviaFile): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  for (const it of f.items) {
    const at = `${it.id ?? "(idなし)"}`;
    if (!it.id || ids.has(it.id)) errs.push(`${at}: id が空か重複`);
    ids.add(it.id);
    if (!f.videos[it.video]) errs.push(`${at}: videos に ${it.video} がない`);
    if (f.videos[it.video]?.kind !== "report" && toSeconds(it.t) === null) errs.push(`${at}: 時刻 ${it.t} の形式が違う`);
    if (!it.text?.trim() || !it.name?.trim()) errs.push(`${at}: name / text が空`);
    for (const c of it.cids ?? []) if (!/^(way|relation)\/\d+$/.test(normCid(c))) errs.push(`${at}: 建物ID ${c} の形式が違う`);
  }
  for (const [k, v] of Object.entries(f.videos)) if (!/^https?:\/\//.test(v.url)) errs.push(`動画 ${k}: url がない`);
  return errs;
}
