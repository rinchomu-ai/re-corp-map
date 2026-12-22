/** 地図のプログラムが読めない・落ちたときも、画面全体を消さず、検索や詳細ページは使えるままにする（2026-12-23） */
import { Component, type ReactNode } from "react";

/** 読み込みに失敗したら、取り直して開き直す（index.html の __rcmHeal）。直前に開き直したばかりなら、あきらめて知らせを出す */
export function loadOrHeal<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((e: unknown) => {
    const heal = (window as { __rcmHeal?: () => boolean }).__rcmHeal;
    if (heal?.()) return new Promise<T>(() => {}); // もうすぐ開き直す
    throw e;
  });
}

export class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" style={{ position: "absolute", inset: 0, display: "grid", placeContent: "center", justifyItems: "center", gap: 12 }}>
        <p>地図を読み込めませんでした。</p>
        <button className="btn" onClick={() => location.reload()}>
          もう一度読み込む
        </button>
      </div>
    );
  }
}
