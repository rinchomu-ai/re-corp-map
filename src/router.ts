import { useEffect, useState } from "react";

export type Route =
  | { page: "map"; sel?: string; at?: [number, number] }
  | { page: "building"; id: string }
  | { page: "candidate"; fid: number }
  | { page: "company"; id: string }
  | { page: "national"; cid: string; at?: [number, number] }
  | { page: "about" }
  | { page: "trivia" }
  | { page: "reits" }
  | { page: "planned" }
  | { page: "brands"; kind: "mansion" | "office" }
  | { page: "account" }
  | { page: "admin" }
  | { page: "legal"; doc: "tokushoho" | "terms" | "privacy" };

/** 地図で場所を示せる建物の番号。OSM の建物（way/123）と、国の3D都市モデルだけにある建物（plateau/13105-bldg-83。2027-01-01 からリンクでも開ける） */
export const isBuildingCid = (cid: string) => /^(?:(?:way|relation)\/\d+|plateau\/\d+-bldg-\d+)$/.test(cid);
/** 建物の記録のキー（osm:way/123 など）→ 地図でその建物を選んだ状態へのリンク。建物の番号でなければ null */
export const buildingKeyHref = (key: string) => {
  const cid = key.replace(/^osm:/, "");
  return isBuildingCid(cid) ? href.sel(cid) : null;
};

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const [kind, raw, rest, pos] = h.split("/");
  if ((kind === "osm" || kind === "sel") && isBuildingCid(`${raw}/${rest}`)) {
    const at = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(pos ?? "");
    const ok = at && +at[1] >= 120 && +at[1] <= 155 && +at[2] >= 20 && +at[2] <= 46; // 日本の範囲だけ
    const where = ok ? { at: [+at[1], +at[2]] as [number, number] } : {};
    return kind === "osm" ? { page: "national", cid: `${raw}/${rest}`, ...where } : { page: "map", sel: `${raw}/${rest}`, ...where };
  }
  const id = raw ? decodeURIComponent(raw) : "";
  if (kind === "building" && id) return { page: "building", id };
  if (kind === "candidate" && id && Number.isFinite(Number(id))) return { page: "candidate", fid: Number(id) };
  if (kind === "company" && id) return { page: "company", id };
  if (kind === "about") return { page: "about" };
  if (kind === "trivia") return { page: "trivia" };
  if (kind === "reits") return { page: "reits" };
  if (kind === "planned") return { page: "planned" };
  if (kind === "brands") return { page: "brands", kind: raw === "office" ? "office" : "mansion" };
  if (kind === "account") return { page: "account" };
  if (kind === "admin") return { page: "admin" };
  if (kind === "legal" && (raw === "tokushoho" || raw === "terms" || raw === "privacy")) return { page: "legal", doc: raw };
  return { page: "map" };
}

const posPart = (lng?: number | null, lat?: number | null) => (lng != null && lat != null ? `/${lng.toFixed(6)},${lat.toFixed(6)}` : "");

export const href = {
  map: () => "#/",
  /** 地図でその建物を選んだ状態（共有用。cid は "way/123" など）。位置が分かるときは付けると、会社の情報がない建物でも場所を示せる */
  sel: (cid: string, lng?: number | null, lat?: number | null) =>
    `#/sel/${cid.replace(/^osm:/, "")}${posPart(lng, lat)}`,
  /** 詳細ページの「← 地図」。その建物を選んだ地図に戻す（OSM の建物でなければ、ただの地図） */
  back: (cid: string | null | undefined, lng?: number | null, lat?: number | null) =>
    cid && isBuildingCid(cid.replace(/^osm:/, "")) ? href.sel(cid, lng, lat) : href.map(),
  building: (id: string) => `#/building/${encodeURIComponent(id)}`,
  candidate: (fid: number) => `#/candidate/${fid}`,
  company: (id: string) => `#/company/${encodeURIComponent(id)}`,
  /** 詳細ページ。位置を付けると、会社の情報がない建物（名前だけの建物など）でも、読み込み直したときに名前と所在地が出る（2027-01-02） */
  national: (cid: string, lng?: number | null, lat?: number | null) => `#/osm/${cid}${isBuildingCid(cid) ? posPart(lng, lat) : ""}`,
  about: () => "#/about",
  trivia: () => "#/trivia",
  reits: () => "#/reits",
  planned: () => "#/planned",
  brands: (kind: "mansion" | "office") => `#/brands/${kind}`,
  account: () => "#/account",
  admin: () => "#/admin",
  legal: (doc: "tokushoho" | "terms" | "privacy") => `#/legal/${doc}`,
};

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
