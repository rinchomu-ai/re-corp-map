/**
 * 建物候補の対象外の建物（住宅・小規模な建物・学校など）を押したときのお知らせに足す部分
 * - 利用者の指摘で反映された情報（建物名・竣工年・会社）があれば出す
 * - 「この建物の情報を送る」：建物名・竣工年・会社を足して送れる（管理ページで反映すると、ここに出る）
 */
import { formatCompletion, useBuildingOverride } from "../data/overrides";
import { ReportIssue } from "./ReportIssue";

export function NotTargetInfo({ cid }: { cid: string }) {
  const ov = useBuildingOverride(cid);
  const companies = (ov?.companies ?? []).filter((c) => c.action !== "remove" && c.after);
  return (
    <span className="notice__extra">
      {ov?.name && <span className="notice__addr">建物名：{ov.name}（利用者の情報）</span>}
      {ov?.completion_year && <span className="notice__addr">竣工：{formatCompletion(ov.completion_year)}</span>}
      {companies.map((c) => (
        <span key={c.id} className="notice__addr">
          {roleText(c.role)}：{c.after}
        </span>
      ))}
      <span className="notice__report">
        <ReportIssue buildingId={cid} buildingName={ov?.name ?? null} cid={cid} completionYear={ov?.completion_year ?? null} label="この建物の情報を送る" />
      </span>
    </span>
  );
}

const ROLE_TEXT: Record<string, string> = {
  operator: "運営",
  owner: "所有",
  developer: "開発",
  designer: "設計",
  general_contractor: "施工",
  property_manager: "管理",
  other: "設置者",
};
const roleText = (role: string | null) => (role ? (ROLE_TEXT[role] ?? role) : "会社");
