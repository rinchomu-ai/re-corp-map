import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { authErrorMessage, AuthProvider, validateCredentials } from "../src/auth/auth";
import { AccountPage } from "../src/pages/Account";
import { parseHash } from "../src/router";

afterEach(cleanup);

describe("会員登録の入力チェック", () => {
  it("メールアドレスの形式", () => {
    expect(validateCredentials("abc", "password1", "login")).toMatch(/形式/);
    expect(validateCredentials("a@b.jp", "password1", "login")).toBeNull();
  });
  it("登録は8文字以上", () => {
    expect(validateCredentials("a@b.jp", "short", "signup")).toMatch(/8文字/);
    expect(validateCredentials("a@b.jp", "longenough", "signup")).toBeNull();
  });
  it("エラーを日本語にする", () => {
    expect(authErrorMessage("Invalid login credentials")).toMatch(/違います/);
    expect(authErrorMessage("User already registered")).toMatch(/すでに登録/);
  });
});

describe("会員ページ", () => {
  it("#/account で開く", () => {
    expect(parseHash("#/account")).toEqual({ page: "account" });
  });
  it("接続先が未設定なら準備中と表示し、入力欄を出さない", () => {
    render(
      <AuthProvider>
        <AccountPage />
      </AuthProvider>,
    );
    expect(screen.getByText(/会員機能は準備中/)).toBeTruthy();
    expect(screen.queryByLabelText(/パスワード/)).toBeNull();
  });
});
