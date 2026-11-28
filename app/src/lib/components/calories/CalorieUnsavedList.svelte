<script lang="ts" generics="T">
    import { grayButtonClass } from "#lib/components/ui/styles.ts";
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
</script>

{#if entries.length > 0}
    <ul class="mb-3 space-y-1" data-testid="calorie-unsaved">
        {#each entries as entry (entry.key)}
            <li
                class="flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
            >
                <span role="alert" class="min-w-0 flex-1 wrap-anywhere">
                    「{entry.label}」を保存できませんでした
                </span>
                <button
                    type="button"
                    class={grayButtonClass}
                    onclick={() => onRetry(entry)}
                >
                    再送信
                </button>
                <button
                    type="button"
                    class={`${grayButtonClass} disabled:cursor-not-allowed disabled:opacity-50`}
                    disabled={!canRestore}
                    onclick={() => onRestore(entry)}
                >
                    入力欄へ戻す
                </button>
                <button
                    type="button"
                    class={grayButtonClass}
                    onclick={() => onDismiss(entry)}
                >
                    破棄
                </button>
            </li>
        {/each}
    </ul>
{/if}
