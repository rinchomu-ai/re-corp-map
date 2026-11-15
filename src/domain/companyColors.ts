/**
 * 建物全体を会社の色で塗る（参考情報＝未検証の企業関係から）
 *
 * - 大手5社（三菱地所・三井不動産・住友不動産・東急不動産・野村不動産）と準大手3社（東京建物・森トラスト・ヒューリック）、そのグループは会社ごとの色、
 *   それ以外の会社が関わる建物はピンクに統一する（2026-11-08 ユーザー決定、2026-11-15 グレーからピンクに変更）
 * - 色はアプリで割り当てた識別用の色で、各社の公式ブランド色として確認したものではない
 * - どの会社で塗るかは「所有者 → 開発・建築主 → 運営」の順に見る（施工会社では塗らない）
 */
import type { HintBuilding } from "./hints";

export interface MajorCompany {
  key: string;
  name: string;
  /** 会社名（グループ会社・REIT 等を含む）の判定 */
  match: RegExp;
  color: string;
}

export const MAJOR_COMPANIES: MajorCompany[] = [
  { key: "mec", name: "三菱地所", match: /^三菱地所/, color: "#d7263d" },
  { key: "mitsui", name: "三井不動産", match: /^三井不動産/, color: "#1f5fbf" },
  { key: "sumitomo", name: "住友不動産", match: /^住友不動産/, color: "#1a9a55" },
  { key: "tokyu", name: "東急不動産", match: /^東急不動産/, color: "#7b3fbf" },
  { key: "nomura", name: "野村不動産", match: /^野村不動産/, color: "#0e9aa7" },
  { key: "mori", name: "森ビル", match: /^森ビル/, color: "#55585f" },
  // 準大手3社（東京駅周辺に建物が多い。2026-11-08 ユーザー決定で追加）
  { key: "tatemono", name: "東京建物", match: /^東京建物/, color: "#8b5a2b" },
  { key: "moritrust", name: "森トラスト", match: /^森トラスト/, color: "#1c2a55" },
  { key: "hulic", name: "ヒューリック", match: /^ヒューリック/, color: "#b8962e" },
  // JRグループ（JR各社とそのグループ会社を1色にまとめる。2026-11-15 ユーザー決定）
  { key: "jr", name: "JRグループ", match: /^(JR|ジェイアール)|旅客鉄道$/, color: "#8cc63f" },
];
/** 色を決めた会社以外の会社が関わる建物（情報なしの薄いグレーと見分けやすいピンク。2026-11-15 ユーザー決定） */
export const OTHER_COMPANY_COLOR = "#e98bb0";

const ROLE_ORDER = ["owner", "developer", "operator"] as const;

const norm = (s: string) => s.normalize("NFKC").replace(/^株式会社|株式会社$|\s/g, "");

export function majorOf(company: string): MajorCompany | null {
  const n = norm(company);
  return MAJOR_COMPANIES.find((m) => m.match.test(n)) ?? null;
}

/** 建物の色（大手5社の色／その他の会社はピンク／所有・開発・運営の情報がなければ null） */
export function buildingCompanyColor(b: HintBuilding): { color: string; company: string; major: MajorCompany | null } | null {
  for (const role of ROLE_ORDER) {
    const items = b.items.filter((i) => i.role === role);
    const major = items.map((i) => majorOf(i.company)).find((m) => m);
    if (major) return { color: major.color, company: major.name, major };
  }
  const any = b.items.find((i) => (ROLE_ORDER as readonly string[]).includes(i.role));
  return any ? { color: OTHER_COMPANY_COLOR, company: any.company, major: null } : null;
}
