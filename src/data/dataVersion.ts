/**
 * 公開データ（data/…）の URL。中身が変わると番号が変わる ?v= を付ける（番号は vite.config.ts が組み立てのときに作る。2026-12-22）
 * ブラウザは data/ を1時間覚えるので、付けないと公開の直後に新旧の会社データが混ざり、会社番号がずれて違う会社名が出るおそれがある
 */
const V = (import.meta.env.VITE_DATA_V as string | undefined) ?? "";
export const versioned = (url: string) => (V ? `${url}?v=${V}` : url);
