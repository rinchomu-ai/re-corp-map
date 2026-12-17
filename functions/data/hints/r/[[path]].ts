/**
 * 建物の詳細（出典URL・注意書き）のファイルは直接は開けない。画面は /api/detail に聞く（無料の件数をサーバーで確かめるため。2026-12-17）
 * /api/detail は env.ASSETS から読むので、この関数を通らない
 */
export const onRequest = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
