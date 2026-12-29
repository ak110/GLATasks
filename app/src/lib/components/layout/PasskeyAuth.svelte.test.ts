import type { publicPasskeyRequest } from "#lib/client/passkey.ts";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import {
  checkConnectivity,
  connectivityState,
} from "#lib/client/sse/connection-recovery.svelte.ts";
import { isUserBusy } from "#lib/client/ui/user-busy.ts";
import PasskeyAuth from "./PasskeyAuth.svelte";

type PasskeyResponse = Awaited<ReturnType<typeof publicPasskeyRequest>>;
const register = vi.hoisted(() => vi.fn());
vi.mock("@simplewebauthn/browser", async (load) => ({
  ...(await load<typeof import("@simplewebauthn/browser")>()),
  browserSupportsWebAuthn: () => true,
  startRegistration: register,
}));
vi.mock("#lib/client/sse/silent-pass.ts", () => ({
  loadHiddenFrame: async () => {},
}));

afterEach(() => {
  register.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["register", "recover"] as const)(
  "%s: パスキー登録中と復旧コード表示中は更新を待ち、通信が認証画面に替わってもコードを保つ",
  async (mode) => {
    const codes = ["a".repeat(32)];
    const registration = Promise.withResolvers<object>();
    register.mockReturnValueOnce(registration.promise);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            options: {
              rp: { name: "GLATasks" },
              extensions: { credProps: true },
              user: { id: "AQ", name: "test", displayName: "test" },
              challenge: "AQID",
              pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            },
          } satisfies PasskeyResponse),
        )
        .mockResolvedValueOnce(
          Response.json({
            success: true,
            codes,
            removed: undefined,
          } satisfies PasskeyResponse),
        ),
    );
    const reload = vi
      .spyOn(window.location, "reload")
      .mockImplementation(() => {});
    const view = render(PasskeyAuth, { mode });
    if (mode === "recover")
      await fireEvent.click(
        screen.getByRole("button", { name: "本人確認済みの登録を再開" }),
      );
    await fireEvent.click(screen.getByTestId("passkey-submit"));
    await waitFor(() => expect(register).toHaveBeenCalled());
    expect(isUserBusy()).toBe(true);
    registration.resolve({});
    await screen.findByTestId("recovery-codes");
    expect(isUserBusy()).toBe(true);
    await checkConnectivity(async () => new Response("<html>"));
    expect(connectivityState.notice).toBe("auth-required");
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText(codes[0])).toBeVisible();
    await checkConnectivity(async () => Response.json({ status: "ok" }));
    await view.unmount();
    expect(isUserBusy()).toBe(false);
  },
);
