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
});
