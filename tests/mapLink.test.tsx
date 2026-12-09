import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MapLink, mapUrl } from "../src/components/Address";

describe("Googleマップのリンク", () => {
  it("緯度,経度の順でその位置を開くURLになる", () => {
    expect(mapUrl(139.7671, 35.6812)).toBe("https://www.google.com/maps/search/?api=1&query=35.681200,139.767100");
  });
  it("別タブで開くリンクが出る", () => {
    render(<MapLink lng={139.7671} lat={35.6812} />);
    const a = screen.getByRole("link", { name: "Googleマップ" });
    expect(a.getAttribute("href")).toContain("query=35.681200,139.767100");
    expect(a.getAttribute("target")).toBe("_blank");
  });
});
