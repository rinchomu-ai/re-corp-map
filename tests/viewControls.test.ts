import { afterEach, describe, expect, it, vi } from "vitest";
import {
  geolocationErrorMessage,
  LocateControl,
  nextPitch,
  ORIENTATION_DENIED_MESSAGE,
  PITCH_3D,
} from "../src/map/viewControls";

describe("3D/2D 切り替え", () => {
  it("斜め（3D）なら真上（2D）へ、真上なら斜めへ。何度押しても交互に切り替わる", () => {
    expect(nextPitch(55)).toBe(0);
    expect(nextPitch(0)).toBe(PITCH_3D);
    expect(nextPitch(nextPitch(0))).toBe(0);
    expect(nextPitch(5)).toBe(PITCH_3D);
  });
});

describe("現在地が取れないときの案内", () => {
  it("理由ごとに日本語で知らせる", () => {
    expect(geolocationErrorMessage(1)).toMatch(/許可されていません/);
    expect(geolocationErrorMessage(3)).toMatch(/時間がかかって/);
    expect(geolocationErrorMessage(2)).toMatch(/取得できませんでした/);
  });
});

describe("現在地ボタン", () => {
  type Ok = (p: unknown) => void;
  type Ng = (e: unknown) => void;
  const pos = (lng: number, lat: number) => ({ coords: { longitude: lng, latitude: lat, heading: null, speed: null } });

  function setup() {
    const pending: { ok: Ok; ng: Ng }[] = [];
    let watchCb: Ok | null = null;
    const geo = {
      getCurrentPosition: vi.fn((ok: Ok, ng: Ng) => pending.push({ ok, ng })),
      watchPosition: vi.fn((ok: Ok) => {
        watchCb = ok;
        return 1;
      }),
      clearWatch: vi.fn(),
    };
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo });
    vi.spyOn(LocateControl.prototype, "showDot").mockImplementation(() => undefined);
    const map = { flyTo: vi.fn(), getZoom: () => 12, on: vi.fn(), off: vi.fn() };
    const onError = vi.fn();
    const ctrl = new LocateControl(onError, { lng: 139.767, lat: 35.681, zoom: 15 });
    const container = ctrl.onAdd(map as never);
    const btn = container.querySelector("button")!;
    return { ctrl, map, btn, geo, pending, onError, watch: (p: unknown) => watchCb?.(p) };
  }

  afterEach(() => vi.restoreAllMocks());

  it("起動時の自動取得の途中に押したら、結果が来たときに移動する（海外判定でも移動）", () => {
    const t = setup();
    t.ctrl.locate({ silent: true, accept: () => false });
    t.btn.click(); // 取得中に押す
    expect(t.geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    t.pending[0].ok(pos(139.7, 35.6));
    expect(t.map.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [139.7, 35.6] }));
  });

  it("起動時の自動取得だけなら、断られても何も出さない。押したときは「許可しますか」を出し、はいで取り直す（また断られたら設定の手順を出して東京駅へ）", () => {
    const a = setup();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    const guide = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    a.ctrl.locate({ silent: true });
    a.pending[0].ng({ code: 1 });
    expect(ask).not.toHaveBeenCalled();
    expect(a.onError).not.toHaveBeenCalled();
    a.btn.click();
    a.pending[1].ng({ code: 1 });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(a.geo.getCurrentPosition).toHaveBeenCalledTimes(3); // はい → もう一度たずねる
    a.pending[2].ng({ code: 1 });
    expect(ask).toHaveBeenCalledTimes(1); // 2回は聞かない
    expect(guide).toHaveBeenCalledWith(expect.stringMatching(/Webサイトの設定/));
    expect(a.map.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [139.767, 35.681] }));
  });

  it("断られているときに「許可しますか」でキャンセルを選んだら、東京駅周辺へ移動する", () => {
    const t = setup();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    t.btn.click();
    t.pending[0].ng({ code: 1 });
    expect(t.map.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [139.767, 35.681], zoom: 15 }));
    expect(t.onError).not.toHaveBeenCalled();
  });

  it("追跡中は、押したら取り直しを待たずに最新の位置へすぐ移動する", () => {
    const t = setup();
    t.btn.click();
    t.pending[0].ok(pos(139.7, 35.6));
    t.watch(pos(139.71, 35.61)); // 歩いて位置が変わった
    t.map.flyTo.mockClear();
    t.btn.click();
    expect(t.geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(t.map.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [139.71, 35.61] }));
  });
});

describe("iPhone の方位センサーの許可", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission;
  });

  function setup(answer: Promise<string>) {
    const order: string[] = [];
    const geo = {
      getCurrentPosition: vi.fn(() => order.push("位置")),
      watchPosition: vi.fn(() => 1),
      clearWatch: vi.fn(),
    };
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo });
    if (!window.DeviceOrientationEvent) (window as unknown as { DeviceOrientationEvent: unknown }).DeviceOrientationEvent = function () {};
    const req = vi.fn(() => {
      order.push("向き");
      return answer;
    });
    (window.DeviceOrientationEvent as unknown as { requestPermission: unknown }).requestPermission = req;
    const onError = vi.fn();
    const ctrl = new LocateControl(onError, { lng: 139.767, lat: 35.681, zoom: 15 });
    const map = { flyTo: vi.fn(), getZoom: () => 12, on: vi.fn(), off: vi.fn() };
    const btn = ctrl.onAdd(map as never).querySelector("button")!;
    return { btn, order, req, onError };
  }

  it("押したら、位置情報より先に向きの許可を求める", () => {
    const t = setup(new Promise(() => undefined));
    t.btn.click();
    expect(t.order).toEqual(["向き", "位置"]);
  });

  it("断られたら、矢印が出ない理由と直し方を知らせる。次に押したらもう一度求める", async () => {
    const t = setup(Promise.resolve("denied"));
    t.btn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.onError).toHaveBeenCalledWith(ORIENTATION_DENIED_MESSAGE);
    t.btn.click();
    expect(t.req).toHaveBeenCalledTimes(2);
  });

  it("許可されたら、次に押しても求め直さない", async () => {
    const t = setup(Promise.resolve("granted"));
    t.btn.click();
    await Promise.resolve();
    await Promise.resolve();
    t.btn.click();
    expect(t.req).toHaveBeenCalledTimes(1);
    expect(t.onError).not.toHaveBeenCalled();
  });
});
