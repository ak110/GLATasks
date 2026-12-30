<script lang="ts">
    import { errorToneClass } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
    import { focusIfLost } from "#lib/client/ui/restore-focus.ts";
    import { outbox } from "#lib/client/outbox/index.ts";
    import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
    import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
    import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
    import type { StoredOperation } from "#lib/client/outbox/operations.ts";
    import { describeOperation } from "#lib/client/outbox/overlay.ts";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import UnsentFailureItem from "./UnsentFailureItem.svelte";

    let open = $state(false);
    let confirming = $state<{ requestId: string; overwrite: boolean }>();
    let listEl = $state<HTMLUListElement>();
    let processing = $state(false);
    const temporary = $derived(
        outbox.failures.some(({ operation }) => operation.seq === 0),
    );

    const pending = $derived(
        outbox.failures.find(
            ({ operation }) => operation.requestId === confirming?.requestId,
        ),
    );
    const pendingName = $derived.by(() => {
        if (!pending) return "";
        const [line] = describeOperation(
            pending.operation,
            pending.dependents,
        ).split("\n", 1);
        const characters = [...line];
        return characters.length > 40
            ? `${characters.slice(0, 40).join("")}…`
            : line;
    });

    $effect(() => {
        if (outbox.failures.length === 0) open = false;
        if (!temporary) return;
        const release = holdUnsavedDraft();
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener("beforeunload", warn);
        return () => {
            window.removeEventListener("beforeunload", warn);
            release();
        };
    });

    async function focusAfterAction() {
        await tick();
        if (listEl?.isConnected) {
            listEl.focus();
        } else {
            focusIfLost(() =>
                document.querySelector<HTMLAnchorElement>("header a"),
            );
        }
    }

    async function retry(operation: StoredOperation) {
        if (processing) return;
        processing = true;
        try {
            await outbox.retry(operation);
        } finally {
            processing = false;
        }
        await focusAfterAction();
    }

    async function confirm() {
        if (!pending || !confirming || processing) return;
        processing = true;
        try {
            if (confirming.overwrite)
                await outbox.retry(pending.operation, true);
            else await outbox.discard(pending.operation);
        } catch (error) {
            showErrorToast(describeFailedOperation(error));
        } finally {
            processing = false;
        }
        confirming = undefined;
        await focusAfterAction();
    }
</script>

{#if outbox.failures.length > 0}
    <section
        class="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b px-4 py-2 text-base {errorToneClass}"
        aria-label="送信できなかった変更"
        data-testid="unsent-failures"
    >
        <p role="alert">
            送信できなかった変更が{outbox.failures
                .length}件あります{#if temporary}。タブを閉じたり再読み込みしたりすると、端末に保存できなかった変更が消えます。{/if}
        </p>
        <Button variant="secondary" onclick={() => (open = true)}>
            確認する
        </Button>
    </section>
    <Dialog
        {open}
        title="送信できなかった変更"
        testId="unsent-failures-dialog"
        widthClass="max-w-3xl"
        onClose={() => (open = false)}
    >
        <ul
            bind:this={listEl}
            tabindex="-1"
            class="focus-visible:outline-focus space-y-4 focus-visible:outline-2"
        >
            {#each outbox.failures as { operation, dependents } (operation.requestId)}
                <UnsentFailureItem
                    {operation}
                    {processing}
                    content={describeOperation(operation, dependents)}
                    onRetry={() => retry(operation)}
                    onOverwrite={() =>
                        (confirming = {
                            requestId: operation.requestId,
                            overwrite: true,
                        })}
                    onDiscard={() =>
                        (confirming = {
                            requestId: operation.requestId,
                            overwrite: false,
                        })}
                />
            {/each}
        </ul>
    </Dialog>
    <ConfirmDialog
        open={pending !== undefined}
        title={confirming?.overwrite ? "変更の上書き" : "変更の破棄"}
        message={confirming?.overwrite
            ? `別の端末で変えた内容を、「${pendingName}」で上書きしますか？`
            : `「${pendingName}」の変更を破棄しますか？`}
        confirmLabel={confirming?.overwrite ? "上書き" : "破棄"}
        variant="danger"
        busyLabel={processing ? "処理中" : undefined}
        onConfirm={confirm}
        onCancel={() => (confirming = undefined)}
    />
{/if}
