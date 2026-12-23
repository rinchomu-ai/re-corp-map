/**
 * 確認作業の閲覧か。確認作業なら、管理ページの「未会員の閲覧者数」「直近に見られた日時」に記録しない（2026-12-23）。
 * 使い捨てのブラウザで試すたびに新しい端末になり、人数が実際より多く出ていたため。無料の件数の上限は、これに関係なくかかる
 *
 * - このパソコンの確認用サーバー（localhost など）
 * - 公開ごとの確認用アドレス（<番号>.fudousanmap.pages.dev）
 * - 自動操作のブラウザ
 * - 印を付けたブラウザ：本番を ?nocount=1 を付けて1回開くと、そのブラウザは以後ずっと記録しない（?nocount=0 で戻す）
 */
const KEY = "rcm-nocount";

export function isTestVisit(loc: { hostname: string; search: string } = location, automated: boolean = navigator.webdriver === true): boolean {
  let marked = false;
  const q = new URLSearchParams(loc.search).get("nocount");
  try {
    if (q === "1") localStorage.setItem(KEY, "1");
    if (q === "0") localStorage.removeItem(KEY);
    marked = localStorage.getItem(KEY) === "1";
  } catch {
    marked = q === "1"; // 保存できないブラウザは、この1回だけ
  }
  const h = loc.hostname;
  return marked || automated || /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/.test(h) || /^[^.]+\.[^.]+\.pages\.dev$/.test(h);
}
