/**
 * 建物候補インポート処理：取得 → 正規化 → 重複候補検出 → 差分 → 保存 → 実行記録
 *   npm run ingest:osm
 *   npm run ingest:plateau-catalog
 *
 * 出力:
 *   data/ingest/<source>/candidates.json  最新スナップショット（建物候補レイヤー）
 *   data/ingest/<source>/previous.json    1つ前のスナップショット
 *   data/ingest/<source>/diff-<ts>.json    差分
 *   data/ingest/runs.json                  実行記録（エラー含む）
 *
 * 企業関係はここでは一切扱わない（レイヤー分離）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { INITIAL_AREA_BBOX } from "../../src/domain/area";
import { detectDuplicates, diffCandidates, type BuildingCandidate } from "../lib/candidate";
import { osmOverpassAdapter } from "./adapters/osm-overpass";
import { plateauCatalogAdapter } from "./adapters/plateau-catalog";
import type { SourceAdapter } from "./adapters/types";

const ADAPTERS: Record<string, SourceAdapter> = {
  osm: osmOverpassAdapter,
  "plateau-catalog": plateauCatalogAdapter,
};

const ROOT = join(import.meta.dirname, "..", "..");
const readJSON = <T>(p: string, fallback: T): T => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : fallback);
const writeJSON = (p: string, v: unknown, pretty = true) => writeFileSync(p, JSON.stringify(v, null, pretty ? 2 : 0) + "\n");

async function main() {
  const which = process.argv[2];
  const adapter = ADAPTERS[which];
  if (!adapter) throw new Error(`unknown source: ${which}. one of ${Object.keys(ADAPTERS).join(", ")}`);

  const sources = readJSON<Record<string, { approval?: string }>>(join(ROOT, "data/sources/sources.json"), {});
  const approval = sources[adapter.licenseKey]?.approval ?? "";
  if (!approval.startsWith("approved")) {
    throw new Error(`ソース ${adapter.licenseKey} はライセンス確認が承認されていないため取り込みません`);
  }

  const now = new Date().toISOString();
  const runsPath = join(ROOT, "data/ingest/runs.json");
  const runs = readJSON<unknown[]>(runsPath, []);
  const run: Record<string, unknown> = { source: adapter.id, started_at: now, bbox: INITIAL_AREA_BBOX };

  try {
    const result = await adapter.fetch({
      bbox: INITIAL_AREA_BBOX,
      userAgent: process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1",
      now,
      log: (m) => console.log(`[${adapter.id}] ${m}`),
    });
    const dir = join(ROOT, "data/ingest", result.source_dataset);
    mkdirSync(dir, { recursive: true });

    let diff = null;
    if (result.candidates.length) {
      const dups = detectDuplicates(result.candidates);
      for (const c of result.candidates) {
        const d = dups.get(c.candidate_id);
        if (d) {
          c.duplicate_cluster_id = d;
          c.coverage_status = "needs_review";
        }
      }
      const curPath = join(dir, "candidates.json");
      const prev = readJSON<{ version: string; candidates: BuildingCandidate[] } | null>(curPath, null);
      diff = diffCandidates(prev?.candidates ?? [], result.candidates, result.source_dataset, result.source_version_or_date, prev?.version ?? null);
      if (prev) renameSync(curPath, join(dir, "previous.json"));
      writeJSON(curPath, { version: result.source_version_or_date, ingested_at: now, bbox: INITIAL_AREA_BBOX, candidates: result.candidates }, false);
      writeJSON(join(dir, `diff-${now.replace(/[:.]/g, "-")}.json`), diff);
      run.duplicate_candidates = dups.size;
    }
    if (result.meta) writeJSON(join(dir, "meta.json"), { fetched_at: now, ...result.meta });

    Object.assign(run, {
      finished_at: new Date().toISOString(),
      status: "ok",
      source_version: result.source_version_or_date,
      candidate_count: result.candidates.length,
      error_count: result.errors.length,
      errors_sample: result.errors.slice(0, 20),
      diff: diff && { added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length, unchanged: diff.unchanged_count },
    });
    console.log(JSON.stringify(run, null, 2));
  } catch (e) {
    Object.assign(run, { finished_at: new Date().toISOString(), status: "failed", error: String(e) });
    console.error(run);
    process.exitCode = 1;
  } finally {
    runs.push(run);
    writeJSON(runsPath, runs);
  }
}

main();
