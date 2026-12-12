import { useEffect, useState } from "react";
import { syncPlan, useAuth } from "../auth/auth";

/** 決済の完了後（アドレスに ?paid=1 が付いて戻ってきたとき）に、「有料プランになりました」の確認を出す */
export function PaidWelcome() {
  const { paid, userId, planLoaded, refreshPlan } = useAuth();
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).get("paid") === "1");

  // 通知（Webhook）より先に戻ってきた場合に備えて、契約を問い合わせ直す
  useEffect(() => {
    if (!open || !userId || !planLoaded || paid) return;
    void syncPlan().then(() => refreshPlan());
  }, [open, userId, planLoaded, paid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const close = () => {
    const u = new URL(location.href);
    u.searchParams.delete("paid");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    setOpen(false);
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="有料プランのご案内" style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(0,0,0,.45)", display: "grid", placeItems: "center", padding: 16 }}>
      <div style={{ background: "#fff", color: "#222", borderRadius: 12, padding: "24px 22px", maxWidth: 380, width: "100%", boxShadow: "0 8px 30px rgba(0,0,0,.3)" }}>
        <h2 style={{ margin: "0 0 10px", fontSize: 18 }}>{paid ? "ご登録ありがとうございます" : "お支払いを確認しています…"}</h2>
        {paid ? (
          <>
            <p style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 600 }}>有料プランが始まりました。</p>
            <ul style={{ margin: "0 0 10px", paddingLeft: 20, fontSize: 14, lineHeight: 1.7 }}>
              <li>建物の施工・開発などの会社情報を、回数の制限なく見られます</li>
              <li>会社での絞り込みを、地図にすべて表示できます</li>
            </ul>
            <p style={{ margin: "0 0 16px", fontSize: 12, color: "#666" }}>契約の確認や解約は、いつでもマイページからできます。</p>
          </>
        ) : (
          <p style={{ margin: "0 0 16px", fontSize: 14 }}>反映まで、数秒かかることがあります。このまま閉じても、あとで自動で切り替わります。</p>
        )}
        <button type="button" onClick={close} style={{ width: "100%", padding: "10px 0", fontSize: 15, borderRadius: 8, border: 0, background: "#1a73e8", color: "#fff", cursor: "pointer" }}>
          OK
        </button>
      </div>
    </div>
  );
}
