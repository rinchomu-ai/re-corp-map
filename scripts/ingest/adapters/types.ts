import type { BuildingCandidate } from "../../lib/candidate";

/** ソース別アダプター共通IF。特定ソースの仕様変更・停止時に差し替えられるよう分離する */
export interface IngestContext {
  bbox: [number, number, number, number]; // [w,s,e,n]
  userAgent: string;
  now: string;
  log: (msg: string) => void;
}

export interface IngestResult {
  source_dataset: string;
  source_version_or_date: string;
  candidates: BuildingCandidate[];
  /** 個別地物の変換失敗など（処理全体は止めない） */
  errors: { feature: string; error: string }[];
  /** 生データの保存先（任意） */
  raw?: unknown;
  meta?: Record<string, unknown>;
}

export interface SourceAdapter {
  id: string;
  /** sources.json のライセンス確認が `approved` でないと実行しない */
  licenseKey: string;
  fetch(ctx: IngestContext): Promise<IngestResult>;
}
