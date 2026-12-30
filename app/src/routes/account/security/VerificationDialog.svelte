<script lang="ts">
    import {
        choiceInputClass,
        choiceLabelClass,
        errorTextClass,
        fieldLabelClass,
        inputClass,
        subsectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import { startAuthentication } from "@simplewebauthn/browser";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import { trpc } from "#lib/client/trpc.ts";
    import { passkeyError, requireWebAuthn } from "#lib/client/passkey.ts";
    import type { Proof } from "./verification.ts";

    interface Props {
        open: boolean;
        passwordEnabled: boolean;
        hasPasskeys: boolean;
        onVerify: (proof: Proof) => Promise<void>;
        onCancel: () => void;
    }
    let { open, passwordEnabled, hasPasskeys, onVerify, onCancel }: Props =
        $props();
    let method = $state<"password" | "passkey">("password");
    let password = $state("");
    let error = $state("");
    let busy = $state(false);
    let passwordEl = $state<HTMLInputElement | null>(null);
    const usePassword = $derived(
        passwordEnabled && (method === "password" || !hasPasskeys),
    );

    let prevOpen = $state(false);
    $effect(() => {
        if (open && !prevOpen) {
            method = "password";
            password = "";
            error = "";
        }
        prevOpen = open;
    });

    // pyfltr: allow-comment — 選んでいたパスキーが別のタブで消えると選択肢ごとなくなるため、代わりに出るパスワード欄へフォーカスを移す。
    $effect(() => {
        if (open && passwordEnabled && !hasPasskeys && method === "passkey") {
            method = "password";
            void tick().then(() => passwordEl?.focus());
        }
    });

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (busy) return;
        if (document.activeElement?.matches('input[type="radio"]'))
            event.submitter?.focus();
        busy = true;
        error = "";
        try {
            if (usePassword) await onVerify({ password });
            else {
                requireWebAuthn();
                const optionsJSON =
                    await trpc.security.beginVerification.mutate();
                await onVerify({
                    response: await startAuthentication({ optionsJSON }),
                });
            }
        } catch (e) {
            error = passkeyError(e);
        } finally {
            busy = false;
        }
    }
</script>

<Dialog
    {open}
    title="本人確認"
    widthClass="max-w-sm"
    testId="verification-dialog"
    onClose={onCancel}
    initialFocus={() => passwordEl}
>
    <form class="space-y-3" onsubmit={submit}>
        <p class="text-base">
            前回の本人確認から15分を過ぎたため、続ける前に本人確認をしてください。
        </p>
        {#if passwordEnabled && hasPasskeys}
            <fieldset class="space-y-1" disabled={busy}>
                <legend class={subsectionTitleClass}>確認方法</legend>
                <label class={choiceLabelClass}>
                    <input
                        class={choiceInputClass}
                        type="radio"
                        value="password"
                        bind:group={method}
                        data-testid="verification-method-password"
                    />
                    パスワード
                </label>
                <label class={choiceLabelClass}>
                    <input
                        class={choiceInputClass}
                        type="radio"
                        value="passkey"
                        bind:group={method}
                        data-testid="verification-method-passkey"
                    />
                    登録済みのパスキー
                </label>
            </fieldset>
        {/if}
        {#if usePassword}
            <label class={fieldLabelClass} for="current-password">
                現在のパスワード
            </label>
            <input
                bind:this={passwordEl}
                id="current-password"
                type="password"
                class="w-full {inputClass}"
                autocomplete="current-password"
                bind:value={password}
                readonly={busy}
                data-testid="current-password"
            />
        {:else if !(passwordEnabled && hasPasskeys)}
            <p class="text-base">登録済みのパスキーで確認します。</p>
        {/if}
        {#if error}<p role="alert" class={errorTextClass}>{error}</p>{/if}
        <DialogActions {busy} busyLabel="確認中">
            <CancelButton />
            <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={usePassword && !password}
                {busy}
                data-testid="verification-submit"
            >
                確認して続ける
            </Button>
        </DialogActions>
    </form>
</Dialog>
