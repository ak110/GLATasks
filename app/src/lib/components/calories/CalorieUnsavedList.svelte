<script lang="ts" generics="T">
    import { tick } from "svelte";
    import ConfirmDialog from "#lib/components/dialogs/ConfirmDialog.svelte";
    import { errorToneClass } from "#lib/components/ui/styles.ts";
    import Icon from "#lib/components/ui/Icon.svelte";
    import IconButton from "#lib/components/ui/IconButton.svelte";
    import type { UnsavedEntry } from "./unsaved.ts";

    interface Props {
        entries: UnsavedEntry<T>[];
        canRestore: boolean;
        onRetry: (entry: UnsavedEntry<T>) => void;
        onRestore: (entry: UnsavedEntry<T>) => void;
        onDismiss: (entry: UnsavedEntry<T>) => void;
    }

    let { entries, canRestore, onRetry, onRestore, onDismiss }: Props =
        $props();

    let area = $state<HTMLDivElement>();
    let dismissingKey = $state<UnsavedEntry<T>["key"]>();
    const dismissing = $derived(
        entries.find((entry) => entry.key === dismissingKey),
    );

    async function confirmDismiss() {
        if (!dismissing) return;
        onDismiss(dismissing);
        dismissingKey = undefined;
        await tick();
        area?.focus({ preventScroll: true });
    }
</script>

<div bind:this={area} tabindex="-1" class="outline-none">
    {#if entries.length > 0}
        <ul class="mb-3 space-y-1" data-testid="calorie-unsaved">
            {#each entries as entry (entry.key)}
                <li
                    class="rounded-control flex items-center gap-2 border px-2 py-1 text-base {errorToneClass}"
                >
                    <Icon name="warning" />
                    <span role="alert" class="min-w-0 flex-1 wrap-anywhere">
                        {entry.label}<span class="sr-only">
                            を保存できませんでした
                        </span>
                    </span>
                    <IconButton
                        tone="inherit"
                        size="touch"
                        aria-label={`${entry.label}を再送信`}
                        title="再送信"
                        onclick={() => onRetry(entry)}
                    >
                        <Icon name="retry" />
                    </IconButton>
                    <IconButton
                        tone="inherit"
                        size="touch"
                        aria-label={`${entry.label}を入力欄へ戻す`}
                        title="入力欄へ戻す"
                        disabled={!canRestore}
                        onclick={() => onRestore(entry)}
                    >
                        <Icon name="edit" />
                    </IconButton>
                    <IconButton
                        tone="inherit"
                        size="touch"
                        aria-label={`${entry.label}を破棄`}
                        title="破棄"
                        onclick={() => (dismissingKey = entry.key)}
                    >
                        <Icon name="delete" />
                    </IconButton>
                </li>
            {/each}
        </ul>
    {/if}
</div>
<ConfirmDialog
    open={dismissing !== undefined}
    title="入力の破棄"
    message={dismissing
        ? `保存できなかった「${dismissing.label}」の入力を破棄しますか？元に戻せません。`
        : ""}
    confirmLabel="破棄"
    variant="danger"
    onConfirm={confirmDismiss}
    onCancel={() => (dismissingKey = undefined)}
/>
