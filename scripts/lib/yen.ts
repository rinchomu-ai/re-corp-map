/**
 * 「連結：2兆1,008億70百万円（2022年3月期）」のような日本語の金額表記を円に換算する。
 * 最初の「円」までに出てくる「数字＋単位」を合計する（年・月・期などの数字は無視）。
 */
const UNIT: Record<string, number> = { 兆: 1e12, 億: 1e8, 千万: 1e7, 百万: 1e6, 万: 1e4, 千: 1e3 };

export function parseYen(raw: string): number | null {
  const s = raw
    .normalize("NFKC")
    .replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>|<br\s*\/?>/g, " ")
    .replace(/\{\{[^}]*\}\}|\[\[|\]\]|'''?/g, "")
    .replace(/(\d),(?=\d{3})/g, "$1");
  const end = s.indexOf("円");
  if (end < 0) return null;
  const head = s.slice(0, end);
  let total = 0;
  let found = false;
  for (const m of head.matchAll(/(\d+(?:\.\d+)?)\s*(兆|億|千万|百万|万|千)?(年|月|期|日)?/g)) {
    if (m[3]) continue; // 年・月・期・日 の数字
    total += Number(m[1]) * (m[2] ? UNIT[m[2]] : 1);
    found = true;
  }
  return found && total > 0 ? total : null;
}
