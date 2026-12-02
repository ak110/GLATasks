<script lang="ts" generics="T">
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
    const iconButtonClass =
        "cursor-pointer rounded p-1 text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-200 dark:hover:bg-red-900";
</script>

{#if entries.length > 0}
    <ul class="mb-3 space-y-1" data-testid="calorie-unsaved">
        {#each entries as entry (entry.key)}
            <li
                class="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-base text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
            >
                <svg
                    aria-hidden="true"
                    class="size-4 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                >
                    <path
                        d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"
                    />
                    <path d="M12 9v4" />
                    <path d="M12 17h.01" />
                </svg>
                <span role="alert" class="min-w-0 flex-1 wrap-anywhere">
                    {entry.label}<span class="sr-only">
                        を保存できませんでした
                    </span>
                </span>
                <button
                    type="button"
                    class={iconButtonClass}
                    aria-label={`${entry.label}を再送信`}
                    title="再送信"
                    onclick={() => onRetry(entry)}
                >
                    <svg
                        aria-hidden="true"
                        class="size-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    >
                        <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                        <path d="M21 3v5h-5" />
                    </svg>
                </button>
                <button
                    type="button"
                    class={iconButtonClass}
                    aria-label={`${entry.label}を入力欄へ戻す`}
                    title="入力欄へ戻す"
                    disabled={!canRestore}
                    onclick={() => onRestore(entry)}
                >
                    <svg
                        aria-hidden="true"
                        class="size-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    >
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                    </svg>
                </button>
                <button
                    type="button"
                    class={iconButtonClass}
                    aria-label={`${entry.label}を破棄`}
                    title="破棄"
                    onclick={() => onDismiss(entry)}
                >
                    <svg
                        aria-hidden="true"
                        class="size-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                    >
                        <path d="M18 6 6 18" />
                        <path d="m6 6 12 12" />
                    </svg>
                </button>
            </li>
        {/each}
    </ul>
{/if}
