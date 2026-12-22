import { render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadOrHeal, MapBoundary } from "../src/components/MapBoundary";

const w = window as { __rcmHeal?: () => boolean };
afterEach(() => {
  delete w.__rcmHeal;
  vi.restoreAllMocks();
});

describe("地図のプログラムが読めないとき", () => {
  it("地図の所だけ知らせを出し、ほかの画面は残る", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Bad = lazy(() => loadOrHeal<{ default: () => null }>(() => Promise.reject(new TypeError("Failed to fetch"))));
    render(
      <>
        <h1>詳細ページ</h1>
        <MapBoundary>
          <Suspense fallback={null}>
            <Bad />
          </Suspense>
        </MapBoundary>
      </>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("地図を読み込めませんでした");
    expect(screen.getByText("詳細ページ")).toBeTruthy();
  });
  it("取り直しが始まったら、開き直すまで知らせを出さずに待つ", async () => {
    w.__rcmHeal = vi.fn(() => true);
    const r = await Promise.race([loadOrHeal(() => Promise.reject(new Error("x"))).then(() => "done", () => "error"), new Promise((f) => setTimeout(() => f("waiting"), 50))]);
    expect(r).toBe("waiting");
    expect(w.__rcmHeal).toHaveBeenCalledTimes(1);
  });
});
