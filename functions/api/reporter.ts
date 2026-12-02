/**
 * 指摘を送る人の扱い（2026-12-03）
 *   GET /api/reporter   { trusted, admin }。trusted なら指摘の項目に「確実（確認なしですぐ反映）」を出す。admin なら最初からオン
 *     trusted は管理者か、管理者が付けた会員（trusted_reporters 表）。ログインしていなければ false
 */
import { json, trustedReporter, type Ctx } from "./_lib";

export async function onRequestGet({ request, env }: Ctx) {
  const t = await trustedReporter(request, env);
  return json({ trusted: !!t, admin: !!t?.admin });
}
