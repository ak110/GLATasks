<script lang="ts">
    import {
        errorTextClass,
        fieldLabelClass,
        inputClass,
        linkClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { onMount } from "svelte";
    import { startRegistration } from "@simplewebauthn/browser";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import {
        defaultPasskeyName,
        passkeyError,
        publicPasskeyRequest,
        requireWebAuthn,
        signalRemovedPasskeys,
    } from "#lib/client/passkey.ts";
    import { createPasskeyLogin } from "#lib/client/passkey-login.ts";
    import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
    import { safeReturnTo } from "#lib/return-to.ts";
    import BusyIndicator from "#lib/components/ui/BusyIndicator.svelte";
    import RecoveryCodes from "./RecoveryCodes.svelte";

    let {
        mode,
        onRegistered,
    }: { mode: "login" | "register" | "recover"; onRegistered?: () => void } =
        $props();
    let userId = $state("");
    let code = $state("");
    let error = $state("");
    let busy = $state(false);
    let recovering = $state(false);
    let verified = $state(false);
    let embedded = $state(false);
    let ready = $state(false);
    let codes = $state<string[]>([]);
    const login = createPasskeyLogin({
        onBusy: (value) => (busy = value),
        onSuccess: finish,
        onError: (e) => (error = passkeyError(e)),
    });
    $effect(() => {
        if (busy && mode !== "login") return holdUnsavedDraft();
    });
    onMount(() => {
        embedded = window.self !== window.top;
        ready = true;
        if (mode === "login" && !embedded) void login.start();
        return () => login.dispose();
    });
    async function finish() {
        // eslint-disable-next-line no-restricted-syntax -- 認証とコードの保存確認が済み、この画面に失う入力はない。`resolve`と`goto`は無い画面やルートIDに見えるパスで止まるため、パスワードの経路と同じく文書ごと移動する。
        window.location.assign(
            safeReturnTo(page.url.searchParams.get("returnTo")),
        );
    }
    async function run() {
        if (busy) return;
        error = "";
        if (mode === "login") {
            await login.loginWithButton();
            return;
        }
        busy = true;
        try {
            requireWebAuthn();
            if (mode === "recover" && !recovering) {
                await publicPasskeyRequest({ action: "recover", userId, code });
                code = "";
                recovering = true;
                verified = true;
                return;
            }
            const begin = await publicPasskeyRequest(
                mode === "register"
                    ? { action: "beginRegister", userId }
                    : { action: "beginRecovery" },
            );
            if (!begin.options || !("rp" in begin.options))
                throw new Error(
                    "登録を開始できませんでした。やり直してください。",
                );
            const result = await publicPasskeyRequest({
                action:
                    mode === "register" ? "finishRegister" : "finishRecovery",
                response: await startRegistration({
                    optionsJSON: begin.options,
                }),
                name: defaultPasskeyName(navigator.userAgent),
            });
            signalRemovedPasskeys(result.removed);
            if ("codes" in result && result.codes) {
                codes = result.codes;
                onRegistered?.();
            }
        } catch (e) {
            error = passkeyError(e);
        } finally {
            busy = false;
        }
    }
</script>

<section class="my-4 space-y-3" aria-label="パスキー認証">
    {#if embedded}
        <p>
            埋め込み画面ではパスキーを使えません。新しいタブで認証し、この共有画面を開き直してください。
        </p>
        <a
            href={resolve(
                (page.url.pathname + page.url.search) as "/auth/login",
            )}
            target="_blank"
            rel="noopener"
            class={linkClass}
            data-testid="passkey-open-tab"
        >
            新しいタブで認証する
        </a>
    {:else if codes.length}
        <div
            tabindex="-1"
            {@attach (panel) => {
                panel.focus();
            }}
        >
            <RecoveryCodes {codes} onSaved={finish} />
        </div>
    {:else}
        {#if mode !== "login"}
            <h2 class={sectionTitleClass}>
                {mode === "register"
                    ? "パスキーで登録"
                    : recovering
                      ? "2. 新しいパスキーを登録"
                      : "1. 復旧コードで本人確認"}
            </h2>
        {/if}
        {#if mode !== "login" && !recovering}
            <label class={fieldLabelClass} for="passkey-user">ユーザーID</label>
            <input
                id="passkey-user"
                class="w-full {inputClass}"
                bind:value={userId}
                autocomplete="username"
                data-testid="passkey-user"
            />
        {/if}
        {#if mode === "recover" && !recovering}
            <label class={fieldLabelClass} for="recovery-code">
                未使用の復旧コード
            </label>
            <input
                id="recovery-code"
                class="w-full {inputClass}"
                bind:value={code}
                autocomplete="off"
                data-testid="recovery-code"
            />
        {/if}
        {#if recovering && verified}<p>
                本人確認が完了しました。15分以内に登録してください。
            </p>{:else if recovering}<p>
                本人確認から15分以内は登録を再開できます。
            </p>
        {/if}
        {#if recovering}
            <Button
                variant="secondary"
                onclick={() => {
                    recovering = false;
                    verified = false;
                    error = "";
                }}
                data-testid="recovery-back"
            >
                復旧コードの入力に戻る
            </Button>
        {/if}
        <div class="flex items-center gap-2">
            <Button
                variant={mode === "recover" ? "primary" : "secondary"}
                disabled={!ready}
                {busy}
                onclick={run}
                data-testid="passkey-submit"
            >
                {mode === "login"
                    ? "パスキーでログイン"
                    : mode === "register"
                      ? "パスキーを作成して登録"
                      : recovering
                        ? "新しいパスキーを登録"
                        : "復旧コードで本人確認"}
            </Button>
            <BusyIndicator {busy} label="認証中" />
        </div>
        {#if mode === "recover" && !recovering}
            <p class="text-base">
                このブラウザーで本人確認済みなら、15分以内は登録を再開できます。
            </p>
            <Button
                variant="secondary"
                disabled={!ready}
                onclick={() => {
                    recovering = true;
                }}
            >
                本人確認済みの登録を再開
            </Button>
        {/if}
    {/if}
    {#if error}<p role="alert" class={errorTextClass}>
            {error}
        </p>{/if}
</section>
