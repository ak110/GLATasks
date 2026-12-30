<script lang="ts">
    import { tick } from "svelte";
    import {
        comparedTextClass,
        errorTextClass,
    } from "#lib/components/ui/styles.ts";
    import Button from "#lib/components/ui/Button.svelte";
    import { createQuery, hashKey } from "@tanstack/svelte-query";
    import {
        currentRecordOptions,
        currentTaskOptions,
    } from "#lib/client/query-options.ts";
    import type { StoredOperation } from "#lib/client/outbox/operations.ts";
    import {
        describeRecord,
        describeTask,
    } from "#lib/client/outbox/overlay.ts";

    import { COPY_FAILED, copyToClipboard } from "#lib/client/ui/clipboard.ts";

    interface Props {
        operation: StoredOperation;
        processing: boolean;
        content: string;
        onRetry: () => void;
        onOverwrite: () => void;
        onDiscard: () => void;
    }

    let {
        operation,
        processing,
        content,
        onRetry,
        onOverwrite,
        onDiscard,
    }: Props = $props();

    const conflict = $derived(operation.failure?.conflict === true);
    const target = $derived("target" in operation ? operation.target : 0);
    const taskQuery = createQuery(() => ({
        ...currentTaskOptions(target),
        enabled: conflict && operation.kind === "task.update",
    }));
    const recordQuery = createQuery(() => ({
        ...currentRecordOptions(target),
        enabled: conflict && operation.kind === "record.update",
    }));
    const query = $derived(
        operation.kind === "task.update" ? taskQuery : recordQuery,
    );
    const current = $derived.by(() => {
        if (operation.kind === "task.update")
            return taskQuery.data && describeTask(taskQuery.data);
        return recordQuery.data && describeRecord(recordQuery.data);
    });

    const name = $derived(content.split("\n", 1)[0]);

    let copied = $state(false);
    let copyFailures = $state(0);
    let listItem = $state<HTMLLIElement>();
    let copyButton = $state<HTMLButtonElement | null>(null);
    async function copy() {
        const succeeded = await copyToClipboard(content);
        const top = copyButton?.getBoundingClientRect().top ?? 0;
        copyFailures = succeeded ? 0 : copyFailures + 1;
        await tick();
        // pyfltr: allow-comment — 失敗の文の高さだけボタンが動くと、同じ所を押し直せない。動いた分をスクロールで戻す。
        if (copyButton)
            listItem
                ?.closest("ul")
                ?.parentElement?.scrollBy(
                    0,
                    copyButton.getBoundingClientRect().top - top,
                );
        if (!succeeded) return;
        copied = true;
        setTimeout(() => (copied = false), 2000);
    }
</script>

<li bind:this={listItem} class="border-line space-y-2 border-t pt-3">
    <div class="grid gap-2 sm:grid-cols-2">
        <div class="min-w-0">
            <p class="font-semibold">この端末の内容</p>
            <p class={comparedTextClass} data-testid="unsent-failure-content">
                {content}
            </p>
        </div>
        {#if conflict}
            <div class="min-w-0">
                <p class="font-semibold">別の端末で変えた今の内容</p>
                <p
                    class={comparedTextClass}
                    data-testid="unsent-failure-current"
                    data-query-error-key={query.isError
                        ? hashKey(
                              operation.kind === "task.update"
                                  ? currentTaskOptions(target).queryKey
                                  : currentRecordOptions(target).queryKey,
                          )
                        : undefined}
                >
                    {#if current}{current}{:else if query.isError}取得できませんでした。接続を確かめて、この画面を開き直してください。{:else if query.isSuccess}削除されています。残すには、この端末の内容をコピーして追加し直してください。{:else}読み込み中{/if}
                </p>
            </div>
        {/if}
    </div>
    {#if !conflict}<p>{operation.failure?.message}</p>{/if}
    <!-- pyfltr: allow-comment — 続けて失敗した時も、表示し直して読み上げに伝える。 -->
    {#key copyFailures}
        {#if copyFailures > 0}
            <p role="alert" class={errorTextClass}>{COPY_FAILED}</p>
        {/if}
    {/key}
    <div class="flex flex-wrap gap-2">
        {#if conflict}
            <Button
                variant="danger"
                aria-label="この内容で上書き: {name}"
                disabled={!current}
                busy={processing || query.isFetching}
                onclick={onOverwrite}
            >
                この内容で上書き
            </Button>
        {:else}
            <Button
                variant="secondary"
                aria-label="送り直す: {name}"
                busy={processing}
                onclick={onRetry}
            >
                送り直す
            </Button>
        {/if}
        <Button
            variant="secondary"
            aria-label="{copied ? 'コピーしました' : 'コピー'}: {name}"
            bind:element={copyButton}
            onclick={copy}
        >
            {copied ? "コピーしました" : "コピー"}
        </Button>
        <Button
            variant="danger"
            busy={processing}
            aria-label="破棄: {name}"
            onclick={onDiscard}
        >
            破棄
        </Button>
    </div>
</li>
