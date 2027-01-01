import { useBuildingPlace } from "../data/buildingPlace";
import { isBuildingCid } from "../router";

/** 管理ページの一覧用：建物の記録のキーを、分かるときは建物名で出す（番号だけではどの建物か分からないため。2026-12-22） */
export function BuildingKeyLink({ buildingKey, link }: { buildingKey: string; link: string | null }) {
  const key = buildingKey.replace(/^osm:/, "");
  const name = useBuildingPlace(isBuildingCid(key) ? key : null)?.name;
  return (
    <>
      {link ? <a href={link}>{name ?? buildingKey}</a> : (name ?? buildingKey)}
      {name && <span className="muted small"> {key}</span>}
    </>
  );
}
