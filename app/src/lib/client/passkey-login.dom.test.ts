import type { publicPasskeyRequest } from "#lib/client/passkey.ts";
import { afterEach, expect, test, vi } from "vitest";
import { createPasskeyLogin } from "./passkey-login.ts";

function setup() {
  vi.useFakeTimers();
  const input = document.createElement("input");
  input.autocomplete = "username webauthn";
  document.body.append(input);
  vi.stubGlobal(
    "PublicKeyCredential",
    class {
      static async isConditionalMediationAvailable() {
        return true;
      }
    },
  );
  const get = vi.fn();
  vi.stubGlobal("navigator", { credentials: { get } });
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const result: Awaited<ReturnType<typeof publicPasskeyRequest>> =
      typeof init.body === "string" &&
      JSON.parse(init.body).action === "finishLogin"
        ? { success: true, codes: undefined, removed: undefined }
        : {
            options: {
              extensions: undefined,
              rpId: "localhost",
              challenge: "AQID",
            },
          };
    return Response.json(result);
  });
  vi.stubGlobal("fetch", request);
  const onSuccess = vi.fn(async () => {});
  const login = createPasskeyLogin({
    onSuccess,
    onBusy: vi.fn(),
    onError: vi.fn(),
  });
  return { login, get, request, onSuccess };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each(["開始失敗", "候補の取消"])(
  "%sの後は間隔を空け、同じ画面の入力候補からログインできる",
  async (failure) => {
    const { login, get, request, onSuccess } = setup();
    try {
      if (failure === "開始失敗")
        request.mockRejectedValueOnce(new TypeError("offline"));
      else
        get.mockRejectedValueOnce(new DOMException("取消", "NotAllowedError"));
      const bytes = new Uint8Array([1]).buffer;
      get.mockResolvedValueOnce({
        id: "AQ",
        rawId: bytes,
        type: "public-key",
        response: {
          authenticatorData: bytes,
          clientDataJSON: bytes,
          signature: bytes,
        },
        getClientExtensionResults: () => ({}),
      });
      await login.start();
      await vi.advanceTimersByTimeAsync(500);
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(get).toHaveBeenLastCalledWith(
        expect.objectContaining({ mediation: "conditional" }),
      );
      expect(onSuccess).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(request).toHaveBeenCalledTimes(failure === "開始失敗" ? 3 : 2);
    } finally {
      login.dispose();
    }
  },
);

test("候補の取消が続いても更新時刻までは開始要求を再送せず、期限前に取り直す", async () => {
  const { login, get, request } = setup();
  get.mockRejectedValue(new DOMException("取消", "NotAllowedError"));
  try {
    await login.start();
    await vi.advanceTimersByTimeAsync(230_000);
    expect(get.mock.calls.length).toBeGreaterThan(6);
    expect(request).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    login.dispose();
  }
});

test("取消後の再開予約は画面を離れると消える", async () => {
  const { login, get, request } = setup();
  get.mockRejectedValueOnce(new DOMException("取消", "NotAllowedError"));
  await login.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledOnce();
  login.dispose();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(get).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

test.each(["端末", "サーバー"])(
  "開始失敗が続いても%sの復帰後に入力候補を一度だけ再開する",
  async (source) => {
    const { login, get, request } = setup();
    request.mockRejectedValue(new TypeError("offline"));
    get.mockReturnValue(Promise.withResolvers<Credential>().promise);
    try {
      await login.start();
      await vi.advanceTimersByTimeAsync(65_000);
      expect(request.mock.calls.length).toBeGreaterThanOrEqual(6);
      expect(request.mock.calls.length).toBeLessThan(10);
      request.mockReset();
      if (source === "端末") {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("online"));
        await vi.advanceTimersByTimeAsync(0);
      } else {
        await vi.advanceTimersByTimeAsync(30_000);
      }
      expect(get).toHaveBeenCalledOnce();
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(get).toHaveBeenCalledOnce();
      expect(request).toHaveBeenCalledOnce();
    } finally {
      login.dispose();
    }
  },
);

test("非表示中と画面を離れた後のオンライン復帰では開始要求を送らない", async () => {
  const { login, request } = setup();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  request.mockRejectedValue(new TypeError("offline"));
  try {
    await login.start();
    await vi.advanceTimersByTimeAsync(0);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    login.dispose();
    hidden.mockRestore();
  }
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(request).toHaveBeenCalledTimes(2);
});

test("ボタンの認証を取り消して候補へ戻った後、古い候補の取消が届いても待ち受けを置き換えない", async () => {
  const { login, get, request } = setup();
  const first = Promise.withResolvers<Credential>();
  get
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new DOMException("取消", "NotAllowedError"))
    .mockReturnValueOnce(Promise.withResolvers<Credential>().promise);
  try {
    await login.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledOnce();
    await login.loginWithButton();
    await vi.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(3);
    first.reject(new DOMException("中止", "AbortError"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    login.dispose();
  }
});
