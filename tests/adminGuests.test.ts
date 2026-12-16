import { describe, expect, it } from "vitest";
import { validDeviceId } from "../functions/api/admin-guests";

describe("自分の端末の番号の検査", () => {
  it("端末の番号（UUID）は通す", () => expect(validDeviceId(crypto.randomUUID())).toBe(true));
  it("ip: 始まり・短すぎ・記号入りは通さない", () => {
    expect(validDeviceId("ip:0123456789abcdef")).toBe(false);
    expect(validDeviceId("abc")).toBe(false);
    expect(validDeviceId("abcdefgh&x=1")).toBe(false);
    expect(validDeviceId(undefined)).toBe(false);
  });
});
