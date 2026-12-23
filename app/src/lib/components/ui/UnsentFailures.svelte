<script lang="ts">
    import { tick } from "svelte";
    import { outbox } from "#lib/client/outbox/index.ts";
    import type { StoredOperation } from "#lib/client/outbox/operations.ts";
    import { describeOperation } from "#lib/client/outbox/overlay.ts";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import Dialog from "#lib/components/dialogs/Dialog.svelte";
    import { surfaceButtonClass } from "#lib/components/ui/styles.ts";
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
    });

    async function retry(operation: StoredOperation) {
        await outbox.retry(operation);
        await tick();
        listEl?.focus({ preventScroll: true });
    }

    async function confirm() {
        if (!pending || !confirming) return;
        if (confirming.overwrite) await outbox.retry(pending.operation, true);
        else await outbox.discard(pending.operation);
        confirming = undefined;
        await tick();
        listEl?.focus({ preventScroll: true });
    }
</script>

{#if outbox.failures.length > 0}
    <section
        class="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b border-red-200 bg-red-50 px-4 py-2 text-base text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        aria-label="送信できなかった変更"
        data-testid="unsent-failures"
    >
        <p role="alert">
            送信できなかった変更が{outbox.failures.length}件あります
        </p>
        <button
            type="button"
            class={surfaceButtonClass}
            onclick={() => (open = true)}
        >
            確認する
        </button>
    </section>
    <Dialog
        {open}
        title="送信できなかった変更"
        testId="unsent-failures-dialog"
        widthClass="max-w-3xl"
        contentClass="px-6 pb-6"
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
        message={confirming?.overwrite
            ? "別の端末で変えた内容を、この端末の内容で上書きしますか？"
            : "この端末の内容を破棄しますか？元に戻せません。"}
        confirmLabel={confirming?.overwrite ? "上書き" : "破棄"}
        variant="danger"
        onConfirm={confirm}
        onCancel={() => (confirming = undefined)}
    />
{/if}
