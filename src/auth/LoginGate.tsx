/**
 * 会員限定モード：VITE_REQUIRE_LOGIN=true のとき、ログインしていない人には地図を見せずログイン画面を出す
 *
 * - 既定はオフ（誰でも見られる）
 * - これは画面上の制限。データファイル（/data/*.json）やタイルの URL を直接開けば見えてしまうため、
 *   本当に会員だけに限るには、サーバー側（Cloudflare Pages Functions など）でログインを確かめる仕組みが別に要る（docs/公開手順.md 参照）
 */
import { AccountPage } from "../pages/Account";
import { useAuth } from "./auth";

export const REQUIRE_LOGIN = import.meta.env?.VITE_REQUIRE_LOGIN === "true";

export function LoginGate({ children, required = REQUIRE_LOGIN }: { children: React.ReactNode; required?: boolean }) {
  const auth = useAuth();
  if (!required) return <>{children}</>;
  if (!auth.configured)
    return (
      <div className="page">
        <div className="page__body">
          <p>この地図は会員限定です。会員機能の接続先が未設定のため、現在は利用できません。</p>
        </div>
      </div>
    );
  if (auth.loading)
    return (
      <div className="page">
        <div className="page__body">
          <p className="muted">読み込み中…</p>
        </div>
      </div>
    );
  if (!auth.email)
    return (
      <>
        <div className="gate__note">この地図は会員限定です。会員登録またはログインしてください。</div>
        <AccountPage />
      </>
    );
  return <>{children}</>;
}
