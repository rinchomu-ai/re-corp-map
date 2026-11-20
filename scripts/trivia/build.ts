/**
 * 豆知識を検査して配信用に書き出す
 *   data/curated/trivia.json → public/data/trivia.json
 * 使い方: npx tsx scripts/trivia/build.ts   （npm run publish:data からも呼ばれる）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateTrivia, type TriviaFile } from "../../src/domain/trivia";

export function buildTrivia(root = process.cwd()) {
  const f = JSON.parse(readFileSync(join(root, "data/curated/trivia.json"), "utf8")) as TriviaFile;
  const errs = validateTrivia(f);
  if (errs.length) throw new Error(`豆知識の検査で${errs.length}件の問題:\n${errs.join("\n")}`);
  const used = new Set(f.items.map((i) => i.video));
  const out: TriviaFile = { videos: Object.fromEntries(Object.entries(f.videos).filter(([k]) => used.has(k))), items: f.items };
  writeFileSync(join(root, "public/data/trivia.json"), JSON.stringify(out));
  const placed = f.items.filter((i) => i.cids.length).length;
  return { trivia: f.items.length, placed, unplaced: f.items.length - placed, buildings: new Set(f.items.flatMap((i) => i.cids)).size };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/trivia/build.ts")) console.log(buildTrivia());
