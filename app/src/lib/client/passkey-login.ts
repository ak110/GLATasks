import {
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import {
  finishPasskeyLogin,
  publicPasskeyRequest,
  requireWebAuthn,
} from "#lib/client/passkey.ts";

export const AUTOFILL_REFRESH_MS = 240_000;

interface Handlers {
  onBusy: (busy: boolean) => void;
  onSuccess: () => Promise<void>;
  onError: (error: unknown) => void;
}

export function createPasskeyLogin(handlers: Handlers) {
  let generation = 0;
  let beginQueue: Promise<unknown> = Promise.resolve();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let autofill = false;
  let disposed = false;
  let busy = false;

  function setBusy(value: boolean) {
    busy = value;
    if (!disposed) handlers.onBusy(value);
  }

  function beginLogin(): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const request = beginQueue.then(() =>
      publicPasskeyRequest({ action: "beginLogin" }),
    );
    beginQueue = request.catch(() => undefined);
    return request.then((begin) => {
      if (!begin.options || !("rpId" in begin.options))
        throw new Error("認証を開始できませんでした。やり直してください。");
      return begin.options;
    });
  }

  function stop() {
    generation++;
    clearTimeout(refreshTimer);
    WebAuthnAbortService.cancelCeremony();
  }

  async function complete(
    options: PublicKeyCredentialRequestOptionsJSON,
    response: AuthenticationResponseJSON,
    current: number,
  ) {
    await finishPasskeyLogin(options, response);
    if (current === generation) await handlers.onSuccess();
  }

  async function listen() {
    if (!autofill || disposed || busy || document.hidden) return;
    stop();
    const current = generation;
    let options: PublicKeyCredentialRequestOptionsJSON;
    try {
      options = await beginLogin();
    } catch {
      return;
    }
    if (current !== generation) return;
    refreshTimer = setTimeout(() => void listen(), AUTOFILL_REFRESH_MS);
    let response: AuthenticationResponseJSON;
    try {
      response = await startAuthentication({
        optionsJSON: options,
        useBrowserAutofill: true,
      });
    } catch {
      return;
    }
    if (current !== generation) return;
    clearTimeout(refreshTimer);
    setBusy(true);
    try {
      await complete(options, response, current);
      return;
    } catch (error) {
      if (current === generation) handlers.onError(error);
    } finally {
      setBusy(false);
    }
    if (current === generation) void listen();
  }

  function handleVisibility() {
    if (busy) return;
    if (document.hidden) stop();
    else void listen();
  }

  return {
    async start() {
      autofill = await browserSupportsWebAuthnAutofill().catch(() => false);
      if (disposed || !autofill) return;
      document.addEventListener("visibilitychange", handleVisibility);
      void listen();
    },
    async loginWithButton() {
      if (disposed || busy) return;
      stop();
      const current = generation;
      setBusy(true);
      try {
        requireWebAuthn();
        const options = await beginLogin();
        if (current !== generation) return;
        const response = await startAuthentication({ optionsJSON: options });
        if (current !== generation) return;
        await complete(options, response, current);
        return;
      } catch (error) {
        if (current === generation) handlers.onError(error);
      } finally {
        setBusy(false);
      }
      if (current === generation) void listen();
    },
    dispose() {
      disposed = true;
      stop();
      document.removeEventListener("visibilitychange", handleVisibility);
    },
  };
}
