import { createReadStream, existsSync, statSync } from "node:fs";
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), nationalTiles(env.NATIONAL_TILES_DIR)],
    worker: { format: "es" },
    // 自分の端末から Tailscale Serve（https://<PC名>.<tailnet>.ts.net）経由で開くため。サーバー自体は 127.0.0.1 のみで待ち受ける
    preview: { allowedHosts: [".ts.net"] },
    test: {
      environment: "jsdom",
      include: ["tests/**/*.test.{ts,tsx}"],
    },
  };
});
