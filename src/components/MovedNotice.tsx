import { useState } from "react";

const NEW_URL = "https://fudousanmap.pages.dev";

/** 旧サイト（re-corp-map.pages.dev）を開いた人に、新しいアドレスを案内する。新サイトでは何も出さない */
export function MovedNotice() {
  const [closed, setClosed] = useState(false);
  if (closed || location.hostname !== "re-corp-map.pages.dev") return null;
  return (
    <div role="status" style={{ position: "fixed", left: 8, right: 8, bottom: 8, zIndex: 2500, background: "#1a73e8", color: "#fff", borderRadius: 10, padding: "10px 12px", fontSize: 13, display: "flex", gap: 10, alignItems: "center", boxShadow: "0 4px 16px rgba(0,0,0,.3)" }}>
      <span style={{ flex: 1 }}>
        サイトのアドレスが変わりました。これからは <a href={`${NEW_URL}${location.hash}`} style={{ color: "#fff", fontWeight: 700 }}>fudousanmap.pages.dev</a> をご利用ください（ログイン情報はそのまま使えます）。
      </span>
      <button type="button" onClick={() => setClosed(true)} aria-label="閉じる" style={{ background: "transparent", border: 0, color: "#fff", fontSize: 18, cursor: "pointer" }}>
        ×
      </button>
    </div>
  );
}
