import { describe, expect, it } from "vitest";
import { isUserMissing } from "../functions/api/_lib";

describe("isUserMissing", () => {
  it("外部キー違反(409/23503)だけ true", () => {
    expect(isUserMissing(409, JSON.stringify({ code: "23503", message: "violates foreign key" }))).toBe(true);
    expect(isUserMissing(409, JSON.stringify({ code: "23505" }))).toBe(false);
    expect(isUserMissing(500, JSON.stringify({ code: "23503" }))).toBe(false);
    expect(isUserMissing(503, "down")).toBe(false);
  });
});
