import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * 開発・プレビュー用：NATIONAL_TILES_DIR の PMTiles を /tiles/<ファイル名> で配信する（HTTP Range 対応）。
 * 数GBのタイルを public/ に置かずに済ませるため。本番はオブジェクトストレージ等から配信する。
 */
function nationalTiles(dir: string | undefined): Plugin {
  const handler = (req: { url?: string; headers: Record<string, string | string[] | undefined> }, res: import("node:http").ServerResponse, next: () => void) => {
    if (!dir || !req.url?.startsWith("/tiles/")) return next();
    const file = join(dir, basename(decodeURIComponent(req.url.slice(7).split("?")[0])));
    if (!file.endsWith(".pmtiles") || !existsSync(file)) return next();
    const size = statSync(file).size;
    const range = /bytes=(\d+)-(\d*)/.exec(String(req.headers.range ?? ""));
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", "application/octet-stream");
    if (!range) {
      res.setHeader("Content-Length", size);
      return void createReadStream(file).pipe(res);
    }
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${size}`);
      return void res.end();
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", end - start + 1);
    createReadStream(file, { start, end }).pipe(res);
  };
  return {
    name: "national-tiles",
    configureServer: (s) => void s.middlewares.use(handler),
    configurePreviewServer: (s) => void s.middlewares.use(handler),
  };
}

/**
 * 地図の描画プログラム・建物候補・地図の見た目を、アプリ本体の解析を待たずに同時に読み始める（2026-12-22）。
 * 前は「本体を読む → 地図のプログラムを読む → 地図の見た目を読む」と順番待ちになっていた
 */
function preloadMap(styleUrl: string, v: string): Plugin {
  return {
    name: "preload-map",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.values(ctx.bundle ?? {});
        const chunk = files.find((f) => f.type === "chunk" && f.name === "MapView");
        if (!chunk || chunk.type !== "chunk") return [];
        const link = (attrs: Record<string, string | boolean>) => ({ tag: "link", attrs, injectTo: "head" as const });
        return [
          ...[chunk.fileName, ...chunk.imports].map((f) => link({ rel: "modulepreload", crossorigin: true, href: `/${f}` })),
          link({ rel: "preload", as: "fetch", crossorigin: "anonymous", href: styleUrl }),
          ...[`/data/candidates.geojson${v ? `?v=${v}` : ""}`, "/data/real/bundle.json", "/data/bt.json", `/data/hints/ix/dict.json${v ? `?v=${v}` : ""}`].map((href) => link({ rel: "preload", as: "fetch", crossorigin: "anonymous", href })),
        ];
      },
    },
  };
}

/** 公開データの中身から作る番号（src/data/dataVersion.ts が URL に付ける） */
function dataVersion(): string {
  const h = createHash("sha1");
  for (const f of ["public/data/hints/index.json", "public/data/name-overrides.json", "public/data/planned.json", "data/curated/building-places.json", "public/data/candidates.geojson", "public/data/trivia.json", "public/data/facility-groups.json"]) if (existsSync(f)) h.update(readFileSync(f));
  return h.digest("hex").slice(0, 10);
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const v = command === "build" ? dataVersion() : "";
  return {
    define: { __DATA_V__: JSON.stringify(v) },
    plugins: [react(), nationalTiles(env.NATIONAL_TILES_DIR), preloadMap(env.VITE_BASEMAP_STYLE_URL || "https://tiles.openfreemap.org/styles/positron", v)],
    worker: { format: "es" },
    // 自分の端末から Tailscale Serve（https://<PC名>.<tailnet>.ts.net）経由で開くため。サーバー自体は 127.0.0.1 のみで待ち受ける
    preview: { allowedHosts: [".ts.net"] },
    test: {
      environment: "jsdom",
      include: ["tests/**/*.test.{ts,tsx}"],
    },
  };
});
