/**
 * 右下の地図操作ボタン（MapLibre 標準の代わり）
 *
 * - 3D/2D：押すたびに「斜めから見る（3D）」と「真上から見る（2D）」を切り替える
 * - 現在地：押すたびに現在地を取り直して移動し、青い丸で表示する。取れないときは理由を知らせ、ボタンは押せるまま
 *   （標準の GeolocateControl は一度位置情報を断られると再読み込みまで押せなくなるため使わない）
 * 位置はこの端末の中だけで使い、どこにも送らない
 */
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";

export const PITCH_3D = 55;

/** 3D/2D の切り替え先（いまの傾きから決める） */
export function nextPitch(current: number): number {
  return current > 10 ? 0 : PITCH_3D;
}

/** 位置情報のエラーを日本語の案内にする */
export function geolocationErrorMessage(code: number | undefined): string {
  if (code === 1)
    return "現在地の利用が許可されていません。ブラウザの設定で、このサイトの位置情報を「許可」にしてから、もう一度押してください。";
  if (code === 3) return "現在地の取得に時間がかかっています。電波のよい場所で、もう一度押してください。";
  return "現在地を取得できませんでした。もう一度押してください。";
}

function button(cls: string, label: string, html: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `rcm-ctrl ${cls}`;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = html;
  b.addEventListener("click", onClick);
  return b;
}

/** 3D/2D 切り替えボタン */
export class PitchToggleControl implements maplibregl.IControl {
  private map?: MLMap;
  private container?: HTMLDivElement;
  private btn?: HTMLButtonElement;
  /** 次に向かう傾き。アニメーション中に続けて押しても、押した回数どおりに交互に切り替わるよう自分で持つ */
  private target = 0;
  private render() {
    if (!this.btn) return;
    const is3d = this.target > 10;
    // ボタンには「押すとどうなるか」を書く
    this.btn.textContent = is3d ? "2D" : "3D";
    const label = is3d ? "真上から見る（2D）" : "斜めから見る（3D）";
    this.btn.title = label;
    this.btn.setAttribute("aria-label", label);
  }
  /** 指で傾けたときなど、ボタン以外で傾きが変わったら表示を合わせる */
  private sync = () => {
    if (!this.map) return;
    this.target = this.map.getPitch();
    this.render();
  };
  onAdd(map: MLMap) {
    this.map = map;
    this.target = map.getPitch();
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this.btn = button("rcm-ctrl-pitch", "", "", () => {
      this.target = nextPitch(this.target);
      this.render();
      map.easeTo({ pitch: this.target, duration: 500 });
    });
    this.container.appendChild(this.btn);
    map.on("pitchend", (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) this.sync(); // 指の操作で傾いたときだけ合わせる
    });
    this.render();
    return this.container;
  }
  onRemove() {
    this.container?.remove();
    this.map = undefined;
  }
}

/** 現在地ボタン（押すたびに取り直す・青い丸で表示） */
export class LocateControl implements maplibregl.IControl {
  private map?: MLMap;
  private container?: HTMLDivElement;
  private btn?: HTMLButtonElement;
  private dot?: maplibregl.Marker;
  private busy = false;
  constructor(private onError: (msg: string) => void) {}

  /** 現在地の青い丸を出す（起動時に許可されたときにも使う） */
  showDot(lng: number, lat: number) {
    if (!this.map) return;
    if (!this.dot) {
      const el = document.createElement("div");
      el.className = "rcm-user-dot";
      el.setAttribute("aria-label", "現在地");
      this.dot = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(this.map);
    } else this.dot.setLngLat([lng, lat]);
  }

  onAdd(map: MLMap) {
    this.map = map;
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const icon =
      '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    this.btn = button("rcm-ctrl-locate", "現在地を表示", icon, () => this.locate());
    this.container.appendChild(this.btn);
    return this.container;
  }

  /**
   * 現在地を取って移動する。silent（起動時の自動）では、断られても案内を出さず、日本国外なら移動しない
   */
  locate(opts: { silent?: boolean; accept?: (lng: number, lat: number) => boolean } = {}) {
    const map = this.map;
    if (!map || this.busy) return;
    if (!("geolocation" in navigator)) return opts.silent ? undefined : this.onError("このブラウザでは現在地を使えません。");
    this.busy = true;
    this.btn?.classList.add("rcm-ctrl--waiting");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.busy = false;
        this.btn?.classList.remove("rcm-ctrl--waiting");
        const { longitude: lng, latitude: lat } = pos.coords;
        this.showDot(lng, lat);
        if (opts.accept && !opts.accept(lng, lat)) return;
        map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 16), essential: true });
      },
      (err) => {
        this.busy = false;
        this.btn?.classList.remove("rcm-ctrl--waiting");
        if (!opts.silent) this.onError(geolocationErrorMessage(err?.code));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  }

  onRemove() {
    this.dot?.remove();
    this.container?.remove();
    this.map = undefined;
  }
}
