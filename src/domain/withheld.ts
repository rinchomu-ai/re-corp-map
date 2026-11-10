/** 出典URLが非公開扱いのサイト（ドメインまたはそのサブドメイン）か */
export function isWithheldUrl(url: string | null | undefined, domains: string[]): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return domains.some((d) => host === d || host.endsWith("." + d));
}
