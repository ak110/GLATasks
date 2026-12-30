<script lang="ts">
    import {
        actionAreaClass,
        cardClass,
        errorTextClass,
        fieldLabelClass,
        hintTextClass,
        inputClass,
        labelTextClass,
        nameAreaClass,
        rowCardClass,
        sectionTitleClass,
    } from "#lib/components/ui/styles.ts";
    import CancelButton from "#lib/components/dialogs/CancelButton.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import DialogActions from "#lib/components/dialogs/DialogActions.svelte";
    import QueryError from "#lib/components/ui/QueryError.svelte";
    import PageBody from "#lib/components/layout/PageBody.svelte";
    import Button from "#lib/components/ui/Button.svelte";
    import Icon from "#lib/components/ui/Icon.svelte";
    import type { Theme } from "#lib/client/ui/theme.ts";
    import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
    import { getContext, tick } from "svelte";
    import { startRegistration } from "@simplewebauthn/browser";
    import { createQuery, useQueryClient } from "@tanstack/svelte-query";
    import { invalidateAll } from "$app/navigation";
    import type { PageData } from "./$types";
    import {
        isPasswordLongEnough,
        isPasswordWithinLimit,
        MIN_PASSWORD_LENGTH,
        PASSWORD_TOO_SHORT_MESSAGE,
        PASSWORD_TOO_LONG_MESSAGE,
    } from "#lib/schemas.ts";
    import { trpc, type RouterInputs } from "#lib/client/trpc.ts";
    import { passkeysOptions } from "#lib/client/query-options.ts";
    import { subscribeQueryEvents } from "#lib/client/query-sync.ts";
    import { SSE_EVENTS } from "#lib/sse-events.ts";
    import {
        defaultPasskeyName,
        passkeyError,
        requireWebAuthn,
        signalRemovedPasskeys,
    } from "#lib/client/passkey.ts";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import Header from "#lib/components/layout/Header.svelte";
    import RecoveryCodes from "#lib/components/layout/RecoveryCodes.svelte";
    import VerificationDialog from "./VerificationDialog.svelte";
    import type { Proof } from "./verification.ts";
    let { data }: { data: PageData } = $props();
    const theme = getContext<{
        readonly theme: Theme;
        changeTheme: (value: Theme) => void;
    }>("themeContext");
    let newPassword = $state("");
    let newPasswordConfirm = $state("");
    let passwordError = $state("");
    let passwordErrorField = $state<"new" | "confirm">();
    let newPasswordEl = $state<HTMLInputElement>();
    let newPasswordConfirmEl = $state<HTMLInputElement>();
    let editingId = $state<string>();
    let editingName = $state("");
    let editingInput = $state<HTMLInputElement>();
    let renameSave = $state<HTMLButtonElement | null>(null);
    let renameTrigger: HTMLButtonElement | undefined;
    let addPasskeyButton = $state<HTMLButtonElement | null>(null);
    let deleteTarget = $state<{ id: string; name: string }>();
    let confirmingReissue = $state(false);
    let codes = $state<string[]>([]);
    let disabling = $state(false);
    let disableAttempt = $state("");
    let busy = $state(false);
    let error = $state("");
    let message = $state("");
    let feedback: HTMLDivElement;
    let codesPanel = $state<HTMLDivElement>();
    let pendingVerification = $state<{
        verify: (proof: Proof) => Promise<void>;
        cancel: () => void;
    }>();
    const CANCELLED = Symbol("cancelled");
    const settingsRow =
        "grid items-start justify-items-start gap-3 md:grid-cols-[2fr_3fr] md:gap-6";
    const dateFormat = { dateStyle: "medium", timeStyle: "short" } as const;
    const queryClient = useQueryClient();
    const passkeyOptions = $derived(passkeysOptions(data.recovery_user_id));
    const passkeysQuery = createQuery(() => passkeyOptions);
    // pyfltr: allow-comment — SSE再接続時に取得をやり直しても行と編集中の入力を残す。
    let lastPasskeyList = $state.raw<{
        userId: PageData["recovery_user_id"];
        items: PageData["passkeys"];
        fetchedAt: number;
    }>();
    const latestPasskeyList = $derived(
        lastPasskeyList?.userId === data.recovery_user_id
            ? lastPasskeyList
            : undefined,
    );
    const passkeys = $derived(latestPasskeyList?.items ?? data.passkeys);
    const lastRequired = $derived(
        !data.passwordEnabled && passkeys.length === 1,
    );
    const editingAvailable = $derived(
        passkeys.some((key) => key.id === editingId),
    );
    $effect.pre(() => {
        const items = passkeys;
        const required = lastRequired;
        const focusedId =
            document.activeElement?.closest<HTMLElement>("[data-passkey-id]")
                ?.dataset.passkeyId;
        if (
            focusedId &&
            (!items.some((key) => key.id === focusedId) ||
                (required &&
                    document.activeElement?.matches("[data-passkey-delete]")))
        )
            addPasskeyButton?.focus();
        if (
            editingId !== undefined &&
            !editingAvailable &&
            renameSave &&
            document.activeElement === renameSave
        )
            editingInput?.focus();
    });
    const passkeysFetchedAt = $derived(
        new Date(latestPasskeyList?.fetchedAt ?? data.passkeysLoadedAt),
    );

    $effect(() => {
        if (passkeysQuery.data !== undefined) {
            lastPasskeyList = {
                userId: data.recovery_user_id,
                items: passkeysQuery.data,
                fetchedAt: passkeysQuery.dataUpdatedAt,
            };
        }
    });
    subscribeQueryEvents(queryClient, [SSE_EVENTS.passkeysUpdated]);

    $effect(() => {
        if (busy) return holdUnsavedDraft();
    });

    const refreshSecurity = () =>
        Promise.all([invalidateAll(), passkeysQuery.refetch()]);

    function withProof<T>(
        step: (proof?: Proof) => Promise<T>,
    ): Promise<T | typeof CANCELLED> {
        if (data.authenticatedUntil >= Date.now()) return step();
        return new Promise((resolve) => {
            pendingVerification = {
                verify: async (proof) => {
                    const result = await step(proof);
                    pendingVerification = undefined;
                    resolve(result);
                },
                cancel: () => {
                    pendingVerification = undefined;
                    resolve(CANCELLED);
                },
            };
        });
    }
    async function run(operation: () => Promise<string | undefined>) {
        if (busy) return;
        busy = true;
        error = "";
        message = "";
        try {
            const result = await operation();
            await refreshSecurity();
            if (result) message = result;
        } catch (e) {
            await refreshSecurity();
            error = passkeyError(e);
        } finally {
            busy = false;
            await tick();
            (error || !codes.length ? feedback : codesPanel)?.focus();
        }
    }
    async function manage(input: RouterInputs["security"]["manage"]) {
        const result = await trpc.security.manage.mutate(input);
        if ("codes" in result && result.codes) codes = result.codes;
        if ("attemptId" in result && result.attemptId)
            disableAttempt = result.attemptId;
        return result;
    }
    async function add() {
        const result = await withProof((proof) =>
            manage({ action: "beginAdd", proof }),
        );
        if (result === CANCELLED || !("options" in result)) return;
        requireWebAuthn();
        await manage({
            action: "finishAdd",
            response: await startRegistration({ optionsJSON: result.options }),
            name: defaultPasskeyName(navigator.userAgent),
        });
        return "パスキーを追加しました。";
    }
    async function rename(id: string) {
        await manage({ action: "rename", id, name: editingName });
        if (editingId === id && !editingAvailable) return;
        editingId = undefined;
        return "パスキーの名前を変更しました。";
    }
    async function beginRename(
        id: string,
        name: string,
        trigger: HTMLButtonElement,
    ) {
        editingId = id;
        editingName = name;
        error = "";
        renameTrigger = trigger;
        message = "";
        await tick();
        editingInput?.focus();
    }
    async function cancelRename() {
        error = "";
        editingId = undefined;
        await tick();
        (renameTrigger?.isConnected
            ? renameTrigger
            : addPasskeyButton
        )?.focus();
    }
    async function remove(id: string) {
        const result = await withProof((proof) =>
            manage({ action: "delete", id, proof }),
        );
        if (result === CANCELLED) return;
        if ("removed" in result) signalRemovedPasskeys(result.removed);
        return "パスキーを削除しました。";
    }
    async function submitPassword() {
        if (busy) return;
        if (!newPassword) {
            passwordError = "新しいパスワードを入力してください。";
            passwordErrorField = "new";
        } else if (!isPasswordLongEnough(newPassword)) {
            passwordError = `${PASSWORD_TOO_SHORT_MESSAGE}。`;
            passwordErrorField = "new";
        } else if (!isPasswordWithinLimit(newPassword)) {
            passwordError = `${PASSWORD_TOO_LONG_MESSAGE}。`;
            passwordErrorField = "new";
        } else if (newPassword !== newPasswordConfirm) {
            passwordError =
                "確認用のパスワードが一致しません。同じパスワードを入力してください。";
            passwordErrorField = "confirm";
        } else {
            passwordError = "";
            passwordErrorField = undefined;
            await run(setPassword);
            return;
        }
        await tick();
        (passwordErrorField === "new"
            ? newPasswordEl
            : newPasswordConfirmEl
        )?.focus();
    }
    async function setPassword() {
        const wasEnabled = data.passwordEnabled;
        const result = await withProof((proof) =>
            manage({ action: "password", password: newPassword, proof }),
        );
        if (result === CANCELLED) return;
        newPassword = "";
        newPasswordConfirm = "";
        return wasEnabled
            ? "パスワードを変更しました。"
            : "パスワードを設定しました。";
    }
    async function disablePassword() {
        const result = await withProof((proof) =>
            manage({ action: "prepareDisable", proof }),
        );
        if (result === CANCELLED) return;
        disabling = true;
        return "復旧コードを保存すると、パスワードを無効化します。";
    }
    async function reissueCodes() {
        const result = await withProof((proof) =>
            manage({ action: "codes", proof }),
        );
        if (result === CANCELLED) return;
        disabling = false;
        return "新しい復旧コードを保存してください。";
    }
    async function saved() {
        const wasDisabling = disabling;
        if (disabling)
            await manage({
                action: "confirmDisable",
                attemptId: disableAttempt,
                saved: true,
            });
        disabling = false;
        addPasskeyButton?.focus();
        codes = [];
        return wasDisabling
            ? "パスワードを無効化しました。パスキーでログインしてください。"
            : "復旧コードを再発行しました。以前の復旧コードは使えません。";
    }
</script>

<svelte:head>
    <title>設定 - GLATasks</title>
</svelte:head>

{#snippet passwordErrorText()}
    <p
        id="new-password-error"
        class={errorTextClass}
        data-testid="new-password-error"
    >
        {passwordError}
    </p>
{/snippet}

<Header
    page="security"
    isLoading={busy && editingId === undefined && !pendingVerification}
/>
<PageBody title="設定">
    {#snippet actions()}
        <label class="flex items-center gap-2 {labelTextClass}">
            <Icon name={theme.theme} size="text" />
            テーマ
            <select
                class={inputClass}
                data-testid="theme-select"
                bind:value={() => theme.theme, theme.changeTheme}
            >
                <option value="system">システム</option>
                <option value="light">ライト</option>
                <option value="dark">ダーク</option>
            </select>
        </label>
    {/snippet}
    <div class="space-y-5">
        <div bind:this={feedback} tabindex="-1" class="empty:hidden">
            {#if error && editingId === undefined}<p
                    role="alert"
                    class={errorTextClass}
                >
                    {error}
                </p>{/if}
            {#if message}<p role="status">{message}</p>{/if}
        </div>
        <section
            class="space-y-3 {cardClass}"
            aria-labelledby="passkeys-heading"
        >
            <div class={settingsRow}>
                <div class="space-y-2">
                    <h2 id="passkeys-heading" class={sectionTitleClass}>
                        パスキー
                    </h2>
                    {#if !passkeys.length}<p class={hintTextClass}>
                            登録済みのパスキーはありません
                        </p>{/if}
                </div>
                <Button
                    variant="primary"
                    {busy}
                    bind:element={addPasskeyButton}
                    onclick={() => run(add)}
                    data-testid="passkey-add"
                >
                    パスキーを追加
                </Button>
            </div>
            {#if passkeysQuery.isError && passkeysQuery.data === undefined && !passkeysQuery.isFetching}
                <QueryError
                    message="パスキーの一覧を取得できませんでした。"
                    queryKey={passkeyOptions.queryKey}
                    isFetching={passkeysQuery.isFetching}
                    onRetry={() => passkeysQuery.refetch()}
                >
                    <p>
                        最終取得: {passkeysFetchedAt.toLocaleString(
                            undefined,
                            dateFormat,
                        )}
                    </p>
                </QueryError>
            {/if}
            {#each passkeys as key (key.id)}
                <div
                    class="space-y-2 {rowCardClass}"
                    data-testid="passkey-row"
                    data-passkey-id={key.id}
                >
                    <div class="flex items-start gap-2">
                        <p
                            class="{nameAreaClass} font-medium"
                            data-testid="passkey-name"
                        >
                            {key.name}
                        </p>
                        <div class="{actionAreaClass} flex gap-2">
                            <Button
                                variant="secondary"
                                {busy}
                                disabled={editingId === key.id}
                                onclick={(e) =>
                                    beginRename(
                                        key.id,
                                        key.name,
                                        e.currentTarget,
                                    )}
                                data-testid="passkey-rename"
                            >
                                名前を変更
                            </Button>
                            <Button
                                variant="danger"
                                {busy}
                                disabled={editingId === key.id || lastRequired}
                                onclick={() =>
                                    (deleteTarget = {
                                        id: key.id,
                                        name: key.name,
                                    })}
                                data-passkey-delete
                                data-testid="passkey-delete"
                            >
                                削除
                            </Button>
                        </div>
                    </div>
                    <p class={hintTextClass}>
                        登録: {new Date(key.created).toLocaleString(
                            undefined,
                            dateFormat,
                        )} / 最終利用:
                        {key.lastUsed
                            ? new Date(key.lastUsed).toLocaleString(
                                  undefined,
                                  dateFormat,
                              )
                            : "未使用"}
                    </p>
                    {#if !data.passwordEnabled && passkeys.length === 1}<p
                            class="text-base"
                        >
                            最後のパスキーは削除できません。先にパスワードを設定するか、別のパスキーを追加してください。
                        </p>{/if}
                </div>
            {/each}
        </section>
        <section
            class="space-y-3 {cardClass}"
            aria-labelledby="password-heading"
        >
            <div class={settingsRow}>
                <div class="space-y-2">
                    <h2 id="password-heading" class={sectionTitleClass}>
                        パスワード
                    </h2>
                    <p data-testid="password-status">
                        {data.passwordEnabled
                            ? "パスワードでもログインできます。"
                            : "パスワードは設定されていません。パスキーでログインします。"}
                    </p>
                </div>
                <form
                    class="grid w-full gap-3 lg:grid-cols-2"
                    oninput={() => {
                        passwordError = "";
                        passwordErrorField = undefined;
                    }}
                    onsubmit={(e) => {
                        e.preventDefault();
                        void submitPassword();
                    }}
                >
                    <div class="space-y-1">
                        <label class={fieldLabelClass} for="new-password">
                            新しいパスワード
                        </label>
                        <input
                            bind:this={newPasswordEl}
                            id="new-password"
                            type="password"
                            class="w-full {inputClass}"
                            bind:value={newPassword}
                            autocomplete="new-password"
                            readonly={busy}
                            aria-invalid={passwordErrorField === "new"
                                ? "true"
                                : undefined}
                            aria-describedby={passwordErrorField === "new"
                                ? "new-password-hint new-password-error"
                                : "new-password-hint"}
                            data-testid="new-password"
                        />
                        <p id="new-password-hint" class={hintTextClass}>
                            {MIN_PASSWORD_LENGTH}文字以上で入力してください。
                        </p>
                        {#if passwordErrorField === "new"}{@render passwordErrorText()}{/if}
                    </div>
                    <div class="space-y-1">
                        <label
                            class={fieldLabelClass}
                            for="new-password-confirm"
                        >
                            新しいパスワード（確認用）
                        </label>
                        <input
                            bind:this={newPasswordConfirmEl}
                            id="new-password-confirm"
                            type="password"
                            class="w-full {inputClass}"
                            bind:value={newPasswordConfirm}
                            autocomplete="new-password"
                            readonly={busy}
                            aria-invalid={passwordErrorField === "confirm"
                                ? "true"
                                : undefined}
                            aria-describedby={passwordErrorField === "confirm"
                                ? "new-password-error"
                                : undefined}
                            data-testid="new-password-confirm"
                        />
                        {#if passwordErrorField === "confirm"}{@render passwordErrorText()}{/if}
                    </div>
                    <Button
                        type="submit"
                        variant="primary"
                        {busy}
                        class="justify-self-start lg:col-span-2"
                        data-testid="password-set"
                    >
                        {data.passwordEnabled
                            ? "パスワードを変更"
                            : "パスワードを設定"}
                    </Button>
                </form>
            </div>
            {#if data.passwordEnabled}
                <div class="{settingsRow} border-line border-t pt-3">
                    <p>
                        無効化すると、パスキーでのみログインできます。新しい復旧コードの保存が必要です。
                    </p>
                    <div class="space-y-2">
                        <Button
                            variant="danger"
                            {busy}
                            disabled={!passkeys.length}
                            onclick={() => run(disablePassword)}
                            data-testid="password-disable"
                        >
                            パスワードを無効化
                        </Button>
                        {#if !passkeys.length}<p class="text-base">
                                先にパスキーを追加してください。
                            </p>{/if}
                    </div>
                </div>
            {/if}
        </section>
        <section
            class="{settingsRow} {cardClass}"
            aria-labelledby="codes-heading"
        >
            <div class="space-y-2">
                <h2 id="codes-heading" class={sectionTitleClass}>復旧コード</h2>
                <p>再発行すると、以前の復旧コードは使えなくなります。</p>
            </div>
            <Button
                variant="danger"
                {busy}
                onclick={() => (confirmingReissue = true)}
                data-testid="codes-reissue"
            >
                復旧コードを再発行
            </Button>
        </section>
        {#if codes.length}<div
                bind:this={codesPanel}
                tabindex="-1"
                class={cardClass}
            >
                <RecoveryCodes {codes} {busy} onSaved={() => run(saved)} />
            </div>{/if}
    </div>
</PageBody>
{#if editingId !== undefined}
    {@const id = editingId}
    <Dialog
        title="パスキー名の変更"
        widthClass="max-w-sm"
        onClose={cancelRename}
        initialFocus={() => editingInput}
    >
        <form
            onsubmit={(e) => {
                e.preventDefault();
                if (!editingAvailable) return;
                if (!editingName.trim()) {
                    error = "名前を入力してください。";
                    editingInput?.focus();
                    return;
                }
                run(() => rename(id));
            }}
        >
            <p role="status" class={editingAvailable ? undefined : "mb-3"}>
                {#if !editingAvailable}
                    編集中のパスキーは削除されました。名前をコピーするか、キャンセルで編集を閉じてください。
                {/if}
            </p>
            <label class={fieldLabelClass} for="rename-{id}">名前</label>
            <input
                id="rename-{id}"
                class="w-full {inputClass}"
                bind:value={editingName}
                oninput={() => (error = "")}
                aria-invalid={error ? "true" : undefined}
                aria-describedby={error ? `rename-${id}-error` : undefined}
                bind:this={editingInput}
                readonly={busy}
                data-testid="passkey-name-input"
            />
            {#if error}
                <p
                    id="rename-{id}-error"
                    role="alert"
                    class="mt-1 {errorTextClass}"
                >
                    {error}
                </p>
            {/if}
            <DialogActions {busy}>
                <CancelButton {busy} data-testid="passkey-name-cancel" />
                <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    bind:element={renameSave}
                    disabled={!editingAvailable}
                    {busy}
                    data-testid="passkey-name-save"
                >
                    保存
                </Button>
            </DialogActions>
        </form>
    </Dialog>
{/if}
<ConfirmDialog
    open={deleteTarget !== undefined}
    title="パスキーの削除"
    message="「{deleteTarget?.name}」を削除しますか？"
    confirmLabel="削除"
    variant="danger"
    onCancel={() => (deleteTarget = undefined)}
    onConfirm={() => {
        const id = deleteTarget?.id;
        deleteTarget = undefined;
        if (id) run(() => remove(id));
    }}
/>
<ConfirmDialog
    open={confirmingReissue}
    title="復旧コードの再発行"
    message="復旧コードを再発行しますか？"
    confirmLabel="再発行"
    variant="danger"
    onCancel={() => (confirmingReissue = false)}
    onConfirm={() => {
        confirmingReissue = false;
        run(reissueCodes);
    }}
/>
<VerificationDialog
    open={pendingVerification !== undefined}
    passwordEnabled={data.passwordEnabled}
    hasPasskeys={passkeys.length > 0}
    onVerify={(proof) => pendingVerification!.verify(proof)}
    onCancel={() => pendingVerification?.cancel()}
/>
