import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTriviaIndex, toSeconds, validateTrivia, videoAt, type TriviaFile } from "../src/domain/trivia";

describe("豆知識", () => {
  it("時刻を秒にして動画URLに付ける", () => {
    expect(toSeconds("02:06")).toBe(126);
    expect(toSeconds("1:02:03")).toBe(3723);
    expect(toSeconds("2分")).toBeNull();
    expect(videoAt({ title: "", url: "https://www.youtube.com/watch?v=x", added_at: "" }, "01:03")).toBe("https://www.youtube.com/watch?v=x&t=63s");
  });
  it("元データに問題がない（出典の動画・時刻・建物IDの形式）", () => {
    const f = JSON.parse(readFileSync("data/curated/trivia.json", "utf8")) as TriviaFile;
    expect(validateTrivia(f)).toEqual([]);
    expect(buildTriviaIndex(f).get("way/929171294")?.length).toBeGreaterThan(0);
  });
  it("利用者の指摘から入れた豆知識は、時刻がなくてもよい（動画は時刻が要る）", () => {
    const item = { id: "a", cids: ["way/1"], name: "ビル", text: "話", video: "v", t: "" };
    const file = (kind?: "report"): TriviaFile => ({ videos: { v: { title: "資料", url: "https://example.com/", added_at: "2026-12-29", kind } }, items: [item] });
    expect(validateTrivia(file("report"))).toEqual([]);
    expect(validateTrivia(file())).toHaveLength(1);
  });
});
