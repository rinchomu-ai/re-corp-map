import { afterEach, describe, expect, it, vi } from "vitest";
import { countInRange, isPasswordPwned, sha1Hex } from "../src/auth/pwned";

afterEach(() => vi.unstubAllGlobals());

describe("pwned", () => {
  it("SHA-1（password）", async () => {
    expect(await sha1Hex("password")).toBe("5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
  });
  it("range本文から回数を取る・パディング(0)は0", () => {
    const body = "AAAA:3\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\nBBBB:0";
    expect(countInRange(body, "1E4C9B93F3F0682250B6CF8331B7EE68FD8")).toBe(9545824);
    expect(countInRange(body, "BBBB")).toBe(0);
    expect(countInRange(body, "CCCC")).toBe(0);
  });
  it("漏れていれば true・先頭5文字とAdd-Paddingだけ送る", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, text: async () => "1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\nX:0" });
    vi.stubGlobal("fetch", f);
    expect(await isPasswordPwned("password")).toBe(true);
    expect(f.mock.calls[0][0]).toBe("https://api.pwnedpasswords.com/range/5BAA6");
    expect(f.mock.calls[0][1].headers["Add-Padding"]).toBe("true");
  });
  it("一覧になければ false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => "ABC:5" }));
    expect(await isPasswordPwned("password")).toBe(false);
  });
  it("通信失敗・HTTPエラーは通す", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
    expect(await isPasswordPwned("password")).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, text: async () => "" }));
    expect(await isPasswordPwned("password")).toBe(false);
  });
});
