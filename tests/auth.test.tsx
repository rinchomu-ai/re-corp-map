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
    expect(authErrorMessage("For security purposes, you can only request this after 42 seconds.")).toMatch(/42秒/);
    expect(authErrorMessage("email rate limit exceeded")).toMatch(/1時間/);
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

import { LoginGate } from "../src/auth/LoginGate";

describe("会員限定モード", () => {
  it("オフなら誰でも中身が見える", () => {
    render(
      <AuthProvider>
        <LoginGate required={false}>
          <p>地図</p>
        </LoginGate>
      </AuthProvider>,
    );
    expect(screen.getByText("地図")).toBeTruthy();
  });
  it("オンで会員機能が未設定なら、中身を見せず案内を出す", () => {
    render(
      <AuthProvider>
        <LoginGate required>
          <p>地図</p>
        </LoginGate>
      </AuthProvider>,
    );
    expect(screen.queryByText("地図")).toBeNull();
    expect(screen.getByText(/会員限定です/)).toBeTruthy();
  });
});

import { isPaidStatus } from "../src/auth/auth";
describe("有料プランの判定", () => {
  it("Stripe の active・trialing だけを有料とみなす", () => {
    expect(isPaidStatus("active")).toBe(true);
    expect(isPaidStatus("trialing")).toBe(true);
    expect(isPaidStatus("past_due")).toBe(false);
    expect(isPaidStatus("canceled")).toBe(false);
    expect(isPaidStatus(null)).toBe(false);
  });
});
