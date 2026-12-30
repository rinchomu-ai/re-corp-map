/**
 * 日本語版ウィキペディアの「建築物」情報欄から、企業関係の欄を読み取る
 */

import { isSingleDotName } from "../../src/domain/jv";

/** 情報欄の欄名 → アプリの役割 */
export const FIELD_ROLE: { re: RegExp; role: string; label: string }[] = [
  { re: /^施工(者|会社)?$/, role: "general_contractor", label: "施工" },
  { re: /^(設計(者|会社|事務所)?|設計・監理|設計監理)$/, role: "designer", label: "設計" },
  { re: /^(デベロッパー|事業主体?|事業者|開発(者|事業者)?|建築主|発注者)$/, role: "developer", label: "開発・事業主" },
  { re: /^(所有者|所有|オーナー)$/, role: "owner", label: "所有者" },
  { re: /^(管理運営|運営(者|会社)?|管理(者|会社)?)$/, role: "operator", label: "運営・管理" },
];

/** wikitext から最初の {{建築物 …}} の欄を取り出す（入れ子のテンプレートを考慮） */
export function infoboxFields(wikitext: string, templates: RegExp = /\{\{\s*(建築物|Infobox 建築物)/): Map<string, string> {
  const fields = new Map<string, string>();
  const start = wikitext.search(templates);
  if (start < 0) return fields;
  let depth = 0;
  let i = start;
  for (; i < wikitext.length; i++) {
    if (wikitext.startsWith("{{", i)) {
      depth++;
      i++;
    } else if (wikitext.startsWith("}}", i)) {
      depth--;
      i++;
      if (depth === 0) break;
    }
  }
  const body = wikitext.slice(start, i);
  // 深さ1の「|」で欄を区切る
  let d = 0;
  let cur = "";
  const parts: string[] = [];
  for (let k = 2; k < body.length - 1; k++) {
    const two = body.slice(k, k + 2);
    if (two === "{{" || two === "[[") {
      d++;
      cur += two;
      k++;
      continue;
    }
    if (two === "}}" || two === "]]") {
      d--;
      cur += two;
      k++;
      continue;
    }
    if (body[k] === "|" && d === 0) {
      parts.push(cur);
      cur = "";
    } else cur += body[k];
  }
  parts.push(cur);
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const key = p.slice(0, eq).trim();
    const val = p.slice(eq + 1).trim();
    if (key && val && !fields.has(key)) fields.set(key, val);
  }
  return fields;
}

export interface CompanyMention {
  name: string;
  jv: string | null; // 共同企業体の名称（JV の構成会社として書かれている場合）
}

/** 欄の値から会社名を取り出す。リンクがあればリンク先（正式名）を優先 */
export function companiesFromField(raw: string): CompanyMention[] {
  let s = raw
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>/g, "")
    .replace(/\{\{\s*(r|refnest|efn|sfn|notetag)[^}]*\}\}/gi, "")
    .replace(/<br\s*\/?>/gi, "、")
    .replace(/'''?/g, "");
  const out: CompanyMention[] = [];
  const jvName = /([^、（(]*(共同企業体|JV|ＪＶ))/.exec(s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1"))?.[1]?.trim() ?? null;
  // リンク [[正式名|表示]] は正式名を使う
  s = s.replace(/\[\[([^\]|]*)(?:\|[^\]]*)?\]\]/g, (_m, target: string) => `⟦${target.trim()}⟧`);
  // テンプレートの残り（{{仮リンク|名前|…}} 等は最初の引数を名前として使う）
  s = s.replace(/\{\{\s*仮リンク\s*\|([^|}]*)[^}]*\}\}/g, (_m, n: string) => `⟦${n.trim()}⟧`).replace(/\{\{[^}]*\}\}/g, "");
  // リンクの中の「・」（⟦カルチュア・コンビニエンス・クラブ⟧）と、1社の名前と分かる「・」では切らない
  const tokens = s
    .replace(/⟦[^⟧]*⟧/g, (l) => l.replace(/・/g, "\u0001"))
    .split(/[、,，／/]|\s及び\s|及び/)
    .flatMap((t) => (isSingleDotName(t.replace(/[（(].*$/, "")) ? [t] : t.split("・")))
    .map((t) => t.replace(/\u0001/g, "・"))
    .map((t) => t.replace(/[（(][^）)]*[）)]?/g, (p) => (/⟦/.test(p) ? p.replace(/[（()）]/g, "") : "")).trim())
    .flatMap((t) => (t.match(/⟦[^⟧]+⟧/g) ?? [t]).map((x) => x.replace(/[⟦⟧]/g, "").trim()));
  for (const t of tokens) {
    const name = t
      .replace(/[（()）「」]/g, "")
      .replace(/(ほか|他|等|など|ら)$/, "")
      .replace(/^(旧|現)[:：]?/, "")
      .trim();
    if (name.length < 2 || name.length > 40) continue;
    if (/共同企業体|JV|ＪＶ|^不明|^未定|^なし|^\d/.test(name)) continue;
    if (!out.some((o) => o.name === name)) out.push({ name, jv: jvName });
  }
  return out;
}
