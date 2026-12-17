/**
 * 右下の地図操作ボタン（MapLibre 標準の代わり）
 *
 * - 3D/2D：押すたびに「斜めから見る（3D）」と「真上から見る（2D）」を切り替える
 * - 現在地：押すたびに現在地を取り直して移動し、青い丸で表示する。取れないときは理由を知らせ、ボタンは押せるまま
 *   （標準の GeolocateControl は一度位置情報を断られると再読み込みまで押せなくなるため使わない）
 *   向き（移動中の進行方向、なければスマホの向き）が分かるときは、青い丸に矢印を付ける
 * 位置はこの端末の中だけで使い、どこにも送らない
 */
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";
import { arrowRotation, headingFromCoords, headingFromOrientation, offsetLngLat, pickHeading, screenAngle } from "./heading";

export const PITCH_3D = 55;

/** 向きの矢印が出せないときの案内 */
export const ORIENTATION_DENIED_MESSAGE =
  "スマホの向きの使用が許可されていないため、向きの矢印を出せません。Safari をいったん完全に閉じて開き直し、現在地ボタンを押して「許可」を選んでください。";
export const ORIENTATION_MISSING_MESSAGE =
  "スマホの向きを読み取れなかったため、向きの矢印を出せません（歩き始めると進む方向に矢印が出ます）。";
/** 許可のあと、向きが届くのを待つ時間（ミリ秒） */
export const ORIENTATION_WAIT_MS = 4000;

/** 追跡中の位置がこの時間（ミリ秒）以内なら、ボタンを押したとき取り直さずにすぐ移動する */
export const LAST_FIX_FRESH_MS = 15000;

/** 3D/2D の切り替え先（いまの傾きから決める） */
export function nextPitch(current: number): number {
  return current > 10 ? 0 : PITCH_3D;
}

/** ブラウザが位置情報の拒否を覚えているときの、許可し直す手順 */
export const LOCATION_SETTINGS_GUIDE = [
  "ブラウザがこのサイトの位置情報を「拒否」のまま覚えているため、ここからは許可できません。次の手順で許可してから、ページを読み込み直して、もう一度現在地ボタンを押してください。",
  "",
  "■ iPhone（Safari）",
  "アドレスバーの「ぁあ」（またはページ設定）→「Webサイトの設定」→「位置情報」→「許可」",
  "それでも出ないとき：設定アプリ →「プライバシーとセキュリティ」→「位置情報サービス」→「Safari Webサイト」→「このAppの使用中」",
  "",
  "■ Android（Chrome）",
  "アドレスバー左のマーク →「権限」（またはサイトの設定）→「位置情報」→「許可」",
  "",
  "■ パソコン",
  "アドレスバー左のマーク → 位置情報を「許可」",
  "",
  "いったん東京駅周辺を表示します。",
].join("\n");

/** 「許可しますか」で OK を押して読み込み直したかの印（このタブの中だけ）。"1"＝読み込み直した直後、"done"＝読み込み直しても断られた */
const RELOAD_KEY = "rcm-locate-reload";
function readReload(): string | null {
  try {
    return sessionStorage.getItem(RELOAD_KEY);
  } catch {
    return "done"; // 使えないブラウザでは読み込み直さない（くり返し読み込まないように）
  }
}
function storeReload(v: string | null) {
  try {
    if (v === null) sessionStorage.removeItem(RELOAD_KEY);
    else sessionStorage.setItem(RELOAD_KEY, v);
  } catch {
    /* 使えなくても動く */
  }
}

/**
 * いま見ている地図の位置（中心・拡大・傾き・向き）。ページを更新しても同じ場所を出すため、このタブの中だけ覚える（2026-12-06 ユーザー指示「せっかく開いていたのに更新すると現在地に戻る」）。
 * 新しいタブで開いたときは覚えていないので、既定の場所（東京駅周辺）を出す。現在地は現在地ボタンを押したときだけ聞く（2026-12-17）
 */
export interface SavedView {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}
const VIEW_KEY = "rcm-last-view";
const VIEW_LOCAL_KEY = "rcm-last-view-local";
const BOOT_KEY = "rcm-booting";
const RECOVER_MS = 10 * 60 * 1000; // iPhone の Safari が落ちて開き直されると sessionStorage が空になることがあるため、直近10分の位置は localStorage からも戻す
const okView = (v: SavedView | null): v is SavedView => !!v && Array.isArray(v.center) && v.center.length === 2 && [...v.center, v.zoom, v.pitch, v.bearing].every((n) => typeof n === "number" && Number.isFinite(n));
export function readSavedView(): SavedView | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as SavedView | null;
    if (okView(v)) return v;
  } catch {
    /* 次へ */
  }
  try {
    const l = JSON.parse(localStorage.getItem(VIEW_LOCAL_KEY) ?? "null") as { v: SavedView; t: number } | null;
    if (l && okView(l.v) && Date.now() - l.t < RECOVER_MS) return l.v;
  } catch {
    /* 使えなくても動く */
  }
  return null;
}
export function storeSavedView(v: SavedView) {
  const o = { center: [+v.center[0].toFixed(6), +v.center[1].toFixed(6)], zoom: +v.zoom.toFixed(2), pitch: +v.pitch.toFixed(1), bearing: +v.bearing.toFixed(1) };
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(o));
  } catch {
    /* 使えなくても動く */
  }
  try {
    localStorage.setItem(VIEW_LOCAL_KEY, JSON.stringify({ v: o, t: Date.now() }));
  } catch {
    /* 使えなくても動く */
  }
}
/** 起動の印。地図が描けるまでに落ちた（印が残っている）直後の起動かを返す。そのときは位置は戻すが、拡大と傾きを抑えて、落ち続けるのを防ぐ */
export function markBooting(): boolean {
  let crashed = false;
  try {
    const t = Number(localStorage.getItem(BOOT_KEY) ?? 0);
    crashed = t > 0 && Date.now() - t < 2 * 60 * 1000;
    localStorage.setItem(BOOT_KEY, String(Date.now()));
  } catch {
    /* 使えなくても動く */
  }
  return crashed;
}
/** 描けてから15秒たっても落ちなければ、印を消す（描けた直後に落ちる場合も、次の起動を控えめにするため） */
export function markBooted() {
  setTimeout(() => {
    try {
      localStorage.removeItem(BOOT_KEY);
    } catch {
      /* 使えなくても動く */
    }
  }, 15000);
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

/** iOS Safari の方位センサー許可（ユーザーの操作の中で呼ぶ必要がある） */
type OrientationPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

/** 画面の回転（横持ちなら 90 など） */
function screenRotation(): number {
  const a = (screen as { orientation?: { angle?: number } }).orientation?.angle;
  if (typeof a === "number") return a;
  const w = (window as { orientation?: number }).orientation;
  return typeof w === "number" ? w : 0;
}

const ARROW_SVG =
  '<svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true"><path d="M28 2 L37 17 Q28 13.5 19 17 Z" /></svg>';

/** 現在地ボタン（押すたびに取り直す・青い丸で表示・向きが分かれば矢印も） */
export class LocateControl implements maplibregl.IControl {
  private map?: MLMap;
  private container?: HTMLDivElement;
  private btn?: HTMLButtonElement;
  private dot?: maplibregl.Marker;
  private arrow?: HTMLDivElement;
  private busy = false;
  private watchId: number | null = null;
  private orientationOn = false;
  private gpsHeading: { deg: number; at: number } | null = null;
  private orientationHeading: number | null = null;
  /** 最後に取れた位置（追跡中はこれを使ってすぐ移動する） */
  private last: { lng: number; lat: number; at: number } | null = null;
  /** 取得中（起動時の自動取得など）にボタンが押された。結果が来たら必ず移動・案内する */
  private manualPending = false;
  /**
   * fallback：現在地を断られたまま「いいえ」を選んだときに移る場所（東京駅周辺）
   * 2026-12-03 ユーザー指示「許可しないを押した後でも、現在地ボタンで再度許可しますかと出し、いいえなら東京駅を出す」
   */
  constructor(
    private onError: (msg: string) => void,
    private fallback?: { lng: number; lat: number; zoom: number },
  ) {}

  /** ページを読み込み直す（テストで差し替える） */
  reload = () => location.reload();

  /**
   * 「許可しますか」で OK → 読み込み直した直後なら、もう一度現在地を取る（ブラウザが聞き直す）。取りに行ったら true。
   * 地図ができたときに、起動時の自動取得の代わりに呼ぶ
   */
  afterReload(): boolean {
    if (readReload() !== "1") return false;
    storeReload("done");
    this.retried = true;
    this.locate();
    return true;
  }

  private toFallback() {
    if (this.fallback && this.map) this.map.flyTo({ center: [this.fallback.lng, this.fallback.lat], zoom: this.fallback.zoom, essential: true });
  }

  /** 位置情報を断られているとき（ボタンで押したときだけ）：もう一度許可するかを聞く。いいえなら東京駅へ */
  private askAgain() {
    const yes = window.confirm("現在地の利用が許可されていません。許可しますか？\n（「キャンセル」を押すと東京駅周辺を表示します）");
    if (!yes) return this.toFallback();
    // もう一度たずねる。ブラウザが「拒否」を覚えていると確認は出ずにすぐ失敗するので、そのときは設定の案内を出す
    this.retried = true;
    this.locate();
  }
  /** 「許可しますか」で「はい」を選んで取り直し中 */
  private retried = false;

  /** 現在地の青い丸を出す（起動時に許可されたときにも使う） */
  showDot(lng: number, lat: number) {
    if (!this.map) return;
    if (!this.dot) {
      const el = document.createElement("div");
      el.className = "rcm-user-loc";
      el.setAttribute("aria-label", "現在地");
      const arrow = document.createElement("div");
      arrow.className = "rcm-user-arrow";
      arrow.hidden = true;
      arrow.innerHTML = ARROW_SVG;
      const dot = document.createElement("div");
      dot.className = "rcm-user-dot";
      el.append(arrow, dot);
      this.arrow = arrow;
      this.dot = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(this.map);
      this.startOrientation();
    } else this.dot.setLngLat([lng, lat]);
    this.renderArrow();
  }

  /** 位置情報の更新（向きを含む）を受け取る */
  private onPosition(pos: GeolocationPosition) {
    const h = headingFromCoords(pos.coords);
    if (h != null) this.gpsHeading = { deg: h, at: Date.now() };
    this.last = { lng: pos.coords.longitude, lat: pos.coords.latitude, at: Date.now() };
    this.showDot(pos.coords.longitude, pos.coords.latitude);
  }

  /** 最初に取れたあとは、動いた位置と進行方向を追い続ける（地図は動かさない） */
  private startWatch() {
    if (this.watchId != null || !("geolocation" in navigator) || !navigator.geolocation.watchPosition) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.onPosition(pos),
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
  }

  private onOrientation = (e: Event) => {
    const h = headingFromOrientation(e as unknown as Parameters<typeof headingFromOrientation>[0], screenRotation());
    if (h == null) return;
    this.orientationSeen = true;
    this.orientationHeading = h;
    this.renderArrow();
  };

  /**
   * スマホの向き（方位センサー）を聞き始める。許可が要る端末（iOS）では、許可されるまでは何も届かないだけなので、
   * 先に聞き始めておき、許可はボタンを押したときに求める
   */
  private startOrientation() {
    if (this.orientationOn || typeof window === "undefined" || !("DeviceOrientationEvent" in window)) return;
    this.orientationOn = true;
    // Android Chrome は絶対方位を deviceorientationabsolute で出す。iOS は deviceorientation に webkitCompassHeading
    window.addEventListener("deviceorientationabsolute", this.onOrientation);
    window.addEventListener("deviceorientation", this.onOrientation);
  }

  /** iOS では方位センサーの許可を、ボタンを押した操作の中で求める（許可されるまで、押すたびに） */
  private orientationAsked = false;
  private orientationGranted = false;
  /** 向きが一度でも読み取れたか／読み取れない案内を出したか */
  private orientationSeen = false;
  private orientationWarned = false;
  private requestOrientationPermission() {
    const DOE = (window as { DeviceOrientationEvent?: OrientationPermission }).DeviceOrientationEvent;
    if (!DOE || typeof DOE.requestPermission !== "function") {
      this.checkOrientationLater();
      return;
    }
    if (this.orientationGranted || this.orientationAsked) return;
    this.orientationAsked = true;
    let p: Promise<"granted" | "denied">;
    try {
      p = DOE.requestPermission();
    } catch {
      this.orientationAsked = false;
      return;
    }
    p.then((r) => {
      this.orientationAsked = false;
      if (r === "granted") {
        this.orientationGranted = true;
        this.startOrientation();
        this.checkOrientationLater();
      } else {
        // iPhone は一度断ると、Safari を開き直すまで確認を出さずに断り続ける
        this.onError(ORIENTATION_DENIED_MESSAGE);
      }
    }).catch(() => {
      this.orientationAsked = false;
      this.onError("スマホの向きの許可を確認できませんでした。もう一度、現在地ボタンを押してください。");
    });
  }

  /** 許可はあるのに向きが届かない（センサーがない・調整中など）ときに、一度だけ知らせる */
  private checkOrientationLater() {
    // パソコンなど向きのセンサーがない端末では案内しない
    if (this.orientationSeen || this.orientationWarned || !(navigator.maxTouchPoints > 0)) return;
    window.setTimeout(() => {
      if (this.orientationSeen || this.orientationWarned || this.gpsHeading || !this.map) return;
      this.orientationWarned = true;
      this.onError(ORIENTATION_MISSING_MESSAGE);
    }, ORIENTATION_WAIT_MS);
  }

  /** 矢印の向きを今の地図（回転・傾き）に合わせる。向きが分からなければ隠す */
  private renderArrow = () => {
    const map = this.map;
    const arrow = this.arrow;
    if (!map || !arrow || !this.dot) return;
    const heading = pickHeading(this.gpsHeading, this.orientationHeading, Date.now());
    if (heading == null) {
      arrow.hidden = true;
      return;
    }
    const { lng, lat } = this.dot.getLngLat();
    // 地面の上で heading 方向に少し進んだ点を画面に写し、その向きを使う（回転・傾きの両方に合う）
    const angle =
      screenAngle(map.project([lng, lat]), map.project(offsetLngLat(lng, lat, heading, 20))) ??
      arrowRotation(heading, map.getBearing());
    arrow.style.transform = `rotate(${angle.toFixed(1)}deg)`;
    arrow.hidden = false;
  };

  onAdd(map: MLMap) {
    this.map = map;
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const icon =
      '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    this.btn = button("rcm-ctrl-locate", "現在地を表示", icon, () => {
      // iPhone の方位センサーの許可は、押した操作の中で真っ先に求める（位置情報の確認と重なると断られることがある）
      this.requestOrientationPermission();
      this.locate();
    });
    this.container.appendChild(this.btn);
    map.on("move", this.renderArrow);
    return this.container;
  }

  /** 現在地へ移動する */
  private flyTo(lng: number, lat: number) {
    const map = this.map;
    if (!map) return;
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 16), essential: true });
  }

  /**
   * 現在地を取って移動する。silent（起動時の自動）では、断られても案内を出さず、日本国外なら移動しない。
   * ボタンで呼ばれたときは必ず移動する：
   * - 追跡中で新しい位置があれば、取り直しを待たずにすぐ移動する
   * - 起動時の取得の途中なら、その結果が来たときに移動する（押したのに何も起きない、をなくす）
   */
  locate(opts: { silent?: boolean; accept?: (lng: number, lat: number) => boolean } = {}) {
    const map = this.map;
    if (!map) return;
    if (!opts.silent && this.last && Date.now() - this.last.at <= LAST_FIX_FRESH_MS) {
      this.showDot(this.last.lng, this.last.lat);
      this.flyTo(this.last.lng, this.last.lat);
      return;
    }
    if (this.busy) {
      if (!opts.silent) this.manualPending = true;
      return;
    }
    if (!("geolocation" in navigator)) return opts.silent ? undefined : this.onError("このブラウザでは現在地を使えません。");
    this.busy = true;
    this.manualPending = !opts.silent;
    this.btn?.classList.add("rcm-ctrl--waiting");
    const done = () => {
      this.busy = false;
      this.btn?.classList.remove("rcm-ctrl--waiting");
      const manual = this.manualPending;
      this.manualPending = false;
      return manual;
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const manual = done();
        this.retried = false;
        storeReload(null);
        const { longitude: lng, latitude: lat } = pos.coords;
        this.onPosition(pos);
        this.startWatch();
        if (!manual && opts.accept && !opts.accept(lng, lat)) return;
        this.flyTo(lng, lat);
      },
      (err) => {
        const manual = done();
        const retried = this.retried;
        this.retried = false;
        if (!manual) return;
        if (err?.code === 1 && !retried) return this.askAgain();
        // 「許可します」を選んでも、ブラウザが拒否を覚えているとその場では聞き直せない。
        // 読み込み直すと聞き直すブラウザが多い（iPhone の Safari など）ので、1回だけ自動で読み込み直して、起動時に取り直す（afterReload）。
        // それでもだめなら、設定の手順を必ず見える形で出し、東京駅周辺へ（2026-12-03 ユーザー指摘「OKを押しても何も起きない」「OKでやってくれるのでは」）
        if (err?.code === 1 && retried) {
          if (readReload() !== "done") {
            storeReload("1");
            return this.reload();
          }
          storeReload(null);
          window.alert(LOCATION_SETTINGS_GUIDE);
          return this.toFallback();
        }
        this.onError(geolocationErrorMessage(err?.code));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  }

  onRemove() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    if (this.orientationOn) {
      window.removeEventListener("deviceorientationabsolute", this.onOrientation);
      window.removeEventListener("deviceorientation", this.onOrientation);
      this.orientationOn = false;
    }
    this.map?.off("move", this.renderArrow);
    this.dot?.remove();
    this.container?.remove();
    this.map = undefined;
  }
}

/** 回転・傾きのボタン（タッチパッドなど、2本指や右クリックドラッグが使いにくい環境用）。左回転・右回転・傾きを増やす/減らす。コンパス（北に戻す）は既存 */
export class RotateTiltControl implements maplibregl.IControl {
  private container?: HTMLDivElement;
  onAdd(map: MLMap) {
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl maplibregl-ctrl-group rcm-rt";
    const add = (cls: string, label: string, text: string, fn: () => void) => this.container!.appendChild(button(cls, label, text, fn));
    add("rcm-rt-l", "左に回す（30度）", "⟲", () => map.easeTo({ bearing: map.getBearing() - 30, duration: 300 }));
    add("rcm-rt-r", "右に回す（30度）", "⟳", () => map.easeTo({ bearing: map.getBearing() + 30, duration: 300 }));
    add("rcm-rt-u", "傾きを増やす（より斜めから見る）", "↗", () => map.easeTo({ pitch: Math.min(map.getMaxPitch(), map.getPitch() + 15), duration: 300 }));
    add("rcm-rt-d", "傾きを減らす（より真上から見る）", "↘", () => map.easeTo({ pitch: Math.max(0, map.getPitch() - 15), duration: 300 }));
    return this.container;
  }
  onRemove() {
    this.container?.remove();
  }
}
