<script lang="ts">
    import { errorToneClass } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { tick } from "svelte";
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

    const pending = $derived(
        outbox.failures.find(
            ({ operation }) => operation.requestId === confirming?.requestId,
        ),
    );

    $effect(() => {
        if (outbox.failures.length === 0) open = false;
        if (outbox.failures.some(({ operation }) => operation.seq === 0))
            return holdUnsavedDraft();
    });

    async function retry(operation: StoredOperation) {
        await outbox.retry(operation);
        await tick();
        listEl?.focus({ preventScroll: true });
    }

    async function confirm() {
        if (!pending || !confirming) return;
        try {
            if (confirming.overwrite)
                await outbox.retry(pending.operation, true);
            else await outbox.discard(pending.operation);
        } catch (error) {
            showErrorToast(describeFailedOperation(error));
        }
        confirming = undefined;
        await tick();
        listEl?.focus({ preventScroll: true });
    }
</script>

{#if outbox.failures.length > 0}
    <section
        class="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b px-4 py-2 text-base {errorToneClass}"
        aria-label="送信できなかった変更"
        data-testid="unsent-failures"
    >
        <p role="alert">
            送信できなかった変更が{outbox.failures.length}件あります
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
        <ul bind:this={listEl} tabindex="-1" class="space-y-4 outline-none">
            {#each outbox.failures as { operation, dependents } (operation.requestId)}
                <UnsentFailureItem
                    {operation}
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
            ? "別の端末で変えた内容を、この端末の内容で上書きしますか？"
            : "この端末の内容を破棄しますか？元に戻せません。"}
        confirmLabel={confirming?.overwrite ? "上書き" : "破棄"}
        variant="danger"
        onConfirm={confirm}
        onCancel={() => (confirming = undefined)}
    />
{/if}
