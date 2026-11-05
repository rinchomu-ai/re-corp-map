/**
 * 会社の記事（J-REIT・ゼネコン）の「保有物件」「施工実績」などの節から、建物名の一覧を取り出す
 * （純粋関数。取得・照合は scripts/ingest/jawiki-company-lists.ts）
 */

export interface Section {
  title: string;
  level: number;
  text: string; // 見出し直下の本文（下位の節は含まない）
}

/** wikitext を見出しで区切る */
export function splitSections(wikitext: string): Section[] {
  const out: Section[] = [{ title: "", level: 1, text: "" }];
  for (const line of wikitext.split(/\r?\n/)) {
    const m = /^(={2,6})\s*(.+?)\s*\1\s*$/.exec(line);
    if (m) out.push({ title: m[2].replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").trim(), level: m[1].length, text: "" });
    else out[out.length - 1].text += line + "\n";
  }
  return out;
}

/**
 * 対象の節（include に合う見出し）とその下位の節の本文をまとめて返す。
 * 下位の節でも exclude に合う見出し（売却済み・過去 等）は除く。
 */
export function pickSections(sections: Section[], include: RegExp, exclude: RegExp): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (!include.test(s.title) || exclude.test(s.title)) continue;
    let text = s.text;
    let skipBelow: number | null = null;
    let j = i + 1;
    for (; j < sections.length && sections[j].level > s.level; j++) {
      const sub = sections[j];
      if (skipBelow !== null && sub.level > skipBelow) continue;
      skipBelow = null;
      if (exclude.test(sub.title)) {
        skipBelow = sub.level;
        continue;
      }
      text += sub.text;
    }
    out.push({ title: s.title, text });
    i = j - 1;
  }
  return out;
}

export interface ListEntry {
  /** リンク先の記事名（リンクがない場合は null） */
  link: string | null;
  /** 表示上の名前 */
  name: string;
}

/** 地名・駅・年月日・人名以外の一般語など、建物ではないリンク先 */
const NOT_BUILDING = /(都|道|府|県|市|区|町|村|郡|駅|線|年|月|日|世紀|時代|川|山|島|湾|港|空港|鉄道|株式会社|投資法人|建設|組|工務店|不動産|地所|銀行|証券|信託|大学|省|庁|公団|機構|事務所|設計)$|^\d|:|^(日本|東京|大阪)$/;

/** 節の本文から建物の候補（箇条書き・表の行）を取り出す */
export function extractEntries(text: string): ListEntry[] {
  const out: ListEntry[] = [];
  const seen = new Set<string>();
  const push = (e: ListEntry) => {
    const k = e.link ?? e.name;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(e);
  };
  const clean = (s: string) =>
    s
      .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, "")
      .replace(/\{\{[^{}]*\}\}/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/'''?/g, "");
  for (const raw of text.split(/\n/)) {
    const isList = /^[*#]/.test(raw);
    const isCell = /^[|!]/.test(raw) && !/^\|[-}+]/.test(raw) && !/^\{\|/.test(raw);
    if (!isList && !isCell) continue;
    const cells = isCell ? raw.replace(/^[|!]/, "").split(/\|\||!!/) : [raw.replace(/^[*#:]+/, "")];
    for (let cell of cells) {
      // 表のセル書式（style="..." | 本文）を除く
      if (isCell && /^[^[]*=\s*"[^"]*"\s*\|/.test(cell)) cell = cell.replace(/^[^|]*\|/, "");
      cell = clean(cell);
      const links = [...cell.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g)];
      const link = links.find((m) => !NOT_BUILDING.test(m[1].replace(/\s*[（(].*$/, "").trim()));
      if (link) {
        push({ link: link[1].trim(), name: (link[2] ?? link[1]).trim() });
        if (isList) break;
        continue;
      }
      if (links.length) continue; // 地名だけのセル等
      // リンクのない名前（箇条書きの先頭・表のセル）
      const name = cell
        .replace(/^\s*\d{4}年(\d{1,2}月)?(\d{1,2}日)?\s*[-–—:：]?\s*/, "")
        .split(/[（(、,，:：\-–—]|\s{2,}/)[0]
        .trim();
      if (name.length >= 4 && name.length <= 30 && /(ビル|ビルディング|タワー|ヒルズ|センター|プラザ|ホテル|館|モール|スクエア|テラス|ガーデン|シティ|庁舎|会館|ホール|ドーム|病院|レジデンス|コート|ハイツ|マンション|倉庫|ロジ|物流|プレイス|フォレスト|ゲート|パーク|クロス|ポート)/.test(name) && !NOT_BUILDING.test(name))
        push({ link: null, name });
      if (isList) break;
    }
  }
  return out;
}

/** 建物らしい名前（地図の建物に名前がないときに、記事の座標だけで対応付けてよいかの判定に使う） */
export const BUILDING_LIKE = /(ビル|ビルディング|タワー|ヒルズ|センター|プラザ|ホテル|館|モール|スクエア|テラス|ガーデン|シティ|庁舎|会館|ホール|スタジアム|ドーム|アリーナ|病院|美術館|博物館|劇場|レジデンス|プレイス|ゲート|クロス|ポート|フォレスト|コート)/;
