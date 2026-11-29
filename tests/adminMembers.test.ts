import { describe, expect, it } from "vitest";
import { grantActive as grantActiveServer } from "../functions/api/_lib";
import { grantActive } from "../src/auth/auth";
import { accountsCsv, type Account } from "../src/pages/Admin";

const nov30 = Date.UTC(2026, 10, 30, 3); // 日本時間 2026-11-30 12:00

describe("有料プランの無料付与", () => {
  it("期限なしはいつでも有効、期限の日までは有効、過ぎたら無効（日本時間）", () => {
    for (const f of [grantActive, grantActiveServer]) {
      expect(f(null, nov30)).toBe(true);
      expect(f("2026-11-30", nov30)).toBe(true);
      expect(f("2026-11-29", nov30)).toBe(false);
    }
  });
  it("付与がない会員は無料のまま（サーバー側）", () => {
    expect(grantActiveServer(undefined, nov30)).toBe(false);
  });
});

describe("会員の一覧の CSV", () => {
  const base: Account = {
    id: "u1",
    email: "a@example.com",
    email_confirmed: true,
    banned: false,
    grant: null,
    plan: "free",
    status: null,
    month_views: 3,
    total_views: 10,
    created_at: "2026-11-01T00:00:00Z",
    last_sign_in_at: null,
  };
  it("見出し・BOM・値が入り、カンマを含む値は囲む", () => {
    const csv = accountsCsv([base, { ...base, id: "u2", email: "b,c@example.com", plan: "paid", grant: { until: null, active: true }, banned: true }], "2026-11");
    expect(csv.startsWith("﻿メールアドレス,プラン")).toBe(true);
    const lines = csv.split("\r\n");
    expect(lines[1]).toBe("a@example.com,無料,,,済,,3,10,2026-11-01,");
    expect(lines[2].startsWith('"b,c@example.com",有料,,期限なし,済,停止中')).toBe(true);
  });
});
