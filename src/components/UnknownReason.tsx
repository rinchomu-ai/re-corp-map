import { useHints } from "./Hints";
import { useBuildingOverride } from "../data/overrides";
import { reasonLines, useSearched } from "../domain/unknownReasons";

/** 会社などが分からない理由（書かれた理由 → 調べた記録 → まだ調べていない）。理由がなければ何も出さない */
export function UnknownReason({ cid, hasName }: { cid: string; hasName: boolean }) {
  const items = useHints(cid)?.items ?? [];
  const ov = useBuildingOverride(cid);
  const searched = useSearched(cid);
  if (searched === undefined) return null;
  const lines = reasonLines({ roles: new Set(items.map((i) => i.role as string)), hasName, written: ov?.reasons ?? [], searched });
  if (!lines.length) return null;
  return (
    <dl className="kv">
      <dt>わからない理由</dt>
      <dd className="muted">
        {lines.map((t) => (
          <div key={t}>{t}</div>
        ))}
      </dd>
    </dl>
  );
}
