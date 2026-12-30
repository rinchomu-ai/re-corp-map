/** 検索用ページの元データは、まとめて直接は開けない（ページは functions/b・functions/area が ASSETS から読む） */
export const onRequest = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
