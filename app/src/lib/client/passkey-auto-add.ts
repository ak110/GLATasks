import { startRegistration } from "@simplewebauthn/browser";
import { TRPCClientError } from "@trpc/client";
import { trpc } from "#lib/client/trpc.ts";
import {
  defaultPasskeyName,
  signalRemovedPasskeys,
} from "#lib/client/passkey.ts";

const FLAG_COOKIE = "__Host-gla-auto-passkey";

function consumeFlag(): boolean {
  const found = document.cookie
    .split(";")
    .some((part) => part.trim() === `${FLAG_COOKIE}=1`);
  if (found)
    document.cookie = `${FLAG_COOKIE}=; Max-Age=0; Path=/; Secure; SameSite=Lax`;
  return found;
}

function warn(message: string, error?: unknown) {
  console.warn(`${message}従来どおり使えます。`, error);
}

export async function tryAutoAddPasskey() {
  if (
    location.pathname.startsWith("/auth/") ||
    !consumeFlag() ||
    window.self !== window.top
  )
    return;
  const capabilities =
    await globalThis.PublicKeyCredential?.getClientCapabilities?.().catch(
      () => undefined,
    );
  if (capabilities?.conditionalCreate !== true) return;
  let options;
  try {
    const begin = await trpc.security.manage.mutate({ action: "beginAutoAdd" });
    if (!("options" in begin)) return;
    options = begin.options;
  } catch (error) {
    warn("パスキーの自動作成を開始できませんでした。", error);
    return;
  }
  let response;
  try {
    response = await startRegistration({
      optionsJSON: options,
      useAutoRegister: true,
    });
  } catch (error) {
    warn("パスキーは自動で作成されませんでした。", error);
    return;
  }
  try {
    await trpc.security.manage.mutate({
      action: "finishAutoAdd",
      response,
      name: defaultPasskeyName(navigator.userAgent),
    });
  } catch (error) {
    if (
      error instanceof TRPCClientError &&
      (error.data?.code === "BAD_REQUEST" ||
        error.data?.code === "UNAUTHORIZED") &&
      options.rp.id
    )
      signalRemovedPasskeys({
        rpID: options.rp.id,
        credentialIds: [response.id],
      });
    warn("自動で作成したパスキーを保存できませんでした。", error);
  }
}
