import { useConstructionSite } from "../data/construction";
import { siteNotice } from "../domain/construction";

/** 建設中・建設予定の場所の中にある建物の案内。該当しなければ何も出さない */
export function ConstructionNote({ cid }: { cid: string }) {
  const s = useConstructionSite(cid);
  if (!s) return null;
  return (
    <p className="construction-note">
      <span aria-hidden="true">🚧 </span>
      {siteNotice(s, true)}
    </p>
  );
}
