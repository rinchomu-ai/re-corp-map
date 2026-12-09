import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SearchBox } from "../src/components/SearchBox";

const noop = () => {};
const props = { buildings: [], companies: [], candidates: [], companyCounts: new Map(), onBuilding: noop, onCandidate: noop, onCompanyFilter: noop, onCompanyDetail: noop, onPlace: noop, gsiEnabled: false };

afterEach(cleanup);

describe("検索候補", () => {
  it("検索欄の外を押すと候補が閉じ、入力した文字は残る", () => {
    render(
      <div>
        <SearchBox {...props} />
        <div data-testid="outside">地図</div>
      </div>,
    );
    const input = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "ほげ" } });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    fireEvent.pointerDown(screen.getByTestId("outside"));
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.value).toBe("ほげ");
  });
  it("検索欄の中を押しても閉じない", () => {
    render(<SearchBox {...props} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "ほげ" } });
    fireEvent.pointerDown(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
  });
});
