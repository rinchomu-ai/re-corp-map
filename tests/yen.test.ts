import { describe, expect, it } from "vitest";
import { parseYen } from "../scripts/lib/yen";

describe("売上高の読み取り", () => {
  it.each([
    ["連結：2兆1,008億70百万円<br />（2022年3月期）", 2.10087e12],
    ["1兆3,000億円", 1.3e12],
    ["5,678百万円（2023年12月期）", 5.678e9],
    ["単体：123億4,500万円", 1.2345e10],
    ["123,456千円", 1.23456e8],
    ["2023年3月期：8,000億円", 8e11],
  ])("%s", (raw, yen) => {
    expect(parseYen(raw)).toBeCloseTo(yen, -3);
  });
  it("円がなければ null", () => expect(parseYen("非公開")).toBeNull());
});
