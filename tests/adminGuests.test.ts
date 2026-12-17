import { describe, expect, it } from "vitest";
import { RECENT_VIEWS, recentViewsQuery, validDeviceId } from "../functions/api/admin-guests";
import { jstDateTime } from "../src/pages/AdminGuests";

describe("直近に見られた日時", () => {
  it("件数は1か所の定数（いまは10）で、新しい順・ip: を除いて読む", () => {
    expect(RECENT_VIEWS).toBe(10);
    const q = recentViewsQuery([]);
    expect(q).toContain("order=viewed_at.desc");
    expect(q).toContain("limit=10");
    expect(q).toContain("visitor_id=not.like.ip:*");
    expect(q).not.toContain("not.in");
  });
  it("自分の端末は除き、変な番号は問い合わせに入れない", () => {
    const id = crypto.randomUUID();
    const q = recentViewsQuery([id, "abcdefgh&x=1"], 3);
    expect(q).toContain(`visitor_id=not.in.(${id})`);
    expect(q).not.toContain("&x=1");
    expect(q).toContain("limit=3");
  });
  it("日時は日本時間で出す", () => expect(jstDateTime("2026-12-16T15:05:00Z")).toBe("2026/12/17 00:05"));
});

describe("自分の端末の番号の検査", () => {
  it("端末の番号（UUID）は通す", () => expect(validDeviceId(crypto.randomUUID())).toBe(true));
  it("ip: 始まり・短すぎ・記号入りは通さない", () => {
    expect(validDeviceId("ip:0123456789abcdef")).toBe(false);
    expect(validDeviceId("abc")).toBe(false);
    expect(validDeviceId("abcdefgh&x=1")).toBe(false);
    expect(validDeviceId(undefined)).toBe(false);
  });
});
