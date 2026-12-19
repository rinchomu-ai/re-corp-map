import { useEffect, useState } from "react";

export type Route =
  | { page: "map"; sel?: string }
  | { page: "building"; id: string }
  | { page: "candidate"; fid: number }
  | { page: "company"; id: string }
  | { page: "national"; cid: string }
  | { page: "about" }
  | { page: "trivia" }
  | { page: "reits" }
  | { page: "planned" }
  | { page: "brands"; kind: "mansion" | "office" }
  | { page: "account" }
  | { page: "admin" }
  | { page: "legal"; doc: "tokushoho" | "terms" | "privacy" };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const [kind, raw, rest] = h.split("/");
  if (kind === "osm" && (raw === "way" || raw === "relation") && rest && /^\d+$/.test(rest))
    return { page: "national", cid: `${raw}/${rest}` };
  if (kind === "sel" && (raw === "way" || raw === "relation") && rest && /^\d+$/.test(rest)) return { page: "map", sel: `${raw}/${rest}` };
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

export const href = {
  map: () => "#/",
  /** 地図でその建物を選んだ状態（共有用。cid は "way/123" など） */
  sel: (cid: string) => `#/sel/${cid}`,
  building: (id: string) => `#/building/${encodeURIComponent(id)}`,
  candidate: (fid: number) => `#/candidate/${fid}`,
  company: (id: string) => `#/company/${encodeURIComponent(id)}`,
  national: (cid: string) => `#/osm/${cid}`,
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
