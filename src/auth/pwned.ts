/**
 * 漏れたパスワードの検査（Have I Been Pwned の Pwned Passwords・k-匿名性）。
 * 送るのは SHA-1 の先頭5文字だけ。パスワードも SHA-1 全体も外に出ない。
 * 基準：出現回数が1回以上なら拒否（安全側。1回でも漏れたものは攻撃者の辞書に入るため）。
 * 失敗・3秒超過のときは false（通す）。正規の利用者を締め出さない。
 */
export const PWNED_MESSAGE = "このパスワードは安全性が低い可能性があります。別のパスワードにしてください";

export async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** range API の本文（SUFFIX:回数 の行）から、残りのハッシュの出現回数を返す。パディング行（回数0）は無視 */
export function countInRange(body: string, suffix: string): number {
  for (const line of body.split(/\r?\n/)) {
    const [s, n] = line.trim().split(":");
    if (s && s.toUpperCase() === suffix) return Number(n) || 0;
  }
  return 0;
}

export async function isPasswordPwned(password: string, timeoutMs = 3000, minCount = 1): Promise<boolean> {
  try {
    const hash = await sha1Hex(password);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    return countInRange(await res.text(), hash.slice(5)) >= minCount;
  } catch {
    return false;
  }
}
